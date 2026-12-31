/**
 * What a business's calling rules make of a job: its price, how far it is,
 * and whether the agent may book it alone. The server decides every one of
 * these; nothing a caller says, and nothing a model answers, changes a rule
 * or a price. Pure.
 */
import { localDate } from '@/lib/customers/slots'
import type { OpenSlot } from '@/lib/customers/types'
import { betweenWords, dayWords, money, type CallItem, type CallSettings, type PriceLine, type WaitReason } from './types'

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))

/** The thing the business doesn't take that this is, or null: every word of the rule is in what they said. Pure. */
export function neverTaken(what: string, never: readonly string[]): string | null {
  const said = new Set(words(what))
  return never.find((n) => words(n).length > 0 && words(n).every((w) => said.has(w))) ?? null
}

/**
 * The price line for a thing: the one whose words are all in what they said,
 * the longest first; else the only line sharing its last word ("rug" for the
 * one rug line). Null when none or more than one could be it. Pure.
 */
export function priceLineFor(what: string, prices: readonly PriceLine[]): PriceLine | null {
  const said = words(what)
  const has = new Set(said)
  const whole = prices.filter((p) => words(p.what).length > 0 && words(p.what).every((w) => has.has(w))).sort((a, b) => words(b.what).length - words(a.what).length)
  if (whole[0]) return whole[0]
  // "a rug" when wool and silk are priced apart is not a price yet.
  const near = prices.filter((p) => said.length > 0 && said.every((w) => words(p.what).includes(w)))
  return near.length === 1 ? near[0] : null
}

export type Priced =
  | { status: 'ok'; lines: Array<{ item: CallItem; line: PriceLine; cents: number }>; cents: number }
  | { status: 'size'; item: CallItem }
  | { status: 'which'; item: CallItem; options: string[] }
  | { status: 'unknown'; item: CallItem }

/** The job's price from the business's own rates, or what is missing for it. Pure. */
export function priceJob(items: readonly CallItem[], prices: readonly PriceLine[]): Priced {
  const lines: Array<{ item: CallItem; line: PriceLine; cents: number }> = []
  for (const item of items) {
    const line = priceLineFor(item.what, prices)
    if (!line) {
      const said = words(item.what)
      const options = prices.filter((p) => said.length > 0 && said.some((w) => words(p.what).includes(w))).map((p) => p.what)
      return options.length > 1 ? { status: 'which', item, options } : { status: 'unknown', item }
    }
    const count = Math.max(1, item.quantity)
    if (line.per === 'sqft') {
      if (!item.width || !item.length) return { status: 'size', item }
      lines.push({ item, line, cents: Math.round(item.width * item.length * line.cents) * count })
    } else lines.push({ item, line, cents: line.per === 'job' ? line.cents : line.cents * count })
  }
  return { status: 'ok', lines, cents: lines.reduce((n, l) => n + l.cents, 0) }
}

/** The price as it is said: "$6 a square foot, so $480 for the 8 by 10 and $210 for the 5 by 7. That's $690 plus tax." Pure. */
export function priceWords(priced: Extract<Priced, { status: 'ok' }>, plusTax: boolean): string {
  const tax = plusTax ? ' plus tax' : ''
  const size = (i: CallItem) => (i.width && i.length ? `the ${i.width} by ${i.length}` : `the ${i.what}`)
  const each = priced.lines.map((l) => `${money(l.cents)} for ${l.item.quantity > 1 ? `${l.item.quantity} of ${size(l.item)}` : size(l.item)}`)
  const rates = [...new Set(priced.lines.map((l) => (l.line.per === 'sqft' ? `${money(l.line.cents)} a square foot` : '')))].filter(Boolean)
  const lead = rates.length === 1 && priced.lines.every((l) => l.line.per === 'sqft') ? `It's ${rates[0]}, so ` : "It's "
  if (each.length === 1) return `${lead}${money(priced.cents)}${tax}.`
  return `${lead}${each.slice(0, -1).join(', ')} and ${each.at(-1)}. That's ${money(priced.cents)}${tax}${each.length === 2 ? ' for both' : ' in all'}.`
}

/** Miles between two points, as the crow flies. Pure. */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** What the trip costs at this distance. Pure. */
export function tripCents(settings: Pick<CallSettings, 'free_miles' | 'fee_cents'>, miles: number): number {
  return settings.fee_cents && settings.free_miles !== null && miles > settings.free_miles ? settings.fee_cents : 0
}

/** Why this job isn't the agent's to book, whatever the time; null when it is. Pure. */
export function jobWaits(settings: Pick<CallSettings, 'self_book' | 'big_job_cents' | 'max_miles'>, job: { cents: number | null; miles: number | null }): WaitReason | null {
  if (job.cents !== null && settings.big_job_cents !== null && job.cents > settings.big_job_cents) return 'big_job'
  if (job.miles !== null && job.miles > settings.max_miles) return 'too_far'
  return settings.self_book ? null : 'asked_first'
}

/** "2026-01-02" on the business's clock. Pure. */
export function dayKey(at: string | number, timeZone: string): string {
  const d = localDate(typeof at === 'number' ? at : Date.parse(at), timeZone)
  return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`
}

/** "14:00" on the business's clock. Pure. */
export function clockKey(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(at))
}

/** The slots left once days with their fill of jobs are taken out. Pure. */
export function underDayCap(slots: readonly OpenSlot[], jobsByDay: ReadonlyMap<string, number>, perDay: number, timeZone: string): OpenSlot[] {
  return slots.filter((s) => (jobsByDay.get(dayKey(s.start, timeZone)) ?? 0) < perDay)
}

/** Up to `max` slots to offer: near the asked hour on the asked day first, then the first of later days. Pure. */
export function pickOffers(slots: readonly OpenSlot[], want: { day: string | null; time: string | null }, timeZone: string, max = 2): OpenSlot[] {
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  const far = (s: OpenSlot) => (want.time ? Math.abs(minutes(clockKey(s.start, timeZone)) - minutes(want.time)) : 0)
  const sameDay = want.day ? slots.filter((s) => dayKey(s.start, timeZone) === want.day).sort((a, b) => far(a) - far(b) || a.start.localeCompare(b.start)) : []
  const out = sameDay.slice(0, max)
  const days = new Set(out.map((s) => dayKey(s.start, timeZone)))
  if (want.day) days.add(want.day)
  for (const s of [...slots].sort((a, b) => a.start.localeCompare(b.start))) {
    if (out.length >= max) break
    const day = dayKey(s.start, timeZone)
    if (days.has(day)) continue
    const best = slots.filter((x) => dayKey(x.start, timeZone) === day).sort((a, b) => far(a) - far(b) || a.start.localeCompare(b.start))[0]
    out.push(best)
    days.add(day)
  }
  // One open day only: its other times.
  for (const s of slots) {
    if (out.length >= max) break
    if (!out.includes(s)) out.push(s)
  }
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/** "Saturday between 10 and 11, or Sunday between 1 and 2". The date is said when the day is a week or more away. Pure. */
export function offerWords(slots: readonly OpenSlot[], timeZone: string, now: number): string {
  return slots.map((s) => `${dayWords(s.start, timeZone, Date.parse(s.start) - now > 6 * 86_400_000)} ${betweenWords(s.start, s.end, timeZone)}`).join(', or ')
}
