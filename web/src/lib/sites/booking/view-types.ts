/** What the Booking tab reads (GET /api/account/my-website/booking) and does. Client-safe. */
export interface BookingThingView {
  id: string
  title: string
  /** "45 minutes at Elm Street, Tuesday to Friday, 10 AM to 4 PM". */
  line: string
  /** In the draft, or online when nothing waits. */
  on: boolean
  asksFirst: boolean
  /** Turned off as a booking link, or worded as no website of ours can be. */
  blocked: 'off' | 'words' | null
}
export interface ComingUp {
  id: string
  title: string
  start: string
  end: string
  name: string
  /** Booked on the website; otherwise another way. */
  onSite: boolean
  asked: boolean
}
export interface BookingView {
  /** People can book on the website right now. */
  live: boolean
  /** The draft has it: the same as `live` unless a change waits. */
  on: boolean
  button: string
  /** `fernhill.nativesites.app/book`. */
  host: string
  url: string
  /** Whose calendar and links these are; only they open the first one. */
  mine: boolean
  calendar: { state: 'ready' | 'signed_out'; provider: 'google' | 'microsoft'; label: string } | null
  things: BookingThingView[]
  /** What the agent would make when there is nothing to book yet. */
  first: { title: string; line: string } | null
  hours: string
  ahead: string
  zone: string
  email: { address: string | null; on: boolean }
  coming: ComingUp[]
}
export type BookingAction =
  | { do: 'on'; links?: string[] }
  | { do: 'off' }
  | { do: 'links'; links: string[] }
  | { do: 'email'; on: boolean }
  | { do: 'ask_first'; on: boolean }
