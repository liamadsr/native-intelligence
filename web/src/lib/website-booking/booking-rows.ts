/** The website's bookings among Settings › Availability › Bookings. Server only. */
import type { SupabaseClient } from '@supabase/supabase-js'

export interface WebsiteOfBooking {
  /** null: the setup's practice booking, which is on no list. */
  host: string | null
  linkId: string
}

/** Which website each of these bookings was made on. */
export async function websitesOf(db: SupabaseClient, bookingIds: readonly string[]): Promise<Map<string, WebsiteOfBooking>> {
  if (!bookingIds.length) return new Map()
  const { data, error } = await db.from('website_booking').select('booking_id, connection_id, practice').in('booking_id', bookingIds)
  if (error) throw new Error(`website_booking read failed: ${error.message}`)
  const rows = (data ?? []) as Array<{ booking_id: string; connection_id: string; practice: boolean }>
  if (!rows.length) return new Map()
  const found = await db.from('website_connection').select('id, host, link_id').in('id', [...new Set(rows.map((r) => r.connection_id))])
  if (found.error) throw new Error(`website_connection read failed: ${found.error.message}`)
  const sites = new Map(((found.data ?? []) as Array<{ id: string; host: string; link_id: string }>).map((c) => [c.id, c]))
  return new Map(
    rows.flatMap((r) => {
      const site = sites.get(r.connection_id)
      return site ? [[r.booking_id, { host: r.practice ? null : site.host.replace(/^www\./, ''), linkId: site.link_id }] as const] : []
    }),
  )
}
