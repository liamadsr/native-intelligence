/** When people are there to answer, by the business's own clock. Pure. */
import type { Hours } from './types'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function local(now: number, timeZone: string): { day: number; time: string } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const of = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return { day: DAYS.indexOf(of('weekday')), time: `${of('hour')}:${of('minute')}` }
}

export function isOpen(h: Hours, timeZone: string, now: number): boolean {
  const { day, time } = local(now, timeZone)
  return h.days.includes(day) && time >= h.start && time < h.end
}

/** "08:00" as "8 AM", "17:30" as "5:30 PM". */
export function clockWords(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}
const bare = (hhmm: string) => clockWords(hhmm).replace(/ [AP]M$/, '')

/** "Monday to Saturday", "Every day", "Monday, Wednesday and Friday". */
export function dayWords(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  if (sorted.length === 7) return 'Every day'
  if (!sorted.length) return 'No days'
  const at = sorted.map((d) => (d + 6) % 7)
  const names = sorted.map((d) => DAYS[d])
  if (sorted.length > 2 && at[at.length - 1] - at[0] === sorted.length - 1) return `${names[0]} to ${names[names.length - 1]}`
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
/** "Monday to Saturday, 8 AM to 6 PM". */
export const hoursWords = (h: Hours): string => `${dayWords(h.days)}, ${clockWords(h.start)} to ${clockWords(h.end)}`
/** The same as a visitor reads it: "Monday to Saturday, 8 to 6". */
export const shortHoursWords = (h: Hours): string => `${dayWords(h.days)}, ${bare(h.start)} to ${bare(h.end)}`

/** When they open next: "at 8 AM", "tomorrow at 8 AM", "on Monday at 8 AM"; null when they never do. */
export function opensWords(h: Hours, timeZone: string, now: number): string | null {
  const { day, time } = local(now, timeZone)
  for (let n = 0; n <= 7; n++) {
    const d = (day + n) % 7
    if (!h.days.includes(d) || (n === 0 && time >= h.start)) continue
    return `${n === 0 ? '' : n === 1 ? 'tomorrow ' : `on ${DAYS[d]} `}at ${clockWords(h.start)}`
  }
  return null
}
