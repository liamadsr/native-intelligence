import { redirect } from 'next/navigation'
import { contactLink } from '@/components/website-booking/arrival'

/**
 * A contact's address, as the owner's emails about website bookings give it:
 * `/account/contacts/<id>?website=<booking>[&do=move]`. A contact is a card on
 * the dashboard, which opens it, on that booking.
 */
export default async function ContactPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(contactLink((await params).id, await searchParams))
}
