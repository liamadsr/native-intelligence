/** What the "Your website" screens say about times, orders and lines. Pure and client-safe. */
import { clockWords, firstName, money, whenWords, windowWords, type BookingDetail, type ContactWebsiteBooking, type WebsiteConnectionView, type WebsiteLine } from '@/lib/website-booking/types'

/** The zone of whoever is looking, for times that have none of their own. */
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** "pickup" of "Rug pickup". */
export const thingOf = (kind: string): string => (kind.trim().split(/\s+/).at(-1) || 'booking').toLowerCase()

const dayKey = (at: number | string, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' }).format(new Date(at))
const DAY_MS = 86_400_000

/** "just now", "2 minutes ago", "at 8:52 AM", "yesterday at 8:52 AM", "December 29 at 8:52 AM". */
export function sinceWords(iso: string, now: number, zone = localZone()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  return atWords(iso, now, zone, 'at ')
}

/** "8:52 AM", "yesterday at 8:52 AM", "December 29 at 8:52 AM". */
export function atWords(iso: string, now: number, zone = localZone(), today = ''): string {
  const day = dayKey(iso, zone)
  if (day === dayKey(now, zone)) return `${today}${clockWords(iso, zone)}`
  if (day === dayKey(now - DAY_MS, zone)) return `yesterday at ${clockWords(iso, zone)}`
  return `${dateWords(iso, zone)} at ${clockWords(iso, zone)}`
}

/** "December 12". */
export const dateWords = (iso: string, zone = localZone()) => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'long', day: 'numeric' }).format(new Date(iso))

/** At the end of a line: "8:41 AM", "Yesterday", "Dec 29". */
export function lineTime(iso: string, now: number, zone = localZone()): string {
  const day = dayKey(iso, zone)
  if (day === dayKey(now, zone)) return clockWords(iso, zone)
  if (day === dayKey(now - DAY_MS, zone)) return 'Yesterday'
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(new Date(iso))
}

/** "until 8:41 AM tomorrow". */
export function heldWords(iso: string, now: number, zone: string): string {
  const day = dayKey(iso, zone)
  if (day === dayKey(now, zone)) return `until ${clockWords(iso, zone)}`
  if (day === dayKey(now + DAY_MS, zone)) return `until ${clockWords(iso, zone)} tomorrow`
  return `until ${whenWords(iso, zone)}`
}

/** "Saturday, January 2, 2 to 3 PM". */
export const spanWords = (start: string, end: string, zone: string) => windowWords(start, end, zone).replace('between ', '').replace(' and ', ' to ')

const and = (list: string[]) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

/** "A 7×8 rug and a 4×6 rug, $480 plus tax". Null: the website sent nothing of it. */
export function orderWords(d: BookingDetail): string | null {
  if (!d.lines.length) return null
  const things = and(
    d.lines.map((l) => {
      const what = l.what.split(',')[0].trim()
      return l.quantity > 1 ? `${l.quantity} × ${what}` : `${/^(8|11|18|[aeiou])/i.test(what) ? 'an' : 'a'} ${what}`
    }),
  )
  const before = d.subtotal_cents ?? d.total_cents
  const price = before === null ? 'no price yet' : `${money(before).replace(/\.00$/, '')}${d.subtotal_cents !== null && d.tax_cents ? ' plus tax' : ''}`
  return `${things.charAt(0).toUpperCase()}${things.slice(1)}, ${price}`
}

/** Only the website's own word makes "emailed" true. */
const EMAILED = 'Your website emailed '
export const isEmailed = (line: Pick<WebsiteLine, 'words'>) => line.words.startsWith(EMAILED)
/** When the website emailed them that it's off; null: it hasn't said so. */
export const emailedOffAt = (events: readonly WebsiteLine[]): string | null => events.find((e) => isEmailed(e) && e.words.endsWith('cancelled'))?.at ?? null

/** The last move: who made it, and the time it left. Null: never moved. */
export function lastMove(events: readonly WebsiteLine[]): { by: 'owner' | 'customer'; from: string | null } | null {
  const line = events.find((e) => / moved it from /.test(e.words))
  if (!line) return null
  return { by: line.words.startsWith('You ') ? 'owner' : 'customer', from: /moved it from (.+) to /.exec(line.words)?.[1] ?? null }
}

const NEWS = { moved: 'new time', booked: 'booking', cancelled: 'cancelled time' } as const
/** "Helen Osei’s new time, Sunday at 1 PM". */
export const unheardWords = (u: WebsiteConnectionView['unheard'][number]) => `${u.name}’s ${NEWS[u.what]}, ${u.when}`

/** What stands on the page, and what is folded: what is coming or waits first; with none of those, the newest. */
export function splitBookings(bookings: readonly ContactWebsiteBooking[], now: number, asked: string | null): { shown: ContactWebsiteBooking[]; earlier: ContactWebsiteBooking[] } {
  const matters = (b: ContactWebsiteBooking) => b.id === asked || b.state === 'clash' || b.state === 'waiting' || !!b.unheard || (b.state === 'booked' && Date.parse(b.end) > now)
  const some = bookings.some(matters)
  const shown = bookings.filter((b, i) => (some ? matters(b) : i === 0))
  return { shown, earlier: bookings.filter((b) => !shown.includes(b)) }
}

/** The website has used the key it has now. */
export function heardWithKey(c: Pick<WebsiteConnectionView, 'last_read_at' | 'last_ok_at' | 'key_made_at'>): boolean {
  const made = Date.parse(c.key_made_at)
  return [c.last_read_at, c.last_ok_at].some((at) => !!at && Date.parse(at) > made)
}

/** For whoever runs the site. Names of settings only: neither the key nor the secret. */
export const troubleNote = (c: Pick<WebsiteConnectionView, 'host' | 'failing_since' | 'key_last4'>, now: number) =>
  [
    `${c.host} hasn’t answered its booking calendar${c.failing_since ? ` since ${atWords(c.failing_since, now)}` : ''}.`,
    `Please check that the site is up, and that its server still has NI_CALENDAR_URL, NI_CALENDAR_KEY (it ends in ${c.key_last4}) and NI_CALENDAR_SECRET.`,
    'It connects again by itself once it answers.',
  ].join('\n')

export const SWITCH_STEP = 'Set NI_CALENDAR_MODE to on, and release the website again.'

export { firstName }
