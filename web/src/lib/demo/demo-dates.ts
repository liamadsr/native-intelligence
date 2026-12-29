/**
 * Keeps the website demo's dates current. A recording was made (or written)
 * on one day, its `asOf`; shown later as it stands, today's mail would read
 * "6w ago" and the calendar would be empty. So every date in its answers is
 * moved by the days since then before the app reads them: whole days, so a
 * time of day stays what it was, or whole weeks for a screen whose weekdays
 * matter (the calendar).
 *
 * Only a value that IS a date moves (`2026-12-28`, or one with a time). A
 * date inside a sentence stays, so the made-up text names weekdays, not dates.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}.*)?$/
const DAY_MS = 86_400_000

/** The reader's own calendar day, as a UTC midnight to count days with. */
const dayOf = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())

/** How many days to move a recording's dates so that `asOf` becomes `now`'s day (or falls in its week, `weeks`). */
export function daysToMove(asOf: string, now: Date, weeks = false): number {
  const then = Date.parse(`${asOf}T00:00:00Z`)
  if (Number.isNaN(then)) return 0
  if (!weeks) return Math.round((dayOf(now) - then) / DAY_MS)
  const sunday = (day: number) => day - new Date(day).getUTCDay() * DAY_MS
  return Math.round((sunday(dayOf(now)) - sunday(then)) / DAY_MS)
}

/** `value` with every date in it moved by `days`. */
export function moveDates<T>(value: T, days: number): T {
  if (days === 0) return value
  if (typeof value === 'string') {
    const date = value.match(DATE)
    if (!date) return value
    const moved = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) + days * DAY_MS)
    return `${moved.toISOString().slice(0, 10)}${date[4] ?? ''}` as T
  }
  if (Array.isArray(value)) return value.map((item) => moveDates(item, days)) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moveDates(item, days)])) as T
  return value
}
