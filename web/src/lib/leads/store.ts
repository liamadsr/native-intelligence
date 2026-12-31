/**
 * The lead's row (migration 743), written by the server alone. Every write is
 * by lead id and guarded on what it read, so two mails arriving at once, or a
 * second click, never undo each other. Callers acting for a person check that
 * they may change the contact first (canEditContact).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchWorkspaceSettings } from '@/lib/workspace-settings'
import { LEAD_COLUMNS, leadSettingsFrom, type LeadRow, type LeadSettings, type LeadSource } from './types'

const DAY = 86_400_000
const FORM_TWICE_MS = 2 * 60_000

/** The lead table has no realtime of its own: its contact's change is what tells the open screens. */
export async function tellScreens(db: SupabaseClient, contactId: string): Promise<void> {
  await db.from('contact').update({ updated_at: new Date().toISOString() }).eq('id', contactId)
}

export async function readLeadSettings(db: SupabaseClient, workspaceId: string): Promise<LeadSettings> {
  return leadSettingsFrom(await fetchWorkspaceSettings(db, workspaceId))
}

export async function leadOfContact(db: SupabaseClient, contactId: string): Promise<LeadRow | null> {
  const { data, error } = await db.from('lead').select(LEAD_COLUMNS).eq('contact_id', contactId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as LeadRow | null) ?? null
}

/** True when the person's own client may change this contact (the table's own rule decides). */
export async function canEditContact(personDb: SupabaseClient, workspaceId: string, contactId: string): Promise<boolean> {
  const { data, error } = await personDb
    .from('contact')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('workspace_id', workspaceId)
    .select('id')
  return !error && ((data as unknown[] | null) ?? []).length === 1
}

export interface LeadContact {
  workspaceId: string
  contactId: string
  userId: string
  source: LeadSource
  /** What they asked for, in a line. */
  request?: string | null
  /** When they got in touch. */
  at: string
  messageId?: string | null
  canText?: boolean | null
  canTextNote?: string | null
  mail?: { provider: 'google' | 'microsoft'; accountId: string | null; threadId: string } | null
  /** They called or came by: it is answered that way, not on a mail thread from before. */
  offMail?: boolean
  /** Their last deal is Won or Lost: this starts a new one. */
  reopen?: boolean
  /** Where a reply goes when there is no mail thread (a form's own address, or their texts), and what its subject answers. */
  reach?: { email?: string | null; phone?: string | null; subject?: string | null; accountId?: string | null; provider?: 'google' | 'microsoft' | null } | null
  guestId?: string | null
  quoteId?: string | null
  /** A contact made for this lead who may be someone already there. */
  maybeSameAs?: string | null
  /** A phone call has a text of its own. `text`: it says all of this, so Leads never says it again; `quiet`: it wasn't worth one, and only what was already waiting to be said still is. */
  told?: 'text' | 'quiet'
}

export type LeadContactResult = { lead: LeadRow; outcome: 'new' | 'reopened' | 'again' | 'seen' }

const clip = (v: string | null | undefined, max: number): string | null => {
  const s = (v ?? '').replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/** The ways in once `next` is one of them: the first stays first, each other once, in order. Pure. */
export function withWayIn(lead: Pick<LeadRow, 'source' | 'later_sources'>, next: LeadSource): LeadSource[] {
  const later = lead.later_sources ?? []
  return next === lead.source || later.includes(next) ? later : [...later, next]
}

/** The columns that say where a reply goes. */
function reachPatch(input: Pick<LeadContact, 'reach' | 'guestId' | 'quoteId'>): Record<string, unknown> {
  const { reach } = input
  return {
    ...(reach?.email ? { reach_email: reach.email.slice(0, 320) } : {}),
    ...(reach?.phone ? { reach_phone: reach.phone.slice(0, 40) } : {}),
    ...(reach?.subject ? { reply_subject: clip(reach.subject, 200) } : {}),
    ...(input.guestId ? { guest_id: input.guestId } : {}),
    ...(input.quoteId ? { quote_id: input.quoteId } : {}),
  }
}

/** The mailbox a site's mail came to: the reply to the customer goes out from it. */
const mailboxPatch = (reach: LeadContact['reach']): Record<string, unknown> => (reach?.accountId ? { provider: reach.provider ?? null, account_id: reach.accountId, provider_thread_id: null } : {})

/**
 * Someone got in touch: their lead is made, or the one they have becomes your
 * turn. A second call or mail before an answer keeps the first time: the clock
 * never restarts on someone who is still waiting. The same message twice
 * changes nothing.
 */
export async function recordLeadContact(db: SupabaseClient, input: LeadContact): Promise<LeadContactResult> {
  const mail = input.mail ? { provider: input.mail.provider, account_id: input.mail.accountId, provider_thread_id: input.mail.threadId } : {}
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await leadOfContact(db, input.contactId)
    const now = new Date().toISOString()
    if (!current) {
      const { data, error } = await db
        .from('lead')
        .insert({
          workspace_id: input.workspaceId,
          contact_id: input.contactId,
          user_id: input.userId,
          source: input.source,
          last_source: input.source,
          request: clip(input.request, 200),
          turn: 'yours',
          waiting_since: input.at,
          opened_at: input.at,
          last_contact_at: input.at,
          can_text: input.canText ?? null,
          can_text_note: clip(input.canTextNote, 120),
          last_message_id: input.messageId ?? null,
          ...(input.maybeSameAs ? { maybe_same_as: input.maybeSameAs } : {}),
          ...reachPatch(input),
          ...(input.mail ? {} : mailboxPatch(input.reach)),
          ...mail,
          // Their text is the assistant's to answer, from this moment (holdLeadReply).
          ...(input.guestId ? { writing_at: now } : {}),
          ...(input.told ? { texted_at: now } : {}),
          ...(input.told === 'text' ? { notified_at: now } : {}),
        })
        .select(LEAD_COLUMNS)
        .single()
      if (!error) {
        await noteRequest(db, input.contactId, input.request)
        await tellScreens(db, input.contactId)
        return { lead: data as unknown as LeadRow, outcome: 'new' }
      }
      if (error.code === '23505') continue // Made a moment ago by another message of theirs.
      throw new Error(error.message)
    }
    if (input.messageId && current.last_message_id === input.messageId) return { lead: current, outcome: 'seen' }
    // Older than what is already counted (a late delivery), or older than the answer it got.
    if (Date.parse(input.at) < Date.parse(current.last_contact_at) || (current.answered_at && Date.parse(input.at) <= Date.parse(current.answered_at))) return { lead: current, outcome: 'seen' }

    const waiting = current.turn === 'yours' && !input.reopen
    // One form can send its business two mails, a moment apart: that is one enquiry.
    if (input.source === 'form' && waiting && [current.source, ...(current.later_sources ?? [])].includes('form') && Date.parse(input.at) - Date.parse(current.last_contact_at) < FORM_TWICE_MS) return { lead: current, outcome: 'seen' }
    const patch: Record<string, unknown> = {
      last_contact_at: input.at,
      updated_at: now,
      ...(input.messageId ? { last_message_id: input.messageId } : {}),
      ...reachPatch(input),
      ...mail,
      // The channel they use now is the one the reply takes: a text is answered by text, a mail by mail.
      ...(input.mail ? { guest_id: null } : {}),
      ...(input.reopen ? {} : { later_sources: withWayIn(current, input.source) }),
      // What became of the reply before this no longer matters.
      reply_failed: null,
      sent_sid: null,
      sent_text: null,
      sent_waiting_since: null,
      by_phone: false,
      last_source: input.source,
      ...(input.guestId ? { writing_at: now } : {}),
      ...(input.canText != null ? { can_text: input.canText, can_text_note: clip(input.canTextNote, 120) } : {}),
    }
    if (!waiting) {
      Object.assign(patch, { turn: 'yours', waiting_since: input.at, nudged_at: null, reply_text: null, sending_at: null, send_ref: null })
      // Somebody new to tell the person about by text, with its own reply.
      Object.assign(patch, { texted_at: null, approval_id: null })
      if (input.offMail && !input.mail) Object.assign(patch, { provider: null, account_id: null, provider_thread_id: null, ...(input.reopen || input.userId === current.user_id ? mailboxPatch(input.reach) : {}), ...(input.guestId ? {} : { guest_id: null }) })
      if (input.request) patch.request = clip(input.request, 200)
    } else {
      if (!current.request && input.request) patch.request = clip(input.request, 200)
      // They wrote again before the yes: the old one no longer sends, so the person is asked anew. A text's own answer is on its way.
      Object.assign(patch, { texted_at: null, approval_id: null, ...(input.guestId ? { reply_text: null } : {}) })
    }
    if (input.reopen) Object.assign(patch, { opened_at: input.at, source: input.source, later_sources: [], user_id: input.userId, notified_at: null, booked_for: null, booked_what: null, booked_at: null })
    if (input.told === 'text') Object.assign(patch, { texted_at: now, notified_at: now })
    else if (input.told === 'quiet' && !waiting) patch.texted_at = now

    const { data, error } = await db.from('lead').update(patch).eq('id', current.id).eq('turn', current.turn).eq('last_contact_at', current.last_contact_at).select(LEAD_COLUMNS)
    if (error) throw new Error(error.message)
    const row = (data as unknown as LeadRow[] | null)?.[0]
    if (!row) continue // It changed under us: read it again.
    if (current.approval_id) await dropLeadApproval(db, current.approval_id)
    // The follow-up date the last answer set has done its work: they wrote back.
    if (!waiting && current.answered_at) await clearOwnFollowUp(db, input.contactId, current.answered_at)
    await tellScreens(db, input.contactId)
    return { lead: row, outcome: input.reopen ? 'reopened' : 'again' }
  }
  throw new Error('The lead kept changing while it was written')
}

export interface LeadBooking {
  workspaceId: string
  contactId: string
  userId: string
  source: LeadSource
  at: string
  messageId?: string | null
  bookedFor: string
  what?: string | null
  /** Their last deal is Won or Lost, and this is another job. */
  reopen?: boolean
  reach?: LeadContact['reach']
  maybeSameAs?: string | null
  /** The person already knows: written with the booking, so no pass in between tells it. */
  told?: boolean
}

/**
 * Someone booked: there is nothing to answer, so no clock. An open request of
 * theirs is settled by it. Told once, like a new lead; the same booking's mail
 * a second time, or the same time again, changes nothing.
 */
export async function recordLeadBooking(db: SupabaseClient, input: LeadBooking): Promise<LeadContactResult> {
  const booked = { booked_for: input.bookedFor, booked_what: clip(input.what, 200), booked_at: input.at, last_source: input.source }
  const told = () => (input.told ? { notified_at: new Date().toISOString(), texted_at: new Date().toISOString() } : {})
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await leadOfContact(db, input.contactId)
    if (!current) {
      const { data, error } = await db
        .from('lead')
        .insert({
          workspace_id: input.workspaceId,
          contact_id: input.contactId,
          user_id: input.userId,
          source: input.source,
          request: clip(input.what, 200),
          turn: 'theirs',
          waiting_since: null,
          opened_at: input.at,
          last_contact_at: input.at,
          last_message_id: input.messageId ?? null,
          ...(input.maybeSameAs ? { maybe_same_as: input.maybeSameAs } : {}),
          ...reachPatch(input),
          ...mailboxPatch(input.reach),
          ...booked,
          ...told(),
        })
        .select(LEAD_COLUMNS)
        .single()
      if (!error) {
        await tellScreens(db, input.contactId)
        return { lead: data as unknown as LeadRow, outcome: 'new' }
      }
      if (error.code === '23505') continue
      throw new Error(error.message)
    }
    if (input.messageId && current.last_message_id === input.messageId) return { lead: current, outcome: 'seen' }
    if (Date.parse(input.at) < Date.parse(current.last_contact_at)) return { lead: current, outcome: 'seen' }
    if (current.booked_for && Date.parse(current.booked_for) === Date.parse(input.bookedFor)) return { lead: current, outcome: 'seen' }
    const { data, error } = await db
      .from('lead')
      .update({
        ...booked,
        ...reachPatch(input),
        turn: 'theirs',
        waiting_since: null,
        nudged_at: null,
        notified_at: null,
        texted_at: null,
        ...told(),
        approval_id: null,
        reply_text: null,
        writing_at: null,
        reply_failed: null,
        sent_sid: null,
        sent_text: null,
        sent_waiting_since: null,
        by_phone: false,
        last_contact_at: input.at,
        ...(input.messageId ? { last_message_id: input.messageId } : {}),
        ...(input.reopen ? { opened_at: input.at, source: input.source, later_sources: [], request: clip(input.what, 200) } : { later_sources: withWayIn(current, input.source) }),
        updated_at: new Date().toISOString(),
      })
      .eq('id', current.id)
      .eq('turn', current.turn)
      .eq('last_contact_at', current.last_contact_at)
      .select(LEAD_COLUMNS)
    if (error) throw new Error(error.message)
    const row = (data as unknown as LeadRow[] | null)?.[0]
    if (!row) continue
    if (current.approval_id) await dropLeadApproval(db, current.approval_id)
    await tellScreens(db, input.contactId)
    return { lead: row, outcome: input.reopen ? 'reopened' : 'again' }
  }
  throw new Error('The lead kept changing while it was written')
}

/** A booking called off: nobody is expected any more. Returns the lead when it had one. */
export async function clearLeadBooking(db: SupabaseClient, contactId: string, at: string, messageId?: string | null, bookedFor?: string | null): Promise<LeadRow | null> {
  const now = await leadOfContact(db, contactId)
  if (!now?.booked_for || (bookedFor && Date.parse(bookedFor) !== Date.parse(now.booked_for))) return null
  const { data, error } = await db
    .from('lead')
    .update({ booked_for: null, last_contact_at: at, ...(messageId ? { last_message_id: messageId } : {}), updated_at: new Date().toISOString() })
    .eq('contact_id', contactId)
    .eq('booked_for', now.booked_for)
    .lte('last_contact_at', at)
    .select(LEAD_COLUMNS)
  if (error) throw new Error(error.message)
  const row = (data as unknown as LeadRow[] | null)?.[0] ?? null
  if (row) await tellScreens(db, contactId)
  return row
}

/** The yes by text is no longer wanted (answered another way, or they wrote again): its card goes. Best effort. */
export async function dropLeadApproval(db: SupabaseClient, approvalId: string): Promise<void> {
  try {
    const { data } = await db.from('tool_approval').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', approvalId).eq('status', 'pending').select('id')
    if (!((data as unknown[] | null) ?? []).length) return
    const { expireLapsedApprovals } = await import('@/lib/safety/approvals')
    await expireLapsedApprovals(db, { approvalId })
  } catch (err) {
    console.error('[leads] an old yes was not taken back:', err instanceof Error ? err.message : err)
  }
}

/** What they asked for, as the contact's note, when it has none: their page says it as the list does. */
async function noteRequest(db: SupabaseClient, contactId: string, request: string | null | undefined): Promise<void> {
  const note = clip((request ?? '').replace(/[<>]/g, ''), 200)
  if (note) await db.from('contact').update({ notes: note }).eq('id', contactId).is('notes', null)
}

/** The follow-up date an answer sets: whole days after it, so it can be told from one a person picked. */
export function followUpFrom(answeredAt: string, days: number): string {
  return new Date(Date.parse(answeredAt) + days * DAY).toISOString()
}

/** Clears the contact's follow-up date when an answer set it (whole days after it), never one a person picked. */
export async function clearOwnFollowUp(db: SupabaseClient, contactId: string, answeredAt: string): Promise<void> {
  const { data } = await db.from('contact').select('next_followup_at').eq('id', contactId).maybeSingle()
  const at = (data as { next_followup_at?: string | null } | null)?.next_followup_at
  if (!at) return
  const gap = Date.parse(at) - Date.parse(answeredAt)
  if (gap > 0 && gap % DAY === 0) await db.from('contact').update({ next_followup_at: null }).eq('id', contactId).eq('next_followup_at', at)
}

/**
 * The person answered: the clock stops, it is the other side's turn, and the
 * first follow-up date is set (unless a later one is already there). An answer
 * from before they last got in touch answers nothing. `sent`: the text that
 * answered them, kept in case a carrier says it never arrived. Returns whether
 * it did.
 */
export async function markLeadAnswered(db: SupabaseClient, lead: Pick<LeadRow, 'id' | 'contact_id' | 'last_contact_at'>, at: string, followupDays: number | null, sent?: { sid: string; text: string; waitingSince: string | null }): Promise<boolean> {
  if (Date.parse(at) < Date.parse(lead.last_contact_at)) return false
  const { data, error } = await db
    .from('lead')
    .update({ turn: 'theirs', waiting_since: null, answered_at: at, nudged_at: null, reply_text: null, sending_at: null, send_ref: null, writing_at: null, reply_failed: null, sent_sid: sent?.sid ?? null, sent_text: sent?.text ?? null, sent_waiting_since: sent?.waitingSince ?? null, updated_at: new Date().toISOString() })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    // Someone who wrote again meanwhile is still waiting.
    .eq('last_contact_at', lead.last_contact_at)
    .select('id, approval_id')
  if (error) throw new Error(error.message)
  const row = (data as Array<{ approval_id: string | null }> | null)?.[0]
  if (!row) return false
  if (row.approval_id) await dropLeadApproval(db, row.approval_id)
  await tellScreens(db, lead.contact_id)
  if (followupDays !== null) {
    const next = followUpFrom(at, followupDays)
    const { data: contact } = await db.from('contact').select('next_followup_at').eq('id', lead.contact_id).maybeSingle()
    const have = (contact as { next_followup_at?: string | null } | null)?.next_followup_at
    if (!have || Date.parse(have) <= Date.parse(at)) await db.from('contact').update({ next_followup_at: next }).eq('id', lead.contact_id)
  }
  return true
}
