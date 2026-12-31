/**
 * The mail a business's own website sends it: a form somebody filled in, or a
 * booking made, moved or cancelled. Any website's, by its shape: a subject
 * that says what it is, and labelled lines (Name, Phone, Email, Message).
 *
 * No model reads it, so it still becomes a lead while the workspace is away,
 * and the customer is the person the mail names, never its sender. A mail a
 * person wrote themselves (its sender is the address it names) is not one.
 *
 * The words are strangers': callers keep a line of them, as data. Pure.
 */
import { normalizeEmail, normalizePhone } from '@/lib/crm/import/record'
import { mailboxAddresses } from '@/lib/email/reply-policy'
import type { EmailMessageForAI } from '@/lib/email/email-read-service'
import { zonedTimeToUtc } from '@/lib/flows/schedule'
import { phoneKey } from './types'

export type SiteMailKind = 'form' | 'booked' | 'moved' | 'cancelled'

export interface SiteMail {
  kind: SiteMailKind
  name: string | null
  email: string | null
  phone: string | null
  /** What they wrote, or what was booked, in a line. */
  request: string | null
  /** When they are expected (bookings). */
  at: string | null
  total: string | null
}

const BOOKING_NOUN = '(?:booking|appointment|reservation|pick-?up|consultation|visit|session)'
const CANCELLED = new RegExp(`\\b${BOOKING_NOUN}\\b[^\\n]{0,40}\\bcancell?ed\\b|\\bcancell?(?:ed|ation)\\b[^\\n]{0,40}\\b${BOOKING_NOUN}\\b`, 'i')
const MOVED = new RegExp(`\\b${BOOKING_NOUN}\\b[^\\n]{0,40}\\b(?:moved|rescheduled|changed)\\b|\\b(?:rescheduled|moved|changed)\\b[^\\n]{0,20}\\b${BOOKING_NOUN}\\b`, 'i')
const BOOKED = new RegExp(`\\b(?:new|online|website|web|confirmed)\\b[^\\n]{0,24}\\b${BOOKING_NOUN}\\b|\\b${BOOKING_NOUN}\\b[^\\n]{0,24}\\b(?:confirmed|booked|received|scheduled)\\b|\\bcall to confirm\\b`, 'i')
const OWN_BOOKING = new RegExp(`\\byour\\b[^\\n]{0,30}\\b${BOOKING_NOUN}\\b`, 'i')
const ASKED = /\b(?:request(?:ed|s)?|enquiry|inquiry|quote|estimate|pending)\b/i
const FORM =
  /\b(?:contact|quote|estimate|enquiry|inquiry|website|web|lead|request)[ -]form\b|\bform (?:submission|message|response|entry|enquiry|inquiry)\b|\bnew (?:submission|enquiry|inquiry|lead|message from your (?:web)?site)\b|\b(?:new|website|online)\b[^\n]{0,24}\b(?:quote|estimate|call-?back|contact) request\b|\b(?:quote|estimate|call-?back) request\b[^\n]{0,4}(?:[-:–—]|from\b)/i

/** What a subject says the mail is, or null when it says neither. Pure. */
export function siteMailKind(subject: string | null | undefined): SiteMailKind | null {
  const s = (subject ?? '').replace(/\s+/g, ' ').trim()
  // An answer or a forward is a person's, whatever it answers.
  if (!s || /^(?:re|fwd?|aw|sv)\s*:/i.test(s)) return null
  // "Your appointment is confirmed" is the person's own, from their dentist: they are the customer there.
  if (OWN_BOOKING.test(s)) return null
  if (CANCELLED.test(s)) return 'cancelled'
  if (MOVED.test(s)) return 'moved'
  // Asked for, not made: someone waits for an answer.
  if (BOOKED.test(s)) return ASKED.test(s) && !/\bconfirmed\b/i.test(s) ? 'form' : 'booked'
  return FORM.test(s) ? 'form' : null
}

const LABELS: ReadonlyArray<[key: string, words: string]> = [
  ['name', '(?:full |your |customer |client )?name'],
  ['first', 'first name'],
  ['last', '(?:last|family) name|surname'],
  ['email', "(?:your |customer |client )?e-?mail(?: address)?"],
  ['phone', '(?:your |customer |client )?(?:phone|telephone|mobile|cell)(?: number)?'],
  ['message', 'message|comments?|notes?|details|description|enquiry|inquiry|how can we help(?: you)?\\??|what do you need\\??|additional info(?:rmation)?'],
  ['when', '(?:date(?: and time| & time)?|when|appointment(?: time)?|start(?:s| time)?|scheduled for|(?:pick-?up|booking) (?:date|time))'],
  ['time', 'time'],
  ['service', 'service|item|package|appointment type|event type'],
  ['total', 'total(?: before [a-z]+)?|amount|price'],
  ['stop', 'address|street|city|zip(?: code)?|came from|source|reference|submitted(?: at| on)?|page(?: url)?|url|ip(?: address)?|user agent|photos?|company|estimate id|subject|cleaning|sales tax(?: \\([^)]*\\))?|repairs|pick-?up and delivery'],
]
/** With a colon a label may stand anywhere; without one (a table's cells, read as text) it has to start with a capital. */
const LABEL = new RegExp(
  LABELS.map(([key, words]) => `(?<${key}>(?<![\\p{L}\\d'’-])(?:${words})(?![\\p{L}\\d'’-]))`).join('|'),
  'giu',
)

const one = (v: string | undefined, max: number): string | null => {
  const s = (v ?? '').replace(/https?:\/\/\S+|\bwww\.\S+/gi, '').replace(/\s+/g, ' ').replace(/^[\s:*|–—-]+|[\s*|]+$/g, '').trim()
  return s && !/^(?:none|n\/a|not provided|unknown|-+)\.?$/i.test(s) ? s.slice(0, max).trim() : null
}

/** The labelled values in a mail's text, the first of each. Pure. */
export function labelledValues(text: string): Record<string, string> {
  const all: Array<{ key: string; from: number; to: number; colon: boolean }> = []
  for (const m of text.matchAll(LABEL)) {
    const key = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0]
    if (!key) continue
    const end = m.index + m[0].length
    const colon = /^\s*\*{0,2}\s*:/.exec(text.slice(end, end + 6))
    const capital = /^\p{Lu}/u.test(m[0])
    const starts = m.index === 0 || /[\n>|]\s*\*{0,2}$/.test(text.slice(Math.max(0, m.index - 6), m.index))
    // Without a colon a message's own words ("My name is", "the total") are never labels.
    if (!colon && !(capital && (starts || /\s$/.test(text.slice(0, m.index))))) continue
    all.push({ key, from: m.index, to: end + (colon?.[0].length ?? 0), colon: !!colon })
  }
  // A mail that writes "Name:" writes them all so: a capital in the message is then only a capital.
  const withColon = all.filter((f) => f.colon)
  const found = withColon.length >= 2 ? withColon : all
  const out: Record<string, string> = {}
  found.forEach((f, i) => {
    // What they wrote runs to the end, or to the next label with a line of its own or a colon.
    const value = text.slice(f.to, found[i + 1]?.from ?? text.length).trim()
    if (value && out[f.key] === undefined) out[f.key] = value
  })
  return out
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * The first date with a time in a text, on a clock in `timeZone`. A date with
 * no year is the next one after `sentAt`. Null when it names no time. Pure.
 */
export function bookedTimeIn(text: string, timeZone: string, sentAt: number): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})[T ]+(?:at )?(\d{1,2}):(\d{2})\b/.exec(text)
  const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?/i.exec(text)
  const slashed = named ? null : /\b(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}|\d{2}))?\b/.exec(text)
  let year: number | null = null
  let month: number
  let day: number
  let hour: number
  let minute: number
  if (iso) [year, month, day, hour, minute] = iso.slice(1, 6).map(Number)
  else {
    const m = named ?? slashed
    if (!m) return null
    month = named ? MONTHS.indexOf(named[1].toLowerCase()) + 1 : Number(m[1])
    day = Number(m[2])
    year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 60)
    // "10 to 11 AM": the first hour takes the second's half of the day.
    const t = /\b(\d{1,2})(?::(\d{2}))?\s*(?:(am|pm|a\.m\.|p\.m\.)|(?:-|–|to)\s*(\d{1,2})(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.))/i.exec(after)
    const plain = t ? null : /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(after)
    if (!t && !plain) return null
    hour = Number((t ?? plain)![1])
    minute = Number((t ?? plain)![2] ?? 0)
    if (t) {
      if (hour < 1 || hour > 12) return null
      const half = (t[3] ?? t[5]).toLowerCase()[0]
      const crossesNoon = !t[3] && half === 'p' && hour > Number(t[4]) && hour !== 12
      if (half === 'p' && !crossesNoon) hour = (hour % 12) + 12
      else if (half === 'a') hour %= 12
    }
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null
  if (new Date(Date.UTC(year ?? 2024, month - 1, day)).getUTCDate() !== day) return null
  const at = (y: number) => zonedTimeToUtc(y, month, day, hour, minute, timeZone).getTime()
  const from = year ?? new Date(sentAt).getUTCFullYear()
  let t = at(from)
  if (year === null && t < sentAt - 7 * 86_400_000) t = at(from + 1)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** The first sentence or so of what they wrote. */
const line = (v: string | null): string | null => {
  if (!v) return null
  const short = v.length > 160 ? `${v.slice(0, 157).replace(/\s+\S*$/, '')}…` : v
  return short.replace(/[<>]/g, '')
}

/**
 * A website's mail, read; null when it is not one: its subject says neither,
 * it names nobody who can be reached, or a person wrote it themselves.
 */
export function readSiteMail(
  message: Pick<EmailMessageForAI, 'from' | 'subject' | 'bodyText'> & { replyTo?: string },
  opts: { timeZone: string; sentAt: number; own?: ReadonlySet<string>; /** The mailbox's person: a booking in their name is their own. */ ownName?: string | null },
): SiteMail | null {
  const kind = siteMailKind(message.subject)
  if (!kind) return null
  const body = (message.bodyText ?? '').slice(0, 8_000)
  const v = labelledValues(body)
  const from = mailboxAddresses(message.from)[0] ?? ''
  const own = (e: string | null) => !!e && !!opts.own?.has(e)
  const typed = normalizeEmail(/[^\s<>,;:"()[\]]+@[^\s<>,;:"()[\]]+\.[a-z]{2,}/i.exec(v.email ?? '')?.[0] ?? '')
  const replyTo = mailboxAddresses(message.replyTo ?? '')[0] ?? null
  const email = typed && !own(typed) ? typed : replyTo && replyTo !== from && !own(replyTo) ? replyTo : null
  const number = /\+?\(?\d[\d\s().-]{8,18}\d/.exec(v.phone ?? '')?.[0]
  const phone = number && phoneKey(number) ? normalizePhone(number) : null
  if (!email && !phone) return null
  // Their own mail, with their details under it: that is a person writing.
  if (email && email === from) return null
  // A form's name with no labels is only a subject: the mail has to look filled in.
  if (!v.name && !v.first && !v.email && !v.phone) return null

  const name = one(v.name, 80) ?? one([one(v.first, 40), one(v.last, 40)].filter(Boolean).join(' '), 80)
  const said = line(one(v.message, 600))
  const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim()
  const fromOwn = own(from)
  // In their name or to their address, from somebody else's site: something they signed up for or booked themselves.
  if (!fromOwn && (own(typed) || (name && opts.ownName && same(name, opts.ownName)))) return null
  if (kind === 'form') {
    // A newsletter's footer has a phone too: a form says who, or what they wrote.
    const digits = phone ? phoneKey(phone) : null
    if (!name && !said && !fromOwn && !(digits && (message.subject ?? '').replace(/\D/g, '').includes(digits))) return null
  } else if (!name && !email) return null // The number on a restaurant's mail is the restaurant's.
  const total = /[$€£]\s?\d[\d,]*(?:\.\d{2})?/.exec(v.total ?? '')?.[0]?.replace(/\.00$/, '') ?? null
  // Only a time the subject or a date's own label gives: a "Submitted" stamp is not when they come. One already past is no booking to expect.
  const stated = kind === 'form' ? null : bookedTimeIn(message.subject ?? '', opts.timeZone, opts.sentAt) ?? (v.when ? bookedTimeIn(`${v.when} ${v.time ?? ''}`, opts.timeZone, opts.sentAt) : null)
  const at = stated && (kind === 'cancelled' || Date.parse(stated) > opts.sentAt) ? stated : null
  return {
    kind,
    name: name && /\p{L}/u.test(name) && !/@/.test(name) ? name.replace(/[<>]/g, '') : null,
    email,
    phone,
    request: kind === 'form' ? (said ?? line(one(v.service, 160))) : (line(one(v.service, 160)) ?? said),
    at,
    total,
  }
}
