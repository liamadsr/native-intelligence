/**
 * The line on Leads for two people at one time. Once the owner or the customer
 * has settled it, the offer written there is no longer theirs to send. Best
 * effort: a booking never fails for its lead. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { leadOfContact, markLeadAnswered } from '@/lib/leads/store'
import type { SiteBooking } from './store'

/** Off "Your turn", unless they have written since or the owner has made the reply their own. */
export async function clashOffLeads(db: SupabaseClient, row: Pick<SiteBooking, 'contact_id' | 'clash'>, at: string): Promise<void> {
  if (!row.clash || !row.contact_id) return
  try {
    const lead = await leadOfContact(db, row.contact_id)
    if (lead?.turn === 'yours' && lead.reply_text === row.clash.text) await markLeadAnswered(db, lead, at, null)
  } catch (err) {
    console.warn(`[website-booking] a settled clash was not taken off Leads: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** When the offer went out: from the booking itself, or from Leads. */
export async function offerSentAt(db: SupabaseClient, row: Pick<SiteBooking, 'contact_id' | 'clash'>): Promise<string | null> {
  const clash = row.clash as { sent_at?: string; at?: string } | null
  if (!clash) return null
  if (clash.sent_at) return clash.sent_at
  const lead = row.contact_id ? await leadOfContact(db, row.contact_id) : null
  return lead?.turn === 'theirs' && lead.answered_at && Date.parse(lead.answered_at) > Date.parse(clash.at ?? '') ? lead.answered_at : null
}
