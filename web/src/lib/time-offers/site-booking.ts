/** The seam to a customer's own website (src/lib/sites/booking/owner.ts), loaded only when a link's booking needs it. Never throws: a booking is never undone by an email. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BookingNews } from '@/lib/sites/booking/owner'
import type { MeetingBooking } from './types'

export async function tellSiteBookingDefault(supabase: SupabaseClient, booking: MeetingBooking, news: BookingNews): Promise<void> {
  try {
    await (await import('@/lib/sites/booking/owner')).tellSiteBooking(supabase, booking, news)
  } catch (err) {
    console.warn(`[time-offers] booking=${booking.id} website owner not emailed:`, err instanceof Error ? err.message.slice(0, 160) : 'unknown')
  }
}
