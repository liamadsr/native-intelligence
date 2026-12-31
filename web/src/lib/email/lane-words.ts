/** The words on Mail's lane lines: when, what, and how it stands. Pure; the clock is passed in. */
import { RETURN_HOUR, dueDay, returnDay, sinceDay, type ReturnKind } from './returns'

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** `9:12 AM` today, `Yesterday`, `Dec 24`, or `Dec 24, 2025` in another year. */
export function laneTime(iso: string | null | undefined, now = new Date()): string {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days <= 0) return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (days === 1) return 'Yesterday'
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}) })
}

/** The same, short enough for a row: `Mon` within the week. */
export function rowTime(iso: string | null | undefined, now = new Date()): string {
  const at = iso ? new Date(iso) : null
  const days = at && !Number.isNaN(at.getTime()) ? Math.round((day(now) - day(at)) / 86_400_000) : 0
  return days > 1 && days < 7 ? at!.toLocaleDateString('en-US', { weekday: 'short' }) : laneTime(iso, now)
}

/** The day it comes back, for the end of a row: "Fri, Jan 1", or the time when that is today. */
export function backTime(until: string, now = new Date()): string {
  const at = new Date(until)
  if (Number.isNaN(at.getTime())) return ''
  if (day(at) <= day(now)) return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

export interface LineWords {
  /** In ink: what the sender wants, or the subject. */
  main: string
  /** Beside it, quieter. */
  rest: string
}

/** One email's line: what they want, then its subject; without a want, its subject, then its first words. */
export function lineWords(t: { ask?: string | null; subject?: string | null; held_subject?: string | null; snippet?: string | null; header_unavailable?: boolean }): LineWords | null {
  const subject = (t.subject ?? t.held_subject ?? '').trim()
  const snippet = (t.snippet ?? '').trim()
  if (t.ask) return { main: t.ask, rest: subject }
  if (subject) return { main: subject, rest: snippet }
  if (snippet) return { main: snippet, rest: '' }
  // Asked for live, and not here yet.
  return t.subject === undefined && !t.header_unavailable ? null : { main: t.header_unavailable ? 'Couldn’t load this line' : 'No subject', rest: '' }
}

/** Whose email it is: who wrote, or who the person wrote to when the last word is theirs. */
export const senderName = (t: { from_name?: string | null; from_email?: string | null; to?: { name: string | null; email: string } }) =>
  (t.to ? t.to.name?.trim() || t.to.email : t.from_name?.trim() || t.from_email?.trim()) || 'Unknown sender'

/** Their first name, or their address when nobody knows it. */
export const firstName = (t: Parameters<typeof senderName>[0]) => {
  const name = senderName(t)
  return name.includes('@') ? name : name.split(/\s+/)[0]
}

/** How an email stands, at the end of its line: "Reply ready", "Follow-up ready", "Back Friday". */
export function lineStatus(t: { held?: boolean; back?: { kind: ReturnKind; until: string; now: boolean } }, now = new Date()): string {
  if (t.back?.now && t.back.kind === 'follow_up') return t.held ? 'Follow-up ready' : 'No answer'
  if (t.held) return 'Reply ready'
  if (t.back?.now) return 'Snoozed until now'
  return t.back ? `Back ${returnDay(t.back.until, now)}` : ''
}

/** The lane of a row that a saved view found and no lane holds. */
export const VIEWED = 'view'

/** Out of the inbox, and only listed: archived this morning, in Spam, or found by a view. No key and no button acts on its line. */
export const isAway = (t: { tidied?: string; folder?: string | null; lane?: string }) => !!t.tidied || t.folder === 'spam' || (t.lane === VIEWED && t.folder !== 'inbox')

/** Two letters for a round picture: "DW", "D" for one word. */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[\s._-]+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0]?.[0] ?? '?')).toUpperCase()
}

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
/** Over Needs you: "Three emails need you". */
export const needsWords = (n: number) => (n === 1 ? 'One email needs you' : `${COUNTS[n] ?? n} emails need you`)

/** 6 PM the evening before: what a morning looks back to. */
export const lastEvening = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 18)

/** "Read 41 since 6 PM yesterday and sorted the rest.", and of one picked address "Read 24 to this address since 6 PM yesterday." */
export function readWords(threads: ReadonlyArray<{ last_message_at?: string | null; lane: string }>, now = new Date(), oneAddress = false): string {
  const from = lastEvening(now).getTime()
  const fresh = threads.filter((t) => Date.parse(t.last_message_at ?? '') >= from)
  if (!fresh.length) return 'Nothing new since 6 PM yesterday.'
  if (oneAddress) return `Read ${fresh.length} to this address since 6 PM yesterday.`
  return `Read ${fresh.length} since 6 PM yesterday${fresh.some((t) => t.lane !== 'needs') ? ' and sorted the rest' : ''}.`
}

/** "Paper Lane, Tilden Books and 17 more". */
export function someNames(threads: ReadonlyArray<Parameters<typeof senderName>[0]>): string {
  const names = [...new Set(threads.map(senderName))]
  if (names.length <= 3) return listed(names)
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

/** At the end of a Needs you row: when it came, or since when nobody answered. */
export function needTime(t: { last_message_at?: string | null; back?: { kind: ReturnKind; now: boolean } }, now = new Date()): { text: string; late: boolean } {
  if (!t.back?.now || t.back.kind !== 'follow_up') return { text: rowTime(t.last_message_at, now), late: false }
  const since = sinceDay(t.last_message_at, now)
  return { text: `No answer since ${/day$/.test(since) && since !== 'today' && since !== 'yesterday' ? since.slice(0, 3) : since}`, late: true }
}

/** The day before its own line says it is due, while that is still ahead. */
export function dayBeforeDue(ask: string | null | undefined, now = new Date()): Date | null {
  const due = dueDay(ask, now)
  const before = due && new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, RETURN_HOUR)
  return before && before > now ? before : null
}

/** Why an email is in Junk: the mark's reason, who sent it, and what it asks about. */
export function junkWords(t: { from: string | null; text: string; inSpam: boolean }): { lead: string; why: string } {
  return {
    lead: t.inSpam ? 'In Spam.' : 'This looks like junk.',
    why: [
      'It looks like someone pretending to be a person or a company they aren’t.',
      t.from && `It came from ${t.from}.`,
      /\bpass(?:word|code|phrase)s?\b/i.test(t.text) && 'It mentions a password.',
    ].filter(Boolean).join(' '),
  }
}

/** How long they usually take, from the emails of one thread: said only after two answers. */
export function usuallyAnswers(messages: ReadonlyArray<{ date: string; mine: boolean }>): string | null {
  const gaps: number[] = []
  let asked: number | null = null
  for (const m of messages) {
    const at = Date.parse(m.date)
    if (Number.isNaN(at)) continue
    if (m.mine) asked ??= at
    else if (asked !== null) {
      gaps.push(at - asked)
      asked = null
    }
  }
  if (gaps.length < 2) return null
  const hours = gaps.sort((a, b) => a - b)[Math.floor((gaps.length - 1) / 2)] / 3_600_000
  if (hours <= 1) return 'Within an hour'
  if (hours <= 24) return 'Within a day'
  const days = Math.ceil(hours / 24)
  return days > 7 ? 'After more than a week' : `Within ${days} days`
}

/** "Dec 3 to 23", "Dec 28 to Jan 4". */
export function dayRange(from: string, to: string): string {
  const [a, b] = [new Date(from), new Date(to)]
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return ''
  const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  if (day(a) === day(b)) return short(a)
  return `${short(a)} to ${a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? b.getDate() : short(b)}`
}

const listed = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''))

/** "Dana, you and Lena": each once, as they first wrote. */
export function peopleIn(messages: ReadonlyArray<{ from: { name: string | null; email: string } }>, own: ReadonlySet<string>): string {
  const names = [...new Set(messages.map(({ from }) => (own.has(from.email?.trim().toLowerCase()) ? 'you' : from.name?.trim().split(/\s+/)[0] || from.email)))]
  if (names[0] === 'you') names[0] = 'You'
  return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} others` : listed(names)
}

/** Under "Nothing needs you": who comes back next, and when. */
export function comingBack(threads: ReadonlyArray<Parameters<typeof senderName>[0] & { back?: { kind: ReturnKind; until: string; now: boolean } }>, now = new Date()): string | null {
  const next = threads.filter((t) => t.back && !t.back.now).sort((a, b) => Date.parse(a.back!.until) - Date.parse(b.back!.until))
  const first = next[0]?.back
  if (!first) return null
  const day = returnDay(first.until, now)
  const same = next.filter((t) => t.back!.kind === first.kind && returnDay(t.back!.until, now) === day)
  const names = [...new Set(same.map(firstName))]
  const when = /\d:\d/.test(day) ? `at ${day}` : day
  const who = names.length > 3 ? `${names.length} people` : listed(names)
  const line = first.kind === 'follow_up'
    ? (names.length > 1 ? `${who} come back ${when} if they don’t answer.` : `${who} comes back ${when} if nobody answers.`)
    : `${same.length > 1 ? 'Emails' : 'The email'} from ${who} ${same.length > 1 ? 'come' : 'comes'} back ${when}.`
  const rest = next.length - same.length
  return rest ? `${line} ${rest === 1 ? 'One more comes' : `${rest} more come`} back later.` : line
}

const things = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Under Needs you: "The other 39 are sorted, and 26 things are done." */
export function restLine(others: number, done: number): string | null {
  const sorted = others ? (others === 1 ? 'The other one is sorted' : `The other ${others} are sorted`) : ''
  const finished = done ? `${things(done, 'thing is', 'things are')} done` : ''
  if (sorted && finished) return `${sorted}, and ${finished}.`
  if (sorted) return `${sorted}.`
  return finished ? `${finished}.` : null
}
