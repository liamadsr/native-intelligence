/**
 * Arriving from one of the owner's emails about a website booking:
 * `/account/contacts/<contact>?website=<booking>[&do=move]`, or
 * `/account/settings/availability/website[?booking=<booking>&do=move][#emails]`.
 * Both routes redirect to the dashboard. Its boot (main-chat-context.tsx)
 * opens the page's card and takes these off the address; they are kept here
 * for the card, which acts on them once. Client-safe.
 */
import { pageDeepLink } from '@/lib/chat-cards/open-card'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** An arrival nothing took up is no longer what the person came for. */
const KEPT_MS = 10 * 60_000

export interface WebsiteArrival {
  /** The contact's page it is for; null: the "Your website" page. */
  contactId: string | null
  bookingId: string | null
  move: boolean
  /** Its email settings (`#emails`). */
  emails: boolean
}

type Query = Record<string, string | string[] | undefined>
const idOf = (v: string | string[] | undefined | null): string | null => (typeof v === 'string' && ID.test(v) ? v : null)

/** Where a contact's address goes. Ids only: a link is outside input. */
export function contactLink(contactId: string, query: Query): string {
  if (!idOf(contactId)) return '/account'
  return `/account?${new URLSearchParams({ contact: contactId, ...rest(query, 'website') })}`
}

/** Where the "Your website" page's address goes. */
export const websitePageLink = (query: Query): string => {
  const more = new URLSearchParams(rest(query, 'booking')).toString()
  return `${pageDeepLink('availability')}&view=website${more ? `&${more}` : ''}`
}

const rest = (query: Query, from: string): Record<string, string> => {
  const booking = idOf(query[from])
  const workspace = idOf(query.workspace)
  return { ...(booking ? { website: booking, ...(query.do === 'move' ? { do: 'move' } : {}) } : {}), ...(workspace ? { workspace } : {}) }
}

let kept: (WebsiteArrival & { at: number }) | null = null

/** The boot's part: takes them off `params` (the boot rewrites the address) and keeps them for the card. */
export function takeWebsiteFromAddress(params: URLSearchParams, hash = '', now = Date.now()): void {
  const contactId = idOf(params.get('contact'))
  const page = !contactId && params.get('page') === 'availability' && params.get('view') === 'website'
  if (!contactId && !page) return
  const bookingId = idOf(params.get('website'))
  const emails = page && hash === '#emails'
  if (bookingId || emails) kept = { contactId, bookingId, move: !!bookingId && params.get('do') === 'move', emails, at: now }
  if (params.has('website')) {
    params.delete('website')
    params.delete('do')
  }
}

/** The arrival for this contact (null: the "Your website" page), if there is one. It stays until `endArrival`. */
export function arrivalFor(contactId: string | null, now = Date.now()): WebsiteArrival | null {
  return kept && kept.contactId === contactId && now - kept.at < KEPT_MS ? kept : null
}
export function endArrival(): void {
  kept = null
}
