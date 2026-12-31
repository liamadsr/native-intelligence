/** The Booking row before there is a website: what it would offer, or that it needs a calendar first. Server only. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BusinessProfile } from '@/lib/customers/types'
import { SITE_LIMITS } from '../types'
import type { BookingStart } from '../view-types'
import { ownerCalendar, possibleLinks, suggestLink, thingOf } from './offer'

export async function bookingStart(db: SupabaseClient, who: { workspaceId: string; ownerUserId: string }, profile: BusinessProfile | null): Promise<BookingStart> {
  const [calendar, links] = await Promise.all([ownerCalendar(db, who), possibleLinks(db, who)])
  const titles = links.filter((l) => l.active && thingOf(l)).slice(0, SITE_LIMITS.bookable).map((l) => l.title)
  return { calendar: !!calendar, things: titles.length ? titles : [suggestLink(profile, null).title] }
}
