/**
 * A booking the owner moved, called off or answered: its website hears of it
 * now, not at the next five-minute pass. The change itself is already written
 * (a trigger on meeting_booking, migration 761); this only lets it go early.
 * Best effort: whatever fails here, the pass sends it. Imports nothing of the
 * booking code, which imports this. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { inngest } from '@/lib/inngest/client'

export const WEBSITE_SYNC_EVENT = 'website-booking/sync'

/** Ask for one pass over a connection. Never throws. */
export async function askForSync(connectionId: string): Promise<void> {
  try {
    await inngest.send({ name: WEBSITE_SYNC_EVENT, data: { connectionId } })
  } catch (err) {
    console.warn(`[website-booking] a pass could not be asked for: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export interface OwnerDid {
  what: 'moved' | 'cancelled'
  at: string
  from?: string
  to?: string
  /** The owner tells the customer: the website hears it, and sends no email. */
  quiet?: boolean
}

/** Let this booking's waiting change go now, and keep what the owner did. Never throws. */
export async function websiteHears(supabase: SupabaseClient, bookingId: string, did?: OwnerDid): Promise<void> {
  try {
    const { data } = await supabase.from('website_booking').select('id, connection_id').eq('booking_id', bookingId).maybeSingle<{ id: string; connection_id: string }>()
    if (!data) return
    if (did) {
      const detail = { ...(did.from ? { from: did.from } : {}), ...(did.to ? { to: did.to } : {}) }
      const { error } = await supabase.from('website_booking_event').upsert({ website_booking_id: data.id, connection_id: data.connection_id, what: did.what, who: 'owner', at: did.at, detail }, { onConflict: 'website_booking_id,what,at', ignoreDuplicates: true })
      if (error) console.warn(`[website-booking] what the owner did was not kept: ${error.message}`)
    }
    await supabase.from('website_change').update({ not_before: new Date().toISOString(), ...(did?.quiet ? { tell: false } : {}) }).eq('website_booking_id', data.id).is('delivered_at', null).is('gave_up_at', null)
    await askForSync(data.connection_id)
  } catch (err) {
    console.warn(`[website-booking] a change was not sent early: ${err instanceof Error ? err.message : String(err)}`)
  }
}
