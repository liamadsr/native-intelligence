/**
 * What a carrier says about a reply after it left (POST /api/twilio/sms/status):
 * a text to a landline is taken, and refused a moment later. Its lead gets the
 * words back, is your turn again, and has waited since they first asked.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { failureOfCode } from './failure'
import { clearOwnFollowUp, tellScreens } from './store'
import { LEAD_COLUMNS, type LeadRow } from './types'

/** True when the text was a reply to a lead (its `sent_sid`), whether or not anything was left to undo. Throws on a failed read or write. */
export async function leadTextFailed(db: SupabaseClient, sid: string, code: number | null, deps: { wait?: (ms: number) => Promise<unknown> } = {}): Promise<boolean> {
  const find = async (): Promise<LeadRow | null> => {
    const { data, error } = await db.from('lead').select(LEAD_COLUMNS).eq('sent_sid', sid).limit(1)
    if (error) throw new Error(error.message)
    return (data as unknown as LeadRow[] | null)?.[0] ?? null
  }
  let lead = await find()
  // The carrier can be faster than our own note of the send, which is written when the reply's last text is out.
  for (const ms of [2_000, 5_000]) {
    if (lead) break
    await (deps.wait ?? ((n) => new Promise((r) => setTimeout(r, n))))(ms)
    lead = await find()
  }
  if (!lead) return false
  const { answered_at: answeredAt } = lead
  const { data, error } = await db
    .from('lead')
    .update({
      turn: 'yours',
      waiting_since: lead.sent_waiting_since ?? lead.last_contact_at,
      answered_at: null,
      reply_text: lead.sent_text,
      reply_failed: failureOfCode(code),
      sent_sid: null,
      sent_text: null,
      sent_waiting_since: null,
      // They were told it was sent: they are told it wasn't (./notify.ts, ./text-owner.ts).
      nudged_at: null,
      texted_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', lead.id)
    // Written to again, booked, or answered another way since: that stands.
    .eq('sent_sid', sid)
    .eq('turn', 'theirs')
    .select('id')
  if (error) throw new Error(error.message)
  if (!((data as unknown[] | null) ?? []).length) return true
  if (answeredAt) await clearOwnFollowUp(db, lead.contact_id, answeredAt)
  await tellScreens(db, lead.contact_id)
  return true
}
