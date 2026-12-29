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

/** The lead table has no realtime of its own: its contact's change is what tells the open screens. */
async function tellScreens(db: SupabaseClient, contactId: string): Promise<void> {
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
}

export type LeadContactResult = { lead: LeadRow; outcome: 'new' | 'reopened' | 'again' | 'seen' }

const clip = (v: string | null | undefined, max: number): string | null => {
  const s = (v ?? '').replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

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
          request: clip(input.request, 200),
          turn: 'yours',
          waiting_since: input.at,
          opened_at: input.at,
          last_contact_at: input.at,
          can_text: input.canText ?? null,
          can_text_note: clip(input.canTextNote, 120),
          last_message_id: input.messageId ?? null,
          ...mail,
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
    const patch: Record<string, unknown> = {
      last_contact_at: input.at,
      updated_at: now,
      ...(input.messageId ? { last_message_id: input.messageId } : {}),
      ...mail,
      ...(input.canText != null ? { can_text: input.canText, can_text_note: clip(input.canTextNote, 120) } : {}),
    }
    if (!waiting) {
      Object.assign(patch, { turn: 'yours', waiting_since: input.at, nudged_at: null, reply_text: null, sending_at: null, send_ref: null })
      if (input.offMail && !input.mail) Object.assign(patch, { provider: null, account_id: null, provider_thread_id: null })
      if (input.request) patch.request = clip(input.request, 200)
    } else if (!current.request && input.request) patch.request = clip(input.request, 200)
    if (input.reopen) Object.assign(patch, { opened_at: input.at, source: input.source, user_id: input.userId, notified_at: null })

    const { data, error } = await db.from('lead').update(patch).eq('id', current.id).eq('turn', current.turn).eq('last_contact_at', current.last_contact_at).select(LEAD_COLUMNS)
    if (error) throw new Error(error.message)
    const row = (data as unknown as LeadRow[] | null)?.[0]
    if (!row) continue // It changed under us: read it again.
    // The follow-up date the last answer set has done its work: they wrote back.
    if (!waiting && current.answered_at) await clearOwnFollowUp(db, input.contactId, current.answered_at)
    await tellScreens(db, input.contactId)
    return { lead: row, outcome: input.reopen ? 'reopened' : 'again' }
  }
  throw new Error('The lead kept changing while it was written')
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
async function clearOwnFollowUp(db: SupabaseClient, contactId: string, answeredAt: string): Promise<void> {
  const { data } = await db.from('contact').select('next_followup_at').eq('id', contactId).maybeSingle()
  const at = (data as { next_followup_at?: string | null } | null)?.next_followup_at
  if (!at) return
  const gap = Date.parse(at) - Date.parse(answeredAt)
  if (gap > 0 && gap % DAY === 0) await db.from('contact').update({ next_followup_at: null }).eq('id', contactId).eq('next_followup_at', at)
}

/**
 * The person answered: the clock stops, it is the other side's turn, and the
 * first follow-up date is set (unless a later one is already there). An answer
 * from before they last got in touch answers nothing. Returns whether it did.
 */
export async function markLeadAnswered(db: SupabaseClient, lead: Pick<LeadRow, 'id' | 'contact_id' | 'last_contact_at'>, at: string, followupDays: number | null): Promise<boolean> {
  if (Date.parse(at) < Date.parse(lead.last_contact_at)) return false
  const { data, error } = await db
    .from('lead')
    .update({ turn: 'theirs', waiting_since: null, answered_at: at, nudged_at: null, reply_text: null, sending_at: null, send_ref: null, updated_at: new Date().toISOString() })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    // Someone who wrote again meanwhile is still waiting.
    .eq('last_contact_at', lead.last_contact_at)
    .select('id')
  if (error) throw new Error(error.message)
  if (!((data as unknown[] | null) ?? []).length) return false
  await tellScreens(db, lead.contact_id)
  if (followupDays !== null) {
    const next = followUpFrom(at, followupDays)
    const { data: contact } = await db.from('contact').select('next_followup_at').eq('id', lead.contact_id).maybeSingle()
    const have = (contact as { next_followup_at?: string | null } | null)?.next_followup_at
    if (!have || Date.parse(have) <= Date.parse(at)) await db.from('contact').update({ next_followup_at: next }).eq('id', lead.contact_id)
  }
  return true
}
