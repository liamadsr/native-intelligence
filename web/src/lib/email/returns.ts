/**
 * Emails that come back (migration 752): snoozed, or sent and not answered.
 * Pure, for the server and the page alike; the rows are return-store.ts's.
 *
 * An email comes back once: on its day, or sooner if they write. A follow-up
 * ends when they answer, and starts only with an email the person sent.
 */
export type ReturnKind = 'snooze' | 'follow_up'

/** A mail_return row. */
export interface ReturnRow {
  account_id: string
  provider_thread_id: string
  kind: ReturnKind
  until: string
  set_at: string
  message_id: string | null
  /** A snooze ends as soon as they write. */
  sooner?: boolean | null
  drafted_at?: string | null
}

export interface ReturnThread {
  from_email: string | null
  provider_message_id?: string | null
  last_message_at: string | null
}

/** `waiting` until its day, `back` once it is due, `over` once it means nothing any more. */
export type ReturnState = 'waiting' | 'back' | 'over'

export function returnState(row: Pick<ReturnRow, 'kind' | 'until' | 'set_at' | 'message_id' | 'sooner'>, t: ReturnThread, own: ReadonlySet<string>, nowMs = Date.now()): ReturnState {
  const newest = Date.parse(t.last_message_at ?? '') || 0
  const until = Date.parse(row.until)
  const newer = t.provider_message_id !== row.message_id && newest > Date.parse(row.set_at)
  const mine = own.has(t.from_email?.trim().toLowerCase() ?? '')
  if (newer && !mine && row.kind === 'follow_up') return 'over'
  if (newer && !mine && row.sooner !== false) return 'back'
  // The last word is theirs: nothing of the person's is waiting for an answer (a send later that was called off).
  if (row.kind === 'follow_up' && !mine && nowMs >= until) return 'over'
  // The person wrote after it came back: they've dealt with it.
  if (newer && mine && newest > until) return 'over'
  return nowMs >= until ? 'back' : 'waiting'
}

// ── Times ──────────────────────────────────────────────────

/** The hour an email comes back at when only a day is named. */
export const RETURN_HOUR = 8
const AFTERNOON = 13
/** The furthest off an email can be put. */
export const RETURN_MAX_DAYS = 400

const at = (day: Date, days: number, hour = RETURN_HOUR, minute = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, hour, minute)
const daysBetween = (a: Date, b: Date) => Math.round((at(b, 0, 0).getTime() - at(a, 0, 0).getTime()) / 86_400_000)

export interface ReturnChoice {
  id: string
  label: string
  at: Date
}

/** The times offered for a snooze, soonest first, in the person's own time zone. */
export function snoozeChoices(now = new Date()): ReturnChoice[] {
  const toMonday = (8 - now.getDay()) % 7 || 7
  const out: ReturnChoice[] = []
  if (now.getHours() < AFTERNOON - 1) out.push({ id: 'afternoon', label: 'This afternoon', at: at(now, 0, AFTERNOON) })
  else if (now.getHours() < 17) out.push({ id: 'evening', label: 'This evening', at: at(now, 0, 18) })
  out.push({ id: 'tomorrow', label: 'Tomorrow', at: at(now, 1) })
  // On a Sunday, tomorrow is that Monday.
  out.push({ id: 'week', label: 'Next week', at: at(now, toMonday === 1 ? 8 : toMonday) })
  return out
}

/** The times offered for an email to come back if nobody answers. */
export function followUpChoices(now = new Date(), days = 3): ReturnChoice[] {
  const inDays = (n: number): ReturnChoice => ({ id: `d${n}`, label: n === 7 ? 'If no answer in a week' : `If no answer in ${n === 1 ? 'a day' : `${n} days`}`, at: at(now, n) })
  return [...new Set([days, 7])].sort((a, b) => a - b).map(inDays)
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A time typed in plain words: "fri 3pm", "tomorrow", "jan 14", "1/14", "in 3 days". Null: not one, or past. */
export function parseWhen(typed: string, now = new Date()): Date | null {
  let words = ` ${typed.toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim()} `
  let hour: number | null = null
  let minute = 0
  const clock = words.match(/ (?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm) /) ?? words.match(/ (?:at )?(\d{1,2}):(\d{2})() /)
  if (clock) {
    hour = Number(clock[1])
    minute = Number(clock[2] ?? 0)
    if (minute > 59 || (clock[3] ? hour < 1 || hour > 12 : hour > 23)) return null
    if (clock[3]) hour = (hour % 12) + (clock[3] === 'pm' ? 12 : 0)
    words = words.replace(clock[0], ' ')
  }
  for (const [word, h] of [['morning', 8], ['noon', 12], ['afternoon', 13], ['evening', 18], ['tonight', 18]] as const) {
    if (!words.includes(` ${word} `)) continue
    hour ??= h
    words = words.replace(` ${word} `, ' ')
  }
  const left = words.replace(/ (this|on|the) /g, ' ').trim()
  const done = (day: Date | null) => {
    if (!day) return null
    const when = at(day, 0, hour ?? RETURN_HOUR, minute)
    return when.getTime() > now.getTime() && daysBetween(now, when) <= RETURN_MAX_DAYS ? when : null
  }
  if (!left || left === 'today') {
    if (hour === null) return null
    // "3pm" said at four is tomorrow's.
    const today = at(now, 0, hour, minute)
    return today > now ? today : left ? null : at(now, 1, hour, minute)
  }
  if (/^tom(orrow)?$/.test(left)) return done(at(now, 1))
  if (left === 'next week') return done(at(now, (8 - now.getDay()) % 7 || 7))
  if (left === 'next month') return done(new Date(now.getFullYear(), now.getMonth() + 1, 1))
  const span = left.match(/^(?:in )?(\d{1,3}|an?) (minute|min|hour|hr|day|week|month)s?$/)
  if (span) {
    const n = /^an?$/.test(span[1]) ? 1 : Number(span[1])
    if (!n) return null
    if (/^m(in|inute)/.test(span[2])) return new Date(now.getTime() + n * 60_000)
    if (/^h/.test(span[2])) return new Date(now.getTime() + n * 3_600_000)
    if (span[2] === 'month') return done(new Date(now.getFullYear(), now.getMonth() + n, now.getDate()))
    return done(at(now, n * (span[2] === 'week' ? 7 : 1)))
  }
  const weekday = left.match(/^(next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/)
  if (weekday) {
    const ahead = (DAYS.indexOf(weekday[2]) - now.getDay() + 7) % 7
    const day = done(at(now, ahead))
    return day ?? done(at(now, ahead + 7))
  }
  const named = left.match(/^([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?$/) ?? null
  const month = named ? MONTHS.indexOf(named[1]) : -1
  const slashed = left.match(/^(\d{1,2})\/(\d{1,2})$/)
  const [m, d] = named && month >= 0 ? [month, Number(named[2])] : slashed ? [Number(slashed[1]) - 1, Number(slashed[2])] : [-1, 0]
  if (m < 0 || m > 11 || d < 1) return null
  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    const day = new Date(year, m, d)
    if (day.getMonth() !== m) continue
    const when = done(day)
    if (when) return when
  }
  return null
}

const clockOf = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** A choice's time beside it: "1:00 PM", "Wed, 8:00 AM", "Mon, Jan 4". */
export function choiceTime(when: Date, now = new Date()): string {
  const days = daysBetween(now, when)
  if (days === 0) return clockOf(when)
  const weekday = when.toLocaleDateString('en-US', { weekday: 'short' })
  if (days === 1 || when.getHours() !== RETURN_HOUR || when.getMinutes() !== 0) return `${days < 7 ? weekday : when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${clockOf(when)}`
  return `${weekday}, ${when.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

/** The day it comes back, in a word: "3:00 PM" today, "tomorrow", "Friday", "January 14". */
export function returnDay(until: string | Date, now = new Date()): string {
  const when = new Date(until)
  const days = daysBetween(now, when)
  if (days <= 0) return clockOf(when)
  if (days === 1) return 'tomorrow'
  if (days < 7) return when.toLocaleDateString('en-US', { weekday: 'long' })
  return when.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
}

/** The day something was sent, looking back: "this morning" is never said, "Thursday" is. */
export function sinceDay(iso: string | null | undefined, now = new Date()): string {
  const when = iso ? new Date(iso) : null
  if (!when || Number.isNaN(when.getTime())) return ''
  const days = daysBetween(when, now)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return when.toLocaleDateString('en-US', { weekday: 'long' })
  return when.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
}

/** The day an email's own line says it is due ("Wants $1,850 by January 15"), when it names one. */
export function dueDay(line: string | null | undefined, now = new Date()): Date | null {
  const m = line?.match(/\b(?:by|before|due|until) ((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}\/\d{1,2})\b/i)
  return m ? parseWhen(m[1], now) : null
}

/** The email asks something, so its answer is worth waiting for. Quoted lines don't count. */
export const asksSomething = (text: string) => /\?(\s|$|["”')])/m.test(text.split(/\n(?:>|On .{4,200}wrote:)/)[0])

export interface ReturnRequest {
  kind: ReturnKind
  until: string
  sooner?: boolean
}

/** A row as a page holds it for Undo: all of it, so what comes back is what was there. */
export type ReturnWas = ReturnRequest & { set_at: string; message_id: string | null; drafted_at: string | null }
export const returnWas = (r: ReturnRow): ReturnWas => ({ kind: r.kind, until: r.until, sooner: r.sooner !== false, set_at: r.set_at, message_id: r.message_id, drafted_at: r.drafted_at ?? null })

/** What an Undo hands back, checked. */
export function parseWas(body: unknown, nowMs = Date.now()): ReturnWas | null {
  const request = parseReturn(body, { nowMs, past: true })
  const b = body as { set_at?: unknown; message_id?: unknown; drafted_at?: unknown } | null
  const time = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) && Date.parse(v) <= nowMs + 60_000 ? new Date(v).toISOString() : null)
  const setAt = time(b?.set_at)
  if (!request || !setAt || !(b?.message_id === null || (typeof b?.message_id === 'string' && b.message_id.length <= 512))) return null
  return { ...request, set_at: setAt, message_id: b.message_id, drafted_at: time(b.drafted_at) }
}

/** A time to come back that a page asked for, checked. Null when it isn't one. `past`: an undo puts back one already due. */
export function parseReturn(body: unknown, { nowMs = Date.now(), past = false } = {}): ReturnRequest | null {
  const b = body as { kind?: unknown; until?: unknown; sooner?: unknown } | null
  if (b?.kind !== 'snooze' && b?.kind !== 'follow_up') return null
  const ms = typeof b.until === 'string' ? Date.parse(b.until) : NaN
  if (!Number.isFinite(ms) || ms > nowMs + RETURN_MAX_DAYS * 86_400_000 + 86_400_000) return null
  if (ms < nowMs - (past ? 90 * 86_400_000 : 60_000)) return null
  return { kind: b.kind, until: new Date(ms).toISOString(), ...(b.kind === 'snooze' ? { sooner: b.sooner !== false } : {}) }
}
