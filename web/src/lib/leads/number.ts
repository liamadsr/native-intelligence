/**
 * "Use another number", after a text that couldn't arrive: the number is kept
 * on the lead (the contact's own stays), and the reply is asked again for it.
 * The business only texts people who texted it first, so the reply goes as a
 * text when this number did, and is otherwise the person's to call or copy
 * (`by_phone`), never an email in its place. A yes asked for the old number is
 * taken back: it was for somebody else's phone.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { findCustomerGuest } from '@/lib/customers/customer-guests'
import { normalizeE164 } from '@/lib/twilio/phone'
import { dropLeadApproval, tellScreens } from './store'
import { phoneKey, type LeadRow } from './types'

export async function setLeadNumber(db: SupabaseClient, lead: LeadRow, typed: unknown, deps: { guestOf?: typeof findCustomerGuest } = {}): Promise<{ ok: true } | { ok: false; error: string }> {
  const phone = normalizeE164(typed)
  if (!phone) return { ok: false, error: 'That isn’t a phone number' }
  if (lead.reach_phone && phoneKey(lead.reach_phone) === phoneKey(phone)) return { ok: false, error: 'That is the number the text didn’t reach' }
  const guest = await (deps.guestOf ?? findCustomerGuest)(db, lead.workspace_id, phone)
  const texted = guest && guest.ownerUserId === lead.user_id && guest.state === 'active' && !guest.optedOut ? guest : null
  const { approval_id: asked } = lead
  const { data, error } = await db
    .from('lead')
    .update({ reach_phone: phone, guest_id: texted?.id ?? null, by_phone: true, approval_id: null, reply_failed: null, updated_at: new Date().toISOString() })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    // Not while a send of it is under way.
    .is('sending_at', null)
    .select('id')
  if (error) throw new Error(error.message)
  if (!((data as unknown[] | null) ?? []).length) return { ok: false, error: 'The lead has changed. Look at it again' }
  if (asked) await dropLeadApproval(db, asked)
  await tellScreens(db, lead.contact_id)
  return { ok: true }
}
