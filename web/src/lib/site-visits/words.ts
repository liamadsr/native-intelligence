/** How a visit is said, in one line. Client-safe and pure. */
import { dayIn, dayPlus, lasted, longDay, midDay } from './days'
import { cameFrom, fromWords } from './sources'
import { TOUCHES, type Touch } from './types'

/** What the words need of a visit; `name` only where whoever reads it may know. */
export interface Said {
  name: string | null
  town: string | null
  region: string | null
  country: string | null
  source: string
  seconds: number
  pages: number
  lastPath: string | null
  lastTitle: string | null
  topTitle: string | null
  topSeconds: number
  before: number
  beforeSource: string | null
  beforeAt: string | null
  touched: Touch[]
}

const names = new Intl.DisplayNames('en', { type: 'region' })
export const countryName = (code: string): string => (code === 'US' ? 'the US' : code === 'NL' || code === 'PH' || code === 'BS' || code === 'AE' ? `the ${names.of(code)}` : (names.of(code) ?? code))

/** "Maya Torres", "Someone near New York", "Someone in Ohio". */
export const whoWords = (v: Pick<Said, 'name' | 'town' | 'region' | 'country'>): string => v.name ?? (v.town ? `Someone near ${v.town}` : v.region ? `Someone in ${v.region}` : v.country ? `Someone in ${countryName(v.country)}` : 'Someone')
export const firstOf = (name: string): string => name.trim().split(/\s+/)[0]
export const initialsOf = (name: string): string => {
  const p = name.trim().split(/\s+/)
  return `${p[0]?.[0] ?? ''}${p.length > 1 ? p.at(-1)![0] : ''}`.toUpperCase()
}
const times = (n: number) => (n === 2 ? 'second' : n === 3 ? 'third' : n === 4 ? 'fourth' : n === 5 ? 'fifth' : null)
const cameAgain = (v: Said) => (v.before >= 2 && !v.name ? (times(v.before + 1) ? `Came for the ${times(v.before + 1)} time.` : `Came ${v.before + 1} times.`) : null)

/** "on Sunday", "yesterday", "earlier today", "on Dec 3". */
export function dayWords(iso: string, now: number, zone: string): string {
  const day = dayIn(Date.parse(iso), zone)
  const today = dayIn(now, zone)
  if (day === today) return 'earlier today'
  if (day === dayPlus(today, -1)) return 'yesterday'
  return `on ${day > dayPlus(today, -7) ? longDay(day).split(',')[0] : midDay(day)}`
}
/** A list's heading: "Today", "Yesterday", "Sunday, January 3". */
export function dayHead(day: string, now: number, zone: string): string {
  const today = dayIn(now, zone)
  return day === today ? 'Today' : day === dayPlus(today, -1) ? 'Yesterday' : longDay(day)
}
const readWords = (v: Said) => (v.pages > 1 ? `Read ${v.pages} pages in ${lasted(v.seconds)}.` : v.topTitle && v.topTitle !== 'Front page' ? `Read ${v.topTitle} for ${lasted(v.topSeconds)}.` : `Read 1 page in ${lasted(v.seconds)}.`)

/** "From Google. Read 4 pages in 16 min." */
export const visitWords = (v: Said): string => `${cameFrom(v.source)}. ${cameAgain(v) ?? readWords(v)}`
/** Of somebody who got in touch: "From Google, after Instagram on Sunday. Weddings for 14 min." */
export function touchWords(v: Said, now: number, zone: string): string {
  const after = v.beforeSource && v.beforeAt && v.beforeSource !== v.source ? (v.beforeSource === 'direct' ? `, after typing your address ${dayWords(v.beforeAt, now, zone)}` : `, after ${fromWords(v.beforeSource).replace(/^from /, '')} ${dayWords(v.beforeAt, now, zone)}`) : ''
  const last = v.lastTitle ?? 'One page'
  const did = v.touched.length === 1 && v.touched[0] === 'called' ? `${last}, then your phone number.` : `${v.topTitle ?? last} for ${lasted(v.topSeconds)}.`
  return `${cameFrom(v.source)}${after}. ${after ? did : (cameAgain(v) ?? did)}`
}
/** The one way that is shown where there is room for one. */
export const mainTouch = (touched: readonly Touch[]): Touch | null => TOUCHES.find((t) => touched.includes(t)) ?? null
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
/** "4 forms, 3 chats, 1 booking, 4 calls". */
export const howWords = (how: Partial<Record<Touch, number>>): string =>
  [how.form && count(how.form, 'form'), how.chat && count(how.chat, 'chat'), how.booked && count(how.booked, 'booking'), how.called && count(how.called, 'tap on your number', 'taps on your number')].filter(Boolean).join(', ')

/** For their privacy page. Nothing in it is more than what is done. */
export const PRIVACY_SENTENCE =
  'We count visits to this website: the pages opened and for how long, the website that sent you, the town your internet connection is in, whether you use a phone or a computer, and whether you got in touch. It uses no cookies and doesn’t follow you to other websites. Write to us and we’ll delete yours.'
/** What their agent is asked to do with it, on a website whose code is on GitHub. */
export const privacyRequest = (url: string | null): string =>
  `On my website’s privacy page${url ? ` (${new URL(url).pathname})` : ', or a new simple one linked from the footer if there is none'}, add this paragraph word for word and change nothing else: "${PRIVACY_SENTENCE}"`
