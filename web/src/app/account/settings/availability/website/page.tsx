import { redirect } from 'next/navigation'
import { websitePageLink } from '@/components/website-booking/arrival'

/**
 * "Your website": a place inside the Availability page's card, which the
 * dashboard opens. The owner's emails link here, some with a booking to move
 * (`?booking=<id>&do=move`) or to its email settings (`#emails`).
 */
export default async function WebsiteSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(websitePageLink(await searchParams))
}
