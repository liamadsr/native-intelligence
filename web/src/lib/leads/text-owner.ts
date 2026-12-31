/**
 * A new lead by text, where a yes sends the reply.
 *
 *   • a request with its reply written: the text shows the exact words, and
 *     "yes" sends them (an approval, tool `send_lead_reply`, answered on the
 *     path every texted approval takes: src/lib/sms/approvals.ts);
 *   • a request whose reply can't go by a yes (it has to be said on the phone,
 *     it misses something only the person knows, or it is too long to read in
 *     a text): the text says who and what, and to open the lead;
 *   • a booking: said once, nothing to answer.
 *
 * One text per turn, claimed on the lead (`texted_at`), inside the person's
 * hours; what came at night goes in the morning, several at once as one text.
 * A workspace nobody uses gets one text about that instead (./away.ts).
 * The words of a lead are a stranger's: links are taken out of them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { textPerson } from '@/lib/chat/text-turn-server'
import { claimReachNotice, releaseTextedApproval } from '@/lib/reach/notice'
import { createToolApproval } from '@/lib/safety/approvals'
import { backFromAway, leadsAway, tellAwayOnce, TRY_AGAIN } from './away'
import { dealsOfLeads, leadGroupOf } from './deal'
import { withinLeadHours } from './hours'
import { holdLeadReply, replyOf } from './reply'
import { sendLeadReply, type SendLeadDeps } from './send'
import { dropLeadApproval, readLeadSettings } from './store'
import { bookedWhen, firstName, LEAD_COLUMNS, type LeadReply, type LeadRow } from './types'

export const SEND_LEAD_REPLY_TOOL = 'send_lead_reply'
/** The longest reply a text shows whole: a yes is only ever to words the person has read. */
export const TEXTED_REPLY_MAX = 900
/** How long a lead's reply gets to be written before the text goes without it. */
const REPLY_GRACE_MS = 10 * 60_000
/** Past this a lead is no longer news; a night's hours are well inside it. */
const OLD_NEWS_MS = 24 * 60 * 60_000
/** More than this many at once (a night's worth) are one text. */
const ONE_BY_ONE = 3

export interface TextOwnerDeps {
  text?: typeof textPerson
  hold?: typeof createToolApproval
  claimNotice?: typeof claimReachNotice
  timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>
  dealsOf?: typeof dealsOfLeads
  now?: Date
  away?: typeof leadsAway
  tellAway?: typeof tellAwayOnce
  /** The reply had its chance: a lead without one is told now. */
  settled?: boolean
}

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|co|app|dev|me|ly|gl|us|info|biz|xyz|link)(?:\/\S*)?/gi
const plain = (s: string, max: number) => {
  const t = s.replace(LINK, '[link]').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

const FROM: Readonly<Record<LeadRow['source'], string>> = {
  form: ' from your website form',
  phone: ' from a call',
  email: ' by email',
  booking: ' from your website',
  text: ' by text',
  manual: '',
}
const STOP = 'Reply STOP to opt out.'
const nowSource = (lead: LeadRow) => lead.last_source ?? lead.later_sources?.at(-1) ?? lead.source

/** The text about one lead. `ask`: the reply a yes sends. Pure. */
export function leadText(lead: LeadRow, name: string, opts: { group: 'yours' | 'booked'; ask: LeadReply | null; timeZone: string }): string {
  const who = plain(name, 60)
  if (opts.group === 'yours' && lead.reply_failed) return `Your reply didn’t reach ${who}. Your words are saved. Open Leads to call them or change it. ${STOP}`
  if (opts.group === 'booked') {
    return `${who} booked on your website for ${bookedWhen(lead.booked_for!, opts.timeZone)}${lead.booked_what ? `: ${plain(lead.booked_what, 120)}` : ''}. Nothing to answer. ${STOP}`
  }
  const back = !!lead.answered_at || lead.later_sources?.length
  const head = `${back ? 'Your turn again' : 'New lead'}${FROM[nowSource(lead)]}: ${who}.${lead.request ? ` ${plain(lead.request, 160)}.` : ''}`
  if (!opts.ask) return `${head} Open Leads to answer. ${STOP}`
  const first = firstName(name)
  return `${head}\n\nHere’s a reply:\n“${opts.ask.text.trim()}”\n\nReply YES to ${opts.ask.kind === 'text' ? 'text' : 'email'} it to ${/\p{L}/u.test(first) ? first : 'them'}, or open the lead to change it. ${STOP}`
}

/** Several at once. Pure. */
export function manyLeadsText(names: readonly string[], booked: number): string {
  const shown = names.slice(0, 3).map((n) => plain(n, 40))
  const rest = names.length - shown.length
  return `${names.length} people got in touch: ${shown.join(', ')}${rest ? ` and ${rest} more` : ''}.${booked ? ` ${booked} of them booked.` : ''} They’re all on Leads. ${STOP}`
}

/** Texts what is due on these leads. Returns how many texts went out. Never throws for one person's failure. */
export async function textDueLeads(db: SupabaseClient, leads: readonly LeadRow[], deps: TextOwnerDeps = {}): Promise<number> {
  const now = deps.now ?? new Date()
  const byPerson = new Map<string, LeadRow[]>()
  for (const l of leads) {
    // Old news (a lead from before this was rolled out): on the page, never a late text. A reply that bounced is new.
    if (!l.texted_at && !l.reply_failed && now.getTime() - Date.parse(l.last_contact_at) > OLD_NEWS_MS) {
      await claim(db, l, now).catch(() => false)
      continue
    }
    if (l.texted_at || (l.turn !== 'yours' && !l.booked_for)) continue
    const key = `${l.workspace_id}:${l.user_id}`
    byPerson.set(key, [...(byPerson.get(key) ?? []), l])
  }
  let texts = 0
  for (const list of byPerson.values()) {
    const { workspace_id: workspaceId, user_id: userId } = list[0]
    try {
      const settings = await readLeadSettings(db, workspaceId)
      if (!settings.text_me || !settings.notify_new) {
        // Switched off: they are not kept for the day it is switched on.
        for (const l of list) await claim(db, l, now)
        continue
      }
      const zone = await (deps.timeZone ?? (async (d, who) => (await readMemberTimeZone(d, who)).timeZone))(db, { workspaceId, userId })
      if (!withinLeadHours(settings, zone, now)) continue
      // Nobody has used the workspace for two weeks: one text says so, and the leads wait on the page.
      if (await (deps.away ?? leadsAway)(db, workspaceId)) {
        if (await (deps.tellAway ?? tellAwayOnce)(db, { workspaceId, userId }, { now, timeZone: async () => zone })) texts++
        for (const l of list) await claim(db, l, now)
        continue
      }
      await backFromAway(db, workspaceId)
      const { deals } = await (deps.dealsOf ?? dealsOfLeads)(db, workspaceId, list, { viewer: userId })
      const { data: contacts } = await db.from('contact').select('id, full_name, phone').in('id', list.map((l) => l.contact_id))
      const people = new Map(((contacts ?? []) as Array<{ id: string; full_name: string; phone: string | null }>).map((c) => [c.id, c]))

      const due: Array<{ lead: LeadRow; group: 'yours' | 'booked'; name: string; reply: LeadReply | null }> = []
      for (const lead of list) {
        const group = leadGroupOf(lead.turn, deals.get(lead.contact_id) ?? null, lead.booked_for, now.getTime())
        const person = people.get(lead.contact_id)
        if (!person || (group !== 'yours' && group !== 'booked')) {
          await claim(db, lead, now)
          continue
        }
        const reply = group === 'yours' ? await replyOf(db, lead, userId, { phone: person.phone }) : null
        if (group === 'yours' && !reply && !deps.settled && now.getTime() - Date.parse(lead.last_contact_at) < REPLY_GRACE_MS) continue
        due.push({ lead, group, name: person.full_name, reply })
      }
      const mine: typeof due = []
      for (const d of due) if (await claim(db, d.lead, now)) mine.push(d)
      if (!mine.length) continue

      const text = deps.text ?? textPerson
      const send = async (body: string, kind: 'needs_you' | 'notice', of: typeof mine): Promise<boolean> => {
        const sent = await text(db, { userId, workspaceId, body, kind })
        if (sent.sent) texts++
        else if (TRY_AGAIN.has(sent.reason)) for (const d of of) await db.from('lead').update({ texted_at: null }).eq('id', d.lead.id).eq('texted_at', now.toISOString())
        return sent.sent
      }
      if (mine.length > ONE_BY_ONE) {
        await send(manyLeadsText(mine.map((d) => d.name), mine.filter((d) => d.group === 'booked').length), 'notice', mine)
        continue
      }
      const askOf = (d: (typeof mine)[number]) => (d.reply && !d.lead.reply_failed && d.reply.kind !== 'copy' && !d.reply.needs_input && !d.reply.stale && !d.reply.maybe_sent && d.reply.text.trim().length <= TEXTED_REPLY_MAX ? d.reply : null)
      // The one a yes answers goes last: a yes is only ever to the text just above it (src/lib/sms/approvals.ts).
      for (const d of [...mine].sort((a, b) => Number(!!askOf(a)) - Number(!!askOf(b)))) {
        const ask = askOf(d)
        const approvalId = ask ? await holdForYes(db, d.lead, d.name, ask, deps) : null
        const sent = await send(leadText(d.lead, d.name, { group: d.group, ask: approvalId ? ask : null, timeZone: zone }), approvalId ? 'needs_you' : 'notice', [d])
        // An ask that never reached the phone isn't one a plain "yes" may answer.
        if (!sent && approvalId) {
          await releaseTextedApproval(db, { userId, approvalId })
          await dropLeadApproval(db, approvalId)
        }
      }
    } catch (err) {
      console.error('[leads] texts failed for a person:', err instanceof Error ? err.message : err)
    }
  }
  return texts
}

async function claim(db: SupabaseClient, lead: LeadRow, now: Date): Promise<boolean> {
  const { data, error } = await db.from('lead').update({ texted_at: now.toISOString() }).eq('id', lead.id).is('texted_at', null).select('id')
  if (error) throw new Error(error.message)
  return ((data as unknown[] | null) ?? []).length === 1
}

/** Holds the reply for the person's yes, and claims its ask by text. Null when it can't be held: the text then only tells. */
async function holdForYes(db: SupabaseClient, lead: LeadRow, name: string, reply: LeadReply, deps: TextOwnerDeps): Promise<string | null> {
  if (lead.approval_id) await dropLeadApproval(db, lead.approval_id)
  const first = firstName(name)
  const held = await (deps.hold ?? createToolApproval)(db, {
    door: 'chat',
    userId: lead.user_id,
    workspaceId: lead.workspace_id,
    toolName: SEND_LEAD_REPLY_TOOL,
    sideEffect: 'external-write',
    input: { to: reply.to, reply: reply.text.trim() },
    conversationId: null,
    context: { leadReply: { leadId: lead.id, lastContactAt: lead.last_contact_at }, tools: { origin: { actor: 'agent', depth: 1 } } },
    reason: 'lead_reply',
    card: { title: `${reply.kind === 'text' ? 'Text' : 'Email'} ${first} this reply?`, why: reply.text.trim().slice(0, 480) },
    // The lead's own page asks it in the app: the home thread doesn't ask a second time.
    announce: false,
  })
  if (!held.ok) {
    console.warn('[leads] a reply was not held for a yes:', held.code)
    return null
  }
  const notice = await (deps.claimNotice ?? claimReachNotice)(db, { userId: lead.user_id, workspaceId: lead.workspace_id, approvalId: held.approvalId, channel: 'sms' })
  if (notice !== 'claimed') {
    // With no ask on the ledger a yes would answer nothing: the text only tells.
    if (notice === 'unavailable') await dropLeadApproval(db, held.approvalId)
    return null
  }
  await db.from('lead').update({ approval_id: held.approvalId }).eq('id', lead.id)
  return held.approvalId
}

const leadById = async (db: SupabaseClient, leadId: string): Promise<LeadRow | null> => {
  const { data, error } = await db.from('lead').select(LEAD_COLUMNS).eq('id', leadId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as LeadRow | null) ?? null
}

/** Whether the held reply is still this person's to send (approvals.ts approvalCeilingPermits). */
export async function leadReplyPermits(db: SupabaseClient, row: { workspace_id: string; user_id: string; tool: string; context?: { leadReply?: { leadId?: unknown } } | null }): Promise<boolean> {
  const leadId = row.context?.leadReply?.leadId
  if (row.tool !== SEND_LEAD_REPLY_TOOL || typeof leadId !== 'string') return false
  const lead = await leadById(db, leadId)
  return !!lead && lead.workspace_id === row.workspace_id && lead.user_id === row.user_id
}

/** The person said yes: the words they were shown go out, or nothing does. */
export async function sendApprovedLeadReply(
  db: SupabaseClient,
  args: { userId: string; workspaceId: string; leadId: string; lastContactAt: string; text: string; /** Where they were told it goes. */ to: string | null },
  deps: SendLeadDeps & { timeZone?: TextOwnerDeps['timeZone']; now?: Date } = {},
): Promise<Record<string, unknown>> {
  const no = (error: string) => ({ success: false, error, said: `${error} Nothing was sent.` })
  const lead = await leadById(db, args.leadId)
  if (!lead || lead.workspace_id !== args.workspaceId || lead.user_id !== args.userId) return no('That lead is gone.')
  const { data } = await db.from('contact').select('full_name, phone').eq('id', lead.contact_id).maybeSingle()
  const contact = data as { full_name: string; phone: string | null } | null
  const first = firstName(contact?.full_name ?? 'them')
  if (lead.turn !== 'yours') return no(`${first} already has an answer.`)
  if (Date.parse(lead.last_contact_at) !== Date.parse(args.lastContactAt)) return no(`${first} wrote again after I texted you. Open the lead to read it and answer.`)
  const reply = await replyOf(db, lead, args.userId, { phone: contact?.phone ?? null })
  if (!reply || reply.kind === 'copy' || reply.text.trim() !== args.text || reply.to !== args.to) return no('The reply has changed since I texted you. Open the lead to read it.')
  const sent = await sendLeadReply(db, lead, args.userId, { draftId: reply.draft_id, text: args.text }, deps)
  if (!sent.ok) return { success: false, error: sent.error, said: `${sent.error.replace(/\.$/, '')}. ${first} is still waiting on Leads.` }
  const zone = await (deps.timeZone ?? (async (d, who) => (await readMemberTimeZone(d, who)).timeZone))(db, { workspaceId: args.workspaceId, userId: args.userId })
  const at = (deps.now ?? new Date()).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
  return { success: true, said: `Sent to ${first} at ${at}. I’ll text you when they answer.` }
}

/**
 * The assistant's answer to someone who texted the business: true when it must
 * not go out by itself. It is kept as their open lead's reply (and the owner is
 * texted it), or dropped when the lead was settled another way meanwhile. Throws when that can't be told.
 */
export async function heldForLead(db: SupabaseClient, guestId: string, text: string, deps: TextOwnerDeps = {}): Promise<boolean> {
  const lead = await holdLeadReply(db, guestId, text)
  // The person pressed Stop: the answer is dropped, and the lead waits for their own.
  if (lead === 'stopped') return true
  if (!lead) {
    // Settled while the assistant wrote (answered, booked, gone to email): what needed a yes is dropped, never sent.
    const { data, error } = await db.from('agent_guest').select('answers_held').eq('id', guestId).maybeSingle()
    if (error) throw new Error(error.message)
    return (data as { answers_held?: boolean } | null)?.answers_held === true
  }
  await textDueLeads(db, [lead], { ...deps, settled: true })
  return true
}
