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
import { dropLeadApproval } from './store'
import { quoteSummary } from '@/lib/customers/types'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { leadsAway } from './away'
import { leadChannel } from './channel'
import { LEAD_COLUMNS, type LeadReply, type LeadRow } from './types'
import { formatLeadPhone } from './phone'

const OPEN = ['pending_review', 'edited'] as const
const REPLY_MAX = 4000

/** A part only the person can fill in is still in the text. Pure. */
export const needsInput = (text: string): boolean => /\[NEEDS INPUT\b/i.test(text)

/** A send is under way for this long; after it, its server is gone. */
export const CLAIM_MS = 2 * 60_000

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
}

/**
 * Writes the reply when the lead has none. `asked`: the person pressed Write a
 * reply (else it is the app's own, after a lead comes in, and counts toward
 * the daily cap on drafts nobody asked for). Returns what happened.
 */
export async function writeLeadReply(db: SupabaseClient, lead: LeadRow, opts: { asked: boolean }, deps: WriteReplyDeps = {}): Promise<'written' | 'have' | 'blocked' | 'none'> {
  if (lead.turn !== 'yours') return 'none'
  const channel = leadChannel(lead)
  // Their text is being answered by the assistant right now: its answer is the reply (holdLeadReply).
  if (channel === 'text' && !opts.asked) return lead.reply_text ? 'have' : 'none'
  const { user_id: userId, workspace_id: workspaceId } = lead
  if (!opts.asked) {
    const { blocked } = await (deps.gate ?? ((d, u, w) => arrivalGate(d, u, w, undefined, { isDormant: leadsAway })))(db, userId, workspaceId)
    if (blocked) return 'blocked'
  }
  if (channel === 'thread') {
    if (await openDraftOf(db, lead, userId)) return 'have'
    const made = await (deps.drafts ?? generateEmailDrafts)(userId, workspaceId, {
      thread_ids: [lead.provider_thread_id!],
      max_drafts: 1,
      // They asked for work and are waiting: whether to reply is settled, only the words are open.
      replyIntent: 'explicit',
      origin: opts.asked ? 'explicit' : 'automatic',
      ...(opts.asked ? {} : { allowAnother: dailyCapCheck(db, userId, workspaceId) }),
    })
    return made.count > 0 ? 'written' : 'none'
  }
  if (lead.reply_text) return 'have'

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
  if (!text) return 'none'
  const { data: saved, error } = await db
    .from('lead')
    .update({ reply_text: text, updated_at: new Date().toISOString() })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    .is('reply_text', null)
    .select('id')
  if (error) throw new Error(error.message)
  if (!((saved as unknown[] | null) ?? []).length) return 'have'
  await db.from('contact').update({ updated_at: new Date().toISOString() }).eq('id', lead.contact_id)
  return 'written'
}

/**
 * The assistant's answer to someone who texted the business's number, kept as
 * the drafted reply of their open lead: it goes out on the person's yes. Null
 * when no lead of theirs waits. Throws when
 * it can't be told, so an answer that needs a yes is never sent without one.
 */
export async function holdLeadReply(db: SupabaseClient, guestId: string, text: string): Promise<LeadRow | null> {
  // New words need their own yes: the ask before them is taken back.
  const { data: asked, error: unread } = await db.from('lead').select('approval_id').eq('guest_id', guestId).eq('turn', 'yours').limit(1)
  if (unread) throw new Error(unread.message)
  const old = (asked as Array<{ approval_id: string | null }> | null)?.[0]?.approval_id
  if (old) await dropLeadApproval(db, old)
  const { data, error } = await db
    .from('lead')
    .update({ reply_text: text.trim().slice(0, REPLY_MAX), texted_at: null, approval_id: null, updated_at: new Date().toISOString() })
    .eq('guest_id', guestId)
    .eq('turn', 'yours')
    .select(LEAD_COLUMNS)
  if (error) throw new Error(error.message)
  const lead = (data as unknown as LeadRow[] | null)?.[0] ?? null
  if (lead) await db.from('contact').update({ updated_at: new Date().toISOString() }).eq('id', lead.contact_id)
  return lead
}
