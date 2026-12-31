/**
 * What the app and the websites' host say to each other about booking
 * (POST /api/sites/booking/times, /book and /ask, with the host's key). Never
 * who has booked, nor why a time isn't open. Host-safe: no server imports.
 */
import type { QuestionKind } from '@/lib/booking-links/types'

/** One thing people can book: one of the owner's booking links, as visitors read it. */
export interface BookThing {
  id: string
  title: string
  minutes: number
  /** Where, or null when the link doesn't say. */
  place: string | null
  video: boolean
  description: string | null
  questions: Array<{ id: string; label: string; required: boolean; kind: QuestionKind }>
  /** The owner says yes to each booking first. */
  asksFirst: boolean
}

/** One day of a week, in the shop's own zone (YYYY-MM-DD), and the instants it can be booked at. */
export interface BookDay {
  day: string
  starts: string[]
}
/** Seven days from `days[0]`; `before` and `after` are the first days of the weeks beside it. */
export interface OpenWeek {
  answer: 'ok'
  things: BookThing[]
  what: string
  zone: string
  days: BookDay[]
  before: string | null
  after: string | null
}
/** Everything is taken up to and including `until`. */
export interface NoneFree {
  answer: 'none_free'
  things: BookThing[]
  what: string
  until: string
}
/** No times to show: people say which days suit them. Also when the calendar couldn't be read, which is never "open". */
export interface AskForDays {
  answer: 'ask'
  things: BookThing[]
  what: string | null
}
/** The website has no Book page. */
export interface BookingOff {
  answer: 'off'
}
export type TimesAnswer = OpenWeek | NoneFree | AskForDays | BookingOff

export interface Booked {
  title: string
  start: string
  end: string
  zone: string
  place: string | null
  video: boolean
  name: string
  email: string
  /** It waits for the owner's yes. */
  asked: boolean
  /** The time is held, and isn't on the owner's calendar yet: it is tried again. */
  pending?: boolean
  /** The page to change or cancel it; only in the answer that made the booking. */
  change: string | null
}
export type BookAnswer =
  | { answer: 'ok'; booked: Booked }
  /** Somebody else has it: the week it was in, as it is now. */
  | { answer: 'taken'; day: string; times: OpenWeek }
  /** Something they typed can't be used: which field (`name`, `email`, `phone`, or a question's id). */
  | { answer: 'fix'; field: string; say: string }
  | NoneFree
  | AskForDays
  | BookingOff

export interface TimesPost {
  siteId: string
  what?: string
  /** A day of the week asked for. */
  week?: string
}
export interface BookPost {
  /** Made from the site, the thing, the time and who asks: the same form sent twice is one booking. */
  id: string
  siteId: string
  /** The visitor's address, scrambled by the host with its key: what the limits count. */
  visitor: string | null
  what: string
  start: string
  name: string
  email: string
  phone: string
  answers: Record<string, string>
}
