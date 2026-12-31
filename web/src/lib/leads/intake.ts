/**
 * New mail and Leads. The push's sync (src/lib/inngest/email-functions.ts)
 * hands over the threads with a new newest message; for each, one of four
 * things happens:
 *
 *   • it is the mail a website sends its business, a form filled in or a
 *     booking made (./site-mail.ts): the customer it names is the lead, never
 *     its sender, even when that sender is the business's own address. No
 *     model reads it;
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
 * While the workspace is away (./away.ts), paused or out of usage, no model
 * reads anything: a website's mail and a phone service's alert still become
 * leads, by their shape, and the rest waits.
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
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { leadsAway } from './away'
import { dealsOfLeads, leadGroupOf } from './deal'
import { alertReference, websiteBooksHere } from '@/lib/website-booking/site-alerts'
import { cancelLeadBooking, takeArrival } from './door'
import { fetchThreadHeaders, HEADERS_MAX_ROWS, type HeaderRow, type ThreadHeader } from '@/lib/email/thread-headers'
import { contactByPhone, contactsByEmail, lower } from './people'
import { formatLeadPhone } from './phone'
import { markLeadAnswered, readLeadSettings, recordLeadContact } from './store'
import { readSiteMail, siteMailKind, type SiteMail } from './site-mail'
import { callByShape, looksLikePhoneAlert, mentionsCall, phonesIn, understandLeadMail, type LeadIntake } from './understand'
import { bookedWhen, LEAD_COLUMNS, type LeadRow } from './types'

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
  headers?: typeof fetchThreadHeaders
  understand?: typeof understandLeadMail
  makeContact?: typeof findOrCreateContact
  dealsOf?: typeof dealsOfLeads
  paused?: (db: SupabaseClient, workspaceId: string) => Promise<string>
  blocked?: (db: SupabaseClient, userId: string, workspaceId: string) => Promise<string | null>
  plan?: (userId: string) => Promise<boolean>
  timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>
}

export interface LeadIntakeResult {
  answered: number
  /** The leads it is now your turn on: made, or written again. */
  leadIds: string[]
  /** Threads that could not be read or understood this time, or were past the pass's limit: to be tried again. */
  again: string[]
  skipped?: string
}

interface IndexRow extends HeaderRow {
  from_email: string | null
  participant_emails: string[] | null
  is_draft: boolean | null
  last_message_at: string | null
}

/** Mail in these folders is nobody getting in touch. */
const NOT_ARRIVED = new Set(['spam', 'trash', 'drafts', 'sent'])
/** A website's mail older than this is not news (as emailArrivals has it). */
const RECENT_MS = 24 * 60 * 60_000

/** The address the app's own emails come from. */
const appSender = (): string | null => mailboxAddresses(process.env.EMAIL_FROM ?? '')[0] ?? null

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

const sentAt = (m: { dateISO?: string; date: string }): string | null => {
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
    .select('id, account_id, provider, provider_thread_id, provider_message_id, folder, from_email, participant_emails, is_draft, last_message_at')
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

  // Someone answering from another address than their contact has: the lead whose reply went out on that thread.
  const { data: threadLeads, error: threadError } = await db.from('lead').select(LEAD_COLUMNS).eq('workspace_id', workspaceId).eq('user_id', userId).in('provider_thread_id', threadIds)
  if (threadError) throw new Error(threadError.message)
  // Only a reply sent to an address typed on the website: on any other thread the lead is who wrote.
  const answeredTo = ((threadLeads ?? []) as unknown as LeadRow[]).filter((l) => l.reach_email)
  const onThread = new Map(answeredTo.map((l) => [l.provider_thread_id!, l.contact_id]))
  for (const l of answeredTo) if (!leads.has(l.contact_id)) leads.set(l.contact_id, l)
  const leadFor = (email: string | null, threadId: string) => leads.get(contacts.get(lower(email))?.id ?? '') ?? leads.get(onThread.get(threadId) ?? '')

  // 0. The website's own mail: whoever sent it, and whether or not the person knows that address.
  const fromSite = await takeSiteMail()

  // 1. The person wrote last: the leads on that thread are answered.
  for (const row of rows) {
    if (row.is_draft || !row.last_message_at || !own.has(lower(row.from_email)) || fromSite.has(row.provider_thread_id)) continue
    for (const e of new Set([...(row.participant_emails ?? []), ''])) {
      const lead = e ? leads.get(contacts.get(lower(e))?.id ?? '') : leads.get(onThread.get(row.provider_thread_id) ?? '')
      if (lead?.turn === 'yours' && (await markLeadAnswered(db, lead, new Date(row.last_message_at).toISOString(), settings.followup_days))) {
        result.answered++
        leads.set(lead.contact_id, { ...lead, turn: 'theirs' })
      }
    }
  }

  // 2 and 3. Someone else wrote last.
  const arrived = await (deps.arrivals ?? emailArrivals)(db, { userId, workspaceId, provider, accountId, threadIds, mailboxEmail: args.mailboxEmail, getAccessToken: args.getAccessToken, withoutLoop: true })
  const arrivals = arrived.filter((a) => !fromSite.has(a.threadId))
  if (!arrivals.length) return done()
  const at = new Map(rows.map((r) => [r.provider_thread_id, r.last_message_at]))
  const known = await (deps.known ?? knownSenders)(db, { workspaceId, userId, addresses: arrivals.map((a) => a.fromEmail) })
  const members = await (deps.members ?? findMembersByEmail)(workspaceId, arrivals.map((a) => a.fromEmail ?? ''))
  const existing = arrivals.map((a) => leadFor(a.fromEmail, a.threadId)).filter((l): l is LeadRow => !!l)
  const { deals } = existing.length ? await (deps.dealsOf ?? dealsOfLeads)(db, workspaceId, existing, { viewer: userId }) : { deals: new Map() }

  const toRead: Array<{ arrival: (typeof arrivals)[number]; closed: LeadRow | null }> = []
  for (const arrival of arrivals) {
    const from = lower(arrival.fromEmail)
    const lead = leadFor(from, arrival.threadId)
    // Someone who booked is not closed: a change they write about is your turn.
    const closed = !!lead && leadGroupOf(lead.turn, deals.get(lead.contact_id) ?? null, lead.booked_for) === 'closed'
    if (lead && !closed) {
      // An out-of-office after your answer is not them writing back.
      if (lead.turn === 'theirs' && (await answeredByMachine(arrival.threadId))) continue
      const { lead: now, outcome } = await recordLeadContact(db, {
        workspaceId,
        contactId: lead.contact_id,
        userId: lead.user_id,
        source: 'email',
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
    // Our own notices (a website's booking, Reply-To its customer) are nobody getting in touch.
    if (from && from === appSender()) continue
    if (members.has(from) || (known.has(from) && !closed && !machine)) continue
    toRead.push({ arrival, closed: closed ? lead! : null })
  }
  if (!toRead.length || (!settings.email && !settings.phone)) return done()

  const { data: member } = await db.from('member').select('id').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle()
  const memberId = (member as { id: string } | null)?.id ?? null

  // The model reads from here on: the kill switch, a workspace nobody uses and the person's usage come first.
  const paused = (await (deps.paused ?? readAgentPausedState)(db, workspaceId)) !== 'active'
  const blocked = paused ? 'paused' : await (deps.blocked ?? ((d, u, w) => draftingBlocked(d, u, w, { isDormant: leadsAway })))(db, userId, workspaceId)
  if (blocked) {
    if (settings.phone) await callsByShape()
    return { ...done(), skipped: blocked }
  }
  const chatgptPlan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(userId)
  const understand = (message: EmailMessageForAI) => (deps.understand ?? understandLeadMail)(db, { userId, workspaceId, chatgptPlan, message })
  result.again.push(...toRead.slice(LEAD_READS_PER_PASS).map((r) => r.arrival.threadId))
  for (const { arrival, closed } of toRead.slice(0, LEAD_READS_PER_PASS)) {
    try {
      const thread: EmailThreadForAI | null = await (deps.readThread ?? readEmailThread)(userId, arrival.threadId, workspaceId, { accountId, provider })
      const sent = (thread?.messages ?? []).filter((m) => !m.isDraft)
      const latest = sent.at(-1)
      if (!thread || !latest || own.has(mailboxAddresses(latest.from)[0] ?? '')) continue
      if (await bookedHere(latest)) continue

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
  return done()

  async function bookedHere(message: Pick<EmailMessageForAI, 'bodyText' | 'from'>): Promise<boolean> {
    const about = alertReference(message.bodyText)
    if (!about) return false
    // The customer answering, with the alert quoted below: their words, not the website's.
    const from = mailboxAddresses(message.from)[0]
    if (from && (message.bodyText ?? '').toLowerCase().includes(from.toLowerCase())) return false
    return websiteBooksHere(db, workspaceId, about.host)
  }

  function done(): LeadIntakeResult {
    return { ...result, leadIds: [...new Set(result.leadIds)], again: [...new Set(result.again)] }
  }

  /** Subjects and previews, asked of the mailbox now: the index keeps none (no stored mail). */
  async function headersOf(wanted: IndexRow[]): Promise<Record<string, ThreadHeader>> {
    const out: Record<string, ThreadHeader> = {}
    for (let i = 0; i < wanted.length; i += HEADERS_MAX_ROWS) {
      Object.assign(out, await (deps.headers ?? fetchThreadHeaders)(db, { userId, workspaceId, rows: wanted.slice(i, i + HEADERS_MAX_ROWS) }))
    }
    // The mailbox didn't answer for these: tried again, never quietly missed.
    result.again.push(...wanted.filter((r) => !out[r.id] && r.account_id && r.provider_message_id).map((r) => r.provider_thread_id))
    return out
  }

  /** The threads whose new mail is a website's (see 0): each customer it names is taken. */
  async function takeSiteMail(): Promise<Set<string>> {
    const taken = new Set<string>()
    if (!settings.form && !settings.booking) return taken
    const possible = rows.filter((row) => {
      if (row.is_draft || (row.folder && NOT_ARRIVED.has(row.folder))) return false
      if (Date.now() - Date.parse(row.last_message_at ?? '') > RECENT_MS) return false
      // From the business's own address it is the site's only when nobody else is on it: else the person wrote to someone.
      return !own.has(lower(row.from_email)) || (row.participant_emails ?? []).every((e) => own.has(lower(e)))
    })
    const headers = await headersOf(possible)
    const candidates = possible.filter((row) => siteMailKind(headers[row.id]?.subject ?? null))
    result.again.push(...candidates.slice(LEAD_READS_PER_PASS).map((r) => r.provider_thread_id))
    for (const row of candidates.slice(LEAD_READS_PER_PASS)) taken.add(row.provider_thread_id)
    if (!candidates.length) return taken
    const timeZone = await (deps.timeZone ?? (async (d, who) => (await readMemberTimeZone(d, who)).timeZone))(db, { workspaceId, userId })
    const { data: me } = await db.from('member').select('display_name').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle()
    const ownName = (me as { display_name?: string | null } | null)?.display_name ?? null
    for (const row of candidates.slice(0, LEAD_READS_PER_PASS)) {
      const threadId = row.provider_thread_id
      try {
        const thread = await (deps.readThread ?? readEmailThread)(userId, threadId, workspaceId, { accountId, provider })
        const sent = (thread?.messages ?? []).filter((m) => !m.isDraft)
        const newest = Date.parse(sentAt(sent.at(-1) ?? { date: '' }) ?? '')
        // Two people's forms can share a subject, and so a thread: the ones this close together are all read.
        for (const message of sent.filter((m) => newest - Date.parse(sentAt(m) ?? '') <= ALERT_BURST_MS)) {
          const when = sentAt(message)!
          // A website that books into the calendar here: its booking is on Leads by itself (src/lib/website-booking).
          if (await bookedHere(message)) {
            taken.add(threadId)
            continue
          }
          const site = readSiteMail(message, { timeZone, sentAt: Date.parse(when), own, ownName })
          if (!site) continue
          taken.add(threadId)
          const id = await takeSite(site, message, when, timeZone)
          if (id) result.leadIds.push(id)
        }
      } catch (err) {
        taken.add(threadId)
        result.again.push(threadId)
        console.error('[leads] a website’s mail was not read:', err instanceof Error ? err.message : err)
      }
    }
    return taken
  }

  async function takeSite(site: SiteMail, message: EmailMessageForAI, when: string, timeZone: string): Promise<string | null> {
    if (site.kind === 'form' ? !settings.form : !settings.booking) return null
    const messageId = message.messageId ?? null
    const who = { name: site.name, email: site.email, phone: site.phone }
    if (site.kind === 'cancelled') {
      await cancelLeadBooking(db, { workspaceId, userId, email: site.email, phone: site.phone, at: when, messageId, bookedFor: site.at })
      return null
    }
    // A move that names no time can't be shown: the site's own mail says it.
    if (site.kind === 'moved' && !site.at) return null
    const base = { workspaceId, userId, at: when, person: who, messageId, reach: { subject: site.kind === 'form' ? 'Your message to us' : 'Your booking', accountId, provider } }
    if (site.kind === 'form' || !site.at) {
      const taken = await takeArrival(db, { ...base, source: site.kind === 'form' ? 'form' : 'booking', request: site.request ?? (site.kind === 'form' ? null : 'A booking on your website') }, { dealsOf: deps.dealsOf })
      return taken && taken.outcome !== 'seen' ? taken.lead.id : null
    }
    const what = [site.request, site.total].filter(Boolean).join(', ') || null
    const value = site.total ? Number(site.total.replace(/[^\d.]/g, '')) : null
    const taken = await takeArrival(db, { ...base, source: 'booking', booked: { for: site.at, what, value: value && Number.isFinite(value) ? value : null } }, { dealsOf: deps.dealsOf })
    if (!taken || taken.outcome === 'seen') return null
    // "Call to confirm": it is on the calendar, and the customer still has to be called.
    if (/\bcall to confirm\b/i.test(message.subject ?? '')) {
      await recordLeadContact(db, { workspaceId, contactId: taken.lead.contact_id, userId, source: 'booking', at: new Date(Date.parse(when) + 1).toISOString(), request: `Call to confirm the booking for ${bookedWhen(site.at, timeZone)}`, offMail: true })
    }
    return taken.lead.id
  }

  /** With no model to read them: a phone service's alerts, by their labels. */
  async function callsByShape(): Promise<void> {
    const byThread = new Map(rows.map((r) => [r.provider_thread_id, r]))
    const open = toRead.filter(({ arrival, closed }) => !closed && byThread.has(arrival.threadId))
    const headers = await headersOf(open.map(({ arrival }) => byThread.get(arrival.threadId)!))
    const alerts = open.filter(({ arrival }) => {
      const h = headers[byThread.get(arrival.threadId)!.id]
      return !!h && mentionsCall(`${h.subject ?? ''}\n${h.snippet ?? ''}`)
    })
    for (const { arrival } of alerts.slice(0, LEAD_READS_PER_PASS)) {
      try {
        const thread = await (deps.readThread ?? readEmailThread)(userId, arrival.threadId, workspaceId, { accountId, provider })
        const sent = (thread?.messages ?? []).filter((m) => !m.isDraft)
        const newest = Date.parse(sentAt(sent.at(-1) ?? { date: '' }) ?? '')
        for (const alert of sent.filter((m) => looksLikePhoneAlert(m) && newest - Date.parse(sentAt(m) ?? '') <= ALERT_BURST_MS)) {
          const read = callByShape(alert)
          const when = sentAt(alert) ?? new Date().toISOString()
          if (read?.kind !== 'phone_call' || !read.phone || (await callAlreadyCounted(db, workspaceId, userId, alert, when))) continue
          const id = await takeCall(read, alert, when)
          if (id) result.leadIds.push(id)
        }
      } catch (err) {
        result.again.push(arrival.threadId)
        console.error('[leads] an alert was not read:', err instanceof Error ? err.message : err)
      }
    }
  }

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
      reopen: !!before && leadGroupOf(before.turn, beforeDeal ?? null, before.booked_for) === 'closed',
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
