/**
 * New mail and Leads. The push's sync (src/lib/inngest/email-functions.ts)
 * hands over the threads with a new newest message; for each, one of three
 * things happens:
 *
 *   • the newest message is the person's own: a lead on that thread, or one
 *     it was written to, is answered, and its clock stops;
 *   • it is from a lead: it is the person's turn again (no model call). A lead
 *     whose deal is Won or Lost comes back only when the mail asks for work;
 *   • it is from someone new, or a phone service's alert about a call: read
 *     live, understood once (./understand.ts), and made a lead when it asks
 *     for work or a real person called.
 *
 * Who is new: nobody in the CRM, nobody the person has written to, no member
 * of the workspace, and no machine (automated-sender.ts). A lead's contact is
 * the mailbox's person's own (visibility 'private') until they share it.
 *
 * Nothing of a mail is stored but a line about what was asked. What this
 * returns is ids and counts, as it becomes an Inngest step's stored output.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { emailArrivals } from '@/lib/flows/emit-email-received'
import { knownSenders } from '@/lib/agent-events/known-senders'
import { automatedThreadReason, isNotificationAddress } from '@/lib/email/automated-sender'
import { ownMailAddresses } from '@/lib/email/own-addresses'
import { isNoReplyAddress, mailboxAddresses } from '@/lib/email/reply-policy'
import { readEmailThread, type EmailMessageForAI, type EmailThreadForAI } from '@/lib/email/email-read-service'
import { draftingBlocked } from '@/lib/email/arrival-drafts'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { findMembersByEmail } from '@/lib/workspace-member-emails'
import { findOrCreateContact } from '@/lib/crm/contacts'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { dealsOfLeads } from './deal'
import { formatLeadPhone } from './phone'
import { markLeadAnswered, readLeadSettings, recordLeadContact } from './store'
import { looksLikePhoneAlert, phonesIn, understandLeadMail, type LeadIntake } from './understand'
import { LEAD_COLUMNS, phoneKey, type LeadRow } from './types'

/** At most this many mails are read live per push. */
export const LEAD_READS_PER_PASS = 25
/** Calls a phone service sends one after the other land in one thread: the ones this close to the newest are all read. */
const ALERT_BURST_MS = 10 * 60_000

export interface LeadMailArgs {
  userId: string
  workspaceId: string
  provider: 'google' | 'microsoft'
  accountId: string | null
  threadIds: readonly string[]
  mailboxEmail: string | null
  getAccessToken?: () => Promise<string | null>
}

export interface LeadIntakeDeps {
  arrivals?: typeof emailArrivals
  known?: typeof knownSenders
  own?: typeof ownMailAddresses
  members?: (workspaceId: string, emails: string[]) => Promise<{ has(email: string): boolean }>
  readThread?: typeof readEmailThread
  understand?: typeof understandLeadMail
  makeContact?: typeof findOrCreateContact
  dealsOf?: typeof dealsOfLeads
  paused?: (db: SupabaseClient, workspaceId: string) => Promise<string>
  blocked?: (db: SupabaseClient, userId: string, workspaceId: string) => Promise<string | null>
  plan?: (userId: string) => Promise<boolean>
}

export interface LeadIntakeResult {
  answered: number
  /** The leads it is now your turn on: made, or written again. */
  leadIds: string[]
  /** Threads that could not be read or understood this time, or were past the pass's limit: to be tried again. */
  again: string[]
  skipped?: string
}

interface IndexRow {
  provider_thread_id: string
  from_email: string | null
  participant_emails: string[] | null
  is_draft: boolean | null
  last_message_at: string | null
}

type ContactRow = { id: string; email: string | null; secondary_emails: string[] | null; relationship_type: string | null }

const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/** The live contacts with one of these addresses, by address. */
async function contactsByEmail(db: SupabaseClient, workspaceId: string, addresses: readonly string[]): Promise<Map<string, ContactRow>> {
  const out = new Map<string, ContactRow>()
  if (!addresses.length) return out
  const columns = 'id, email, secondary_emails, relationship_type'
  const base = () => db.from('contact').select(columns).eq('workspace_id', workspaceId).is('merged_into_contact_id', null)
  const [primary, secondary] = await Promise.all([base().in('email', [...addresses]).limit(200), base().overlaps('secondary_emails', [...addresses]).limit(200)])
  const failed = primary.error ?? secondary.error
  if (failed) throw new Error(failed.message)
  for (const c of [...((secondary.data ?? []) as ContactRow[]), ...((primary.data ?? []) as ContactRow[])]) {
    for (const e of [c.email, ...(c.secondary_emails ?? [])]) if (e && addresses.includes(lower(e))) out.set(lower(e), c)
  }
  return out
}

/** Whether this person may see the contact: another member's private one is never matched for them. */
async function canSee(db: SupabaseClient, contactId: string, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc('contact_visible_to', { p_contact_id: contactId, p_user_id: userId })
  if (error) throw new Error(error.message)
  return data === true
}

/** The live contact with this address, as its primary or a secondary one, that `userId` may see, or null. */
export async function contactByEmail(db: SupabaseClient, workspaceId: string, email: string, userId: string): Promise<ContactRow | null> {
  const found = (await contactsByEmail(db, workspaceId, [lower(email)])).get(lower(email)) ?? null
  return found && (await canSee(db, found.id, userId)) ? found : null
}

/** The live contact with this number, however it was written, that `userId` may see, or null. */
export async function contactByPhone(db: SupabaseClient, workspaceId: string, phone: string, userId: string): Promise<ContactRow | null> {
  const key = phoneKey(phone)
  if (!key) return null
  const { data, error } = await db
    .from('contact')
    .select('id, email, secondary_emails, relationship_type, phone')
    .eq('workspace_id', workspaceId)
    .is('merged_into_contact_id', null)
    .ilike('phone', `%${key.slice(0, 3)}%${key.slice(3, 6)}%${key.slice(6)}%`)
    .order('created_at', { ascending: true })
    .limit(20)
  if (error) throw new Error(error.message)
  for (const c of (data ?? []) as Array<ContactRow & { phone: string | null }>) if (phoneKey(c.phone) === key && (await canSee(db, c.id, userId))) return c
  return null
}

/** A contact who only got in touch becomes a Lead; a customer, a partner or anyone sorted by hand stays what they are. */
async function markAsLead(db: SupabaseClient, contactId: string): Promise<void> {
  await db.from('contact').update({ relationship_type: 'lead' }).eq('id', contactId).eq('relationship_type', 'contact')
}

/** The call on the person's timeline: a line of our own, never the alert's words. */
async function logCall(db: SupabaseClient, workspaceId: string, contactId: string, at: string): Promise<void> {
  const { error } = await db.from('contact_interaction').insert({
    workspace_id: workspaceId,
    contact_id: contactId,
    interaction_type: 'note_added',
    title: 'Phone call, answered by your phone service',
    occurred_at: at,
    metadata: { kind: 'phone_call' },
  })
  if (error) {
    console.error('[leads] call not logged:', error.message)
    return
  }
  await db.rpc('update_contact_interaction_stats', { p_contact_id: contactId, p_occurred_at: at })
}

const sentAt = (m: Pick<EmailMessageForAI, 'dateISO' | 'date'>): string | null => {
  const t = Date.parse(m.dateISO ?? m.date)
  return Number.isFinite(t) ? new Date(Math.min(t, Date.now())).toISOString() : null
}

/** The name in "Marcus Lee <marcus@example.com>", or ''. */
const displayName = (from: string): string => from.replace(/<[^>]*>/g, '').replace(/^["'\s]+|["'\s]+$/g, '').trim()

export async function takeLeadsFromMail(db: SupabaseClient, args: LeadMailArgs, deps: LeadIntakeDeps = {}): Promise<LeadIntakeResult> {
  const result: LeadIntakeResult = { answered: 0, leadIds: [], again: [] }
  const threadIds = [...new Set(args.threadIds)]
  if (!threadIds.length) return result
  const { userId, workspaceId, provider, accountId } = args

  const settings = await readLeadSettings(db, workspaceId)
  const own = await (deps.own ?? ownMailAddresses)(db, userId)
  if (args.mailboxEmail) own.add(lower(args.mailboxEmail))

  let q = db
    .from('email_thread_index')
    .select('provider_thread_id, from_email, participant_emails, is_draft, last_message_at')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .eq('provider', provider)
    .in('provider_thread_id', threadIds)
  q = accountId ? q.eq('account_id', accountId) : q.is('account_id', null)
  const { data: indexed, error } = await q
  if (error) throw new Error(error.message)
  const rows = (indexed ?? []) as IndexRow[]

  // Everyone on these threads who is a contact, and the lead they have.
  const people = [...new Set(rows.flatMap((r) => [r.from_email, ...(r.participant_emails ?? [])]).map(lower).filter((e) => e.includes('@') && !own.has(e)))]
  const contacts = await contactsByEmail(db, workspaceId, people)
  const contactIds = [...new Set([...contacts.values()].map((c) => c.id))]
  const { data: leadRows, error: leadError } = contactIds.length
    ? await db.from('lead').select(LEAD_COLUMNS).eq('workspace_id', workspaceId).in('contact_id', contactIds)
    : { data: [], error: null }
  if (leadError) throw new Error(leadError.message)
  const leads = new Map(((leadRows ?? []) as unknown as LeadRow[]).map((l) => [l.contact_id, l]))

  // 1. The person wrote last: the leads on that thread are answered.
  for (const row of rows) {
    if (row.is_draft || !row.last_message_at || !own.has(lower(row.from_email))) continue
    for (const e of row.participant_emails ?? []) {
      const lead = leads.get(contacts.get(lower(e))?.id ?? '')
      if (lead?.turn === 'yours' && (await markLeadAnswered(db, lead, new Date(row.last_message_at).toISOString(), settings.followup_days))) {
        result.answered++
        leads.set(lead.contact_id, { ...lead, turn: 'theirs' })
      }
    }
  }

  // 2 and 3. Someone else wrote last.
  const arrivals = await (deps.arrivals ?? emailArrivals)(db, { userId, workspaceId, provider, accountId, threadIds, mailboxEmail: args.mailboxEmail, getAccessToken: args.getAccessToken, withoutLoop: true })
  if (!arrivals.length) return result
  const at = new Map(rows.map((r) => [r.provider_thread_id, r.last_message_at]))
  const known = await (deps.known ?? knownSenders)(db, { workspaceId, userId, addresses: arrivals.map((a) => a.fromEmail) })
  const members = await (deps.members ?? findMembersByEmail)(workspaceId, arrivals.map((a) => a.fromEmail ?? ''))
  const existing = arrivals.map((a) => leads.get(contacts.get(lower(a.fromEmail))?.id ?? '')).filter((l): l is LeadRow => !!l)
  const { deals } = existing.length ? await (deps.dealsOf ?? dealsOfLeads)(db, workspaceId, existing, { viewer: userId }) : { deals: new Map() }

  const toRead: Array<{ arrival: (typeof arrivals)[number]; closed: LeadRow | null }> = []
  for (const arrival of arrivals) {
    const from = lower(arrival.fromEmail)
    const lead = leads.get(contacts.get(from)?.id ?? '')
    const closed = !!lead && (deals.get(lead.contact_id)?.status ?? 'open') !== 'open'
    if (lead && !closed) {
      // An out-of-office after your answer is not them writing back.
      if (lead.turn === 'theirs' && (await answeredByMachine(arrival.threadId))) continue
      const { lead: now, outcome } = await recordLeadContact(db, {
        workspaceId,
        contactId: lead.contact_id,
        userId: lead.user_id,
        source: lead.source,
        at: new Date(at.get(arrival.threadId) ?? Date.now()).toISOString(),
        messageId: arrival.stableId ?? arrival.messageId,
        // Another member's mailbox can't answer on the lead's own thread, so it never takes the thread over.
        ...(lead.user_id === userId ? { mail: { provider, accountId, threadId: arrival.threadId } } : {}),
      })
      if (outcome !== 'seen') result.leadIds.push(now.id)
      continue
    }
    // Someone the person knows is no new lead. A phone service's own address may be in the CRM, and its alerts still count.
    const machine = isNoReplyAddress(from) || isNotificationAddress(from)
    if (members.has(from) || (known.has(from) && !closed && !machine)) continue
    toRead.push({ arrival, closed: closed ? lead! : null })
  }
  if (!toRead.length || (!settings.email && !settings.phone)) return result

  // The model reads from here on: the kill switch, a dormant workspace and the person's usage come first.
  if ((await (deps.paused ?? readAgentPausedState)(db, workspaceId)) !== 'active') return { ...result, skipped: 'paused' }
  const blocked = await (deps.blocked ?? draftingBlocked)(db, userId, workspaceId)
  if (blocked) return { ...result, skipped: blocked }
  const chatgptPlan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(userId)
  const understand = (message: EmailMessageForAI) => (deps.understand ?? understandLeadMail)(db, { userId, workspaceId, chatgptPlan, message })
  const { data: member } = await db.from('member').select('id').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle()
  const memberId = (member as { id: string } | null)?.id ?? null

  result.again.push(...toRead.slice(LEAD_READS_PER_PASS).map((r) => r.arrival.threadId))
  for (const { arrival, closed } of toRead.slice(0, LEAD_READS_PER_PASS)) {
    try {
      const thread: EmailThreadForAI | null = await (deps.readThread ?? readEmailThread)(userId, arrival.threadId, workspaceId, { accountId, provider })
      const sent = (thread?.messages ?? []).filter((m) => !m.isDraft)
      const latest = sent.at(-1)
      if (!thread || !latest || own.has(mailboxAddresses(latest.from)[0] ?? '')) continue

      const alerts = settings.phone && !closed
        ? sent.filter((m) => mailboxAddresses(m.from)[0] === mailboxAddresses(latest.from)[0] && looksLikePhoneAlert(m) && Date.parse(sentAt(latest) ?? '') - Date.parse(sentAt(m) ?? '') <= ALERT_BURST_MS)
        : []
      let wasCall = false
      for (const alert of alerts) {
        const when = sentAt(alert) ?? new Date().toISOString()
        if (await callAlreadyCounted(db, workspaceId, userId, alert, when)) {
          wasCall = true
          continue
        }
        const read = await understand(alert)
        if (read.kind !== 'phone_call' && read.kind !== 'spam_call') {
          // A person's own mail that talks about a call: read once, and it may still ask for work.
          if (alert === latest && (await takeMailLead(read))) wasCall = true
          continue
        }
        wasCall = true
        if (read.kind === 'phone_call' && read.phone) {
          const id = await takeCall(read, alert, when)
          if (id) result.leadIds.push(id)
        }
      }
      if (wasCall || alerts.includes(latest)) continue
      if (!settings.email || automatedThreadReason(thread.messages, args.mailboxEmail)) continue
      // They have written back and forth already: someone the person knows, whatever the CRM says.
      if (!closed && sent.some((m) => own.has(mailboxAddresses(m.from)[0] ?? ''))) continue
      await takeMailLead(await understand(latest))

      async function takeMailLead(read: LeadIntake): Promise<boolean> {
        if (read.kind !== 'work_request' || !settings.email || automatedThreadReason(thread!.messages, args.mailboxEmail)) return false
        const email = mailboxAddresses(latest!.from)[0]
        if (!email) return false
        const contact = closed
          ? { id: closed.contact_id }
          : await (deps.makeContact ?? findOrCreateContact)(workspaceId, { email, fullName: displayName(latest!.from) || read.name || email, source: 'email_sync', created_by_member_id: memberId, visibility: 'private' })
        if (!contact) return false
        await markAsLead(db, contact.id)
        const { lead, outcome } = await recordLeadContact(db, {
          workspaceId,
          contactId: contact.id,
          userId,
          source: 'email',
          request: read.request,
          at: sentAt(latest!) ?? new Date().toISOString(),
          messageId: arrival.stableId ?? arrival.messageId,
          mail: { provider, accountId, threadId: arrival.threadId },
          reopen: !!closed,
        })
        if (outcome !== 'seen') result.leadIds.push(lead.id)
        return outcome !== 'seen'
      }
    } catch (err) {
      // One mail that can't be read never holds up the others: it is tried again on its own.
      result.again.push(arrival.threadId)
      console.error('[leads] a mail was not read:', err instanceof Error ? err.message : err)
    }
  }
  result.leadIds = [...new Set(result.leadIds)]
  return result

  /** The thread's newest mail says it is an automatic reply (a list or tool header alone may still be a person). One that can't be read counts as a person's: better told once too often. */
  async function answeredByMachine(threadId: string): Promise<boolean> {
    try {
      const thread = await (deps.readThread ?? readEmailThread)(userId, threadId, workspaceId, { accountId, provider })
      const by = thread?.messages.filter((m) => !m.isDraft).at(-1)?.automatedBy
      return by === 'auto_submitted' || by === 'autoreply' || by === 'precedence'
    } catch {
      return false
    }
  }

  /** The caller's lead: the contact with that number, or a new one. */
  async function takeCall(read: LeadIntake, alert: EmailMessageForAI, when: string): Promise<string | null> {
    const phone = read.phone!
    let contactId = (await contactByPhone(db, workspaceId, phone, userId))?.id ?? null
    if (!contactId) {
      const name = read.name ?? formatLeadPhone(phone)
      const parts = read.name ? read.name.split(' ') : []
      const { data, error: insertError } = await db
        .from('contact')
        .insert({
          workspace_id: workspaceId,
          created_by_member_id: memberId,
          visibility: 'private',
          full_name: name,
          first_name: parts[0] ?? null,
          last_name: parts.slice(1).join(' ') || null,
          phone,
          relationship_type: 'lead',
          source: 'manual',
          metadata: { from: 'phone_call' },
        })
        .select('id')
        .single()
      if (insertError) throw new Error(insertError.message)
      contactId = (data as { id: string }).id
    } else await markAsLead(db, contactId)
    const { data: had } = await db.from('lead').select(LEAD_COLUMNS).eq('contact_id', contactId).maybeSingle()
    const before = had as unknown as LeadRow | null
    const beforeDeal = before ? (await (deps.dealsOf ?? dealsOfLeads)(db, workspaceId, [before], { viewer: userId })).deals.get(contactId) : null
    const { lead, outcome } = await recordLeadContact(db, {
      workspaceId,
      contactId,
      userId,
      source: 'phone',
      request: read.request,
      at: when,
      messageId: alert.messageId ?? null,
      canText: read.said_yes_to_texts,
      canTextNote: read.said_yes_to_texts ? 'said yes on the call' : read.said_yes_to_texts === false ? 'said no on the call' : null,
      offMail: true,
      reopen: !!beforeDeal && beforeDeal.status !== 'open',
    })
    if (outcome === 'seen') return null
    await logCall(db, workspaceId, contactId, when)
    return lead.id
  }
}

/** A call already on a lead (the alert's thread is read again when the next call lands in it): no model call for it. */
async function callAlreadyCounted(db: SupabaseClient, workspaceId: string, userId: string, alert: EmailMessageForAI, when: string): Promise<boolean> {
  for (const phone of phonesIn(`${alert.subject ?? ''}\n${alert.bodyText ?? ''}`)) {
    const contact = await contactByPhone(db, workspaceId, phone, userId)
    if (!contact) continue
    const { data } = await db.from('lead').select('id').eq('contact_id', contact.id).gte('last_contact_at', when).maybeSingle()
    if (data) return true
  }
  return false
}
