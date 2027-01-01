/**
 * The reply waiting for the person's yes. Nothing here sends anything.
 *
 *   • A lead who wrote: the draft on their mail thread, the same one Mail
 *     shows (email_draft). Arriving mail is drafted by the mail pipeline; when
 *     it wrote none, this asks for one, inside the same gates and daily cap.
 *   • A lead who called: a short message to copy into a text or say on the
 *     phone, kept on the lead (reply_text) until they are answered.
 *   • A lead from the website: an email to the address they typed, never to
 *     the website's; kept on the lead too.
 *   • A lead who texted the business's number: the assistant's answer, held
 *     here for the person's yes (holdLeadReply) instead of going out.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityTextResult, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { dailyCapCheck, arrivalGate } from '@/lib/email/arrival-drafts'
import { generateEmailDrafts } from '@/lib/crm/email-drafts'
import { getBusinessProfile, getQuote } from '@/lib/customers/store'
import { dropLeadApproval, tellScreens } from './store'
import { discardEmailDrafts } from '@/lib/email/discard-drafts'
import { quoteSummary } from '@/lib/customers/types'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { leadsAway } from './away'
import { leadChannel, type LeadChannel } from './channel'
import { LEAD_COLUMNS, type LeadReply, type LeadRow } from './types'
import { formatLeadPhone } from './phone'

const OPEN = ['pending_review', 'edited'] as const
const REPLY_MAX = 4000

/** A part only the person can fill in is still in the text. Pure. */
export const needsInput = (text: string): boolean => /\[NEEDS INPUT\b/i.test(text)

/** A send is under way for this long; after it, its server is gone. */
export const CLAIM_MS = 2 * 60_000

/** A reply not written after this long isn't coming: the page offers Write a reply again. */
export const WRITING_MS = 3 * 60_000

const after = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && (!b || Date.parse(a) > Date.parse(b))

/** A reply is being written for this lead right now. Pure. */
export const beingWritten = (lead: Pick<LeadRow, 'turn' | 'writing_at' | 'writing_stopped_at'>, now = Date.now()): boolean =>
  lead.turn === 'yours' && !!lead.writing_at && now - Date.parse(lead.writing_at) < WRITING_MS && after(lead.writing_at, lead.writing_stopped_at)

/** The person pressed Stop since `since`. */
async function stoppedSince(db: SupabaseClient, leadId: string, since: string): Promise<boolean> {
  const { data, error } = await db.from('lead').select('writing_stopped_at').eq('id', leadId).maybeSingle()
  if (error) throw new Error(error.message)
  const at = (data as { writing_stopped_at?: string | null } | null)?.writing_stopped_at
  return !!at && Date.parse(at) >= Date.parse(since)
}

/** Stop: whatever is being written for this lead is thrown away when it is done. One that was finished first stays, waiting for a yes like any other. */
export async function stopLeadReply(db: SupabaseClient, lead: Pick<LeadRow, 'id' | 'contact_id'>): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await db.from('lead').update({ writing_at: null, writing_stopped_at: now, updated_at: now }).eq('id', lead.id)
  if (error) throw new Error(error.message)
  await tellScreens(db, lead.contact_id)
}

/** A send was started, is over, and never said whether the mail went out. Pure. */
export const maybeSent = (lead: Pick<LeadRow, 'send_ref' | 'sending_at'>, now = Date.now()): boolean =>
  !!lead.send_ref && (!lead.sending_at || Date.parse(lead.sending_at) < now - CLAIM_MS)

export interface LeadDraft {
  id: string
  subject: string | null
  body_text: string | null
  body_html: string | null
  to_emails: string[] | null
  cc_emails: string[] | null
  provider_draft_id: string | null
  stale: boolean | null
}

/** The open draft on the lead's thread, the person's own only. */
export async function openDraftOf(db: SupabaseClient, lead: Pick<LeadRow, 'user_id' | 'provider_thread_id' | 'workspace_id'>, userId: string): Promise<LeadDraft | null> {
  if (!lead.provider_thread_id || lead.user_id !== userId) return null
  const { data, error } = await db
    .from('email_draft')
    .select('id, subject, body_text, body_html, to_emails, cc_emails, provider_draft_id, stale')
    .eq('user_id', userId)
    .eq('workspace_id', lead.workspace_id)
    .eq('provider_thread_id', lead.provider_thread_id)
    .in('status', [...OPEN])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as LeadDraft | null) ?? null
}

/** The reply a lead's page shows, or null when none is written. */
export async function replyOf(db: SupabaseClient, lead: LeadRow, userId: string, contact: { phone: string | null }): Promise<LeadReply | null> {
  if (lead.turn !== 'yours') return null
  const channel = leadChannel(lead)
  if (channel === 'thread') {
    const draft = await openDraftOf(db, lead, userId)
    if (!draft?.body_text) return null
    return { kind: 'email', draft_id: draft.id, text: draft.body_text, to: draft.to_emails?.join(', ') || null, cc: draft.cc_emails?.join(', ') || null, stale: draft.stale === true, maybe_sent: maybeSent(lead), needs_input: needsInput(draft.body_text) }
  }
  if (!lead.reply_text) return null
  const phone = lead.reach_phone ?? contact.phone
  const mine = lead.user_id === userId
  return {
    // Another member can read a reply and say it on the phone, but it is not theirs to send.
    kind: channel === 'call' || !mine ? 'copy' : channel,
    draft_id: null,
    text: lead.reply_text,
    to: channel === 'email' ? lead.reach_email : phone ? formatLeadPhone(phone) : null,
    cc: null,
    stale: false,
    maybe_sent: channel !== 'call' && maybeSent(lead),
    needs_input: needsInput(lead.reply_text),
  }
}

export interface WriteReplyDeps {
  run?: typeof runUtilityTask
  drafts?: typeof generateEmailDrafts
  gate?: typeof arrivalGate
  plan?: (userId: string) => Promise<boolean>
  discard?: (db: SupabaseClient, userId: string, draftId: string) => Promise<boolean>
}

/** The draft goes, here and in the mailbox. False when it is still there. */
async function discardDraft(db: SupabaseClient, userId: string, draftId: string): Promise<boolean> {
  const { discarded } = await discardEmailDrafts(db, userId, { draftIds: [draftId], reason: 'other', note: 'Stopped while it was written', by: 'person' })
  return discarded > 0
}

/**
 * Writes the reply when the lead has none. `asked`: the person pressed Write a
 * reply (else it is the app's own, after a lead comes in, and counts toward
 * the daily cap on drafts nobody asked for). Returns what happened.
 */
export async function writeLeadReply(db: SupabaseClient, lead: LeadRow, opts: { asked: boolean }, deps: WriteReplyDeps = {}): Promise<'written' | 'have' | 'blocked' | 'none' | 'stopped'> {
  if (lead.turn !== 'yours') return 'none'
  // Stopped since they last wrote: only the person's own press starts another.
  if (!opts.asked && (await stoppedSince(db, lead.id, lead.last_contact_at))) return 'stopped'
  const channel = leadChannel(lead)
  // Their text is being answered by the assistant right now: its answer is the reply (holdLeadReply).
  if (channel === 'text' && !opts.asked) return lead.reply_text ? 'have' : 'none'
  const { user_id: userId, workspace_id: workspaceId } = lead
  if (!opts.asked) {
    const { blocked } = await (deps.gate ?? ((d, u, w) => arrivalGate(d, u, w, undefined, { isDormant: leadsAway })))(db, userId, workspaceId)
    if (blocked) return 'blocked'
  }
  if (channel === 'thread' ? await openDraftOf(db, lead, userId) : lead.reply_text) return 'have'
  // The page shows it being written, with a Stop.
  const began = new Date().toISOString()
  const { error: unmarked } = await db.from('lead').update({ writing_at: began }).eq('id', lead.id).eq('turn', 'yours')
  if (unmarked) throw new Error(unmarked.message)
  await tellScreens(db, lead.contact_id)
  try {
    return await write(db, lead, channel, opts, began, deps)
  } finally {
    await db.from('lead').update({ writing_at: null }).eq('id', lead.id).eq('writing_at', began)
    await tellScreens(db, lead.contact_id)
  }
}

async function write(db: SupabaseClient, lead: LeadRow, channel: LeadChannel, opts: { asked: boolean }, began: string, deps: WriteReplyDeps): Promise<'written' | 'have' | 'none' | 'stopped'> {
  const { user_id: userId, workspace_id: workspaceId } = lead
  if (channel === 'thread') {
    const made = await (deps.drafts ?? generateEmailDrafts)(userId, workspaceId, {
      thread_ids: [lead.provider_thread_id!],
      max_drafts: 1,
      // They asked for work and are waiting: whether to reply is settled, only the words are open.
      replyIntent: 'explicit',
      origin: opts.asked ? 'explicit' : 'automatic',
      ...(opts.asked ? {} : { allowAnother: dailyCapCheck(db, userId, workspaceId) }),
    })
    if (await stoppedSince(db, lead.id, began)) {
      // The one made here only: another may have been asked for since.
      const id = made.count > 0 ? made.drafts[0]?.id : null
      if (typeof id !== 'string' || (await (deps.discard ?? discardDraft)(db, userId, id))) return 'stopped'
      // The mailbox didn't let it go: the page shows what is there.
      return 'written'
    }
    // What happened to the draft before this one.
    if (made.count > 0) await db.from('lead').update({ reply_failed: null }).eq('id', lead.id).eq('turn', 'yours')
    return made.count > 0 ? 'written' : 'none'
  }

  const [{ data: contact }, { data: member }, profile, quote] = await Promise.all([
    db.from('contact').select('full_name, phone').eq('id', lead.contact_id).maybeSingle(),
    db.from('member').select('display_name').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle(),
    getBusinessProfile(db, workspaceId).catch(() => null),
    lead.quote_id ? getQuote(db, workspaceId, lead.quote_id).catch(() => null) : null,
  ])
  const who = contact as { full_name: string; phone: string | null } | null
  if (!who) return 'none'
  const userName = ((member as { display_name?: string | null } | null)?.display_name ?? '').trim() || 'the business'
  // A caller nobody named is stored under their number: that is no name to greet them by.
  const named = /\p{L}/u.test(who.full_name)
  const message = [
    `From: ${userName}${profile?.businessName ? `, ${profile.businessName}` : ''}`,
    profile?.customerFacts ? `About the business:\n${profile.customerFacts.slice(0, 4000)}` : null,
    `${channel === 'call' ? 'The caller' : 'The customer'}:\n${wrapUntrusted([named ? `Name: ${who.full_name}` : 'Name: not given', `Asked for: ${lead.request ?? 'not said'}`, quote ? `Their quote from the website: ${quoteSummary(quote)}` : null].filter(Boolean).join('\n'), 'WORKSPACE')}`,
  ].filter(Boolean).join('\n\n')

  const chatgptPlan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(userId)
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: UtilityTextResult | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'lead_reply',
      supabase: db,
      workspaceId,
      userId,
      ...(chatgptPlan ? { chatgptPlan: true } : {}),
      params: { userName, channel },
      message,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(userId, 'lead_reply', report, result, started, { workspace_id: workspaceId })
  }
  const text = (result?.text ?? '').trim().replace(/^["“]|["”]$/g, '').slice(0, REPLY_MAX)
  if (await stoppedSince(db, lead.id, began)) return 'stopped'
  if (!text) return 'none'
  const { data: saved, error } = await db
    .from('lead')
    .update({ reply_text: text, reply_failed: null, updated_at: new Date().toISOString() })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    .is('reply_text', null)
    // Not stopped between the look and this write.
    .eq('writing_at', began)
    .select('id')
  if (error) throw new Error(error.message)
  if (((saved as unknown[] | null) ?? []).length) return 'written'
  return (await stoppedSince(db, lead.id, began)) ? 'stopped' : 'have'
}

/**
 * The assistant's answer to someone who texted the business's number, kept as
 * the drafted reply of their open lead: it goes out on the person's yes. Null
 * when no lead of theirs waits; 'stopped' when the person pressed Stop since
 * they wrote, and the answer is dropped. Throws when
 * it can't be told, so an answer that needs a yes is never sent without one.
 */
export async function holdLeadReply(db: SupabaseClient, guestId: string, text: string): Promise<LeadRow | 'stopped' | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: asked, error: unread } = await db.from('lead').select('id, approval_id, last_contact_at, writing_stopped_at').eq('guest_id', guestId).eq('turn', 'yours').limit(1)
    if (unread) throw new Error(unread.message)
    const waiting = (asked as Array<Pick<LeadRow, 'id' | 'approval_id' | 'last_contact_at' | 'writing_stopped_at'>> | null)?.[0]
    if (!waiting) return null
    const { writing_stopped_at: stopped } = waiting
    if (stopped && Date.parse(stopped) >= Date.parse(waiting.last_contact_at)) return 'stopped'
    const save = db
      .from('lead')
      .update({ reply_text: text.trim().slice(0, REPLY_MAX), texted_at: null, approval_id: null, writing_at: null, reply_failed: null, updated_at: new Date().toISOString() })
      .eq('id', waiting.id)
      .eq('guest_id', guestId)
      .eq('turn', 'yours')
    // Stopped between the look and this write: look again.
    const { data, error } = await (stopped ? save.eq('writing_stopped_at', stopped) : save.is('writing_stopped_at', null)).select(LEAD_COLUMNS)
    if (error) throw new Error(error.message)
    const lead = (data as unknown as LeadRow[] | null)?.[0]
    if (!lead) continue
    // New words need their own yes: the ask before them is taken back.
    if (waiting.approval_id) await dropLeadApproval(db, waiting.approval_id)
    await db.from('contact').update({ updated_at: new Date().toISOString() }).eq('id', lead.contact_id)
    return lead
  }
  throw new Error('The lead kept changing while its reply was kept')
}
