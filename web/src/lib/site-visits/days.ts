/** Days as the business has them, in its own time zone. "2027-01-05". Client-safe and pure. */
const DAY = 86_400_000
export const dayIn = (ms: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
export const dayPlus = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
/** The instant that day begins there. */
export function startOf(day: string, zone: string): string {
  // A guess, set right by what the zone says of it.
  const guess = Date.parse(`${day}T00:00:00Z`)
  for (let h = -14; h <= 14; h++)
    for (const m of [0, 15, 30, 45]) {
      const at = guess + h * 3_600_000 + m * 60_000
      if (dayIn(at, zone) === day && dayIn(at - 1, zone) !== day) return new Date(at).toISOString()
    }
  return new Date(guess).toISOString()
}
const as = (o: Intl.DateTimeFormatOptions) => (day: string) => new Date(`${day.length === 7 ? `${day}-01` : day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...o })
/** "Monday, December 7" */
export const longDay = as({ weekday: 'long', month: 'long', day: 'numeric' })
/** "Dec 7" */
export const midDay = as({ month: 'short', day: 'numeric' })
/** "December 7" */
export const plainDay = as({ month: 'long', day: 'numeric' })
/** "Mon" */
export const weekDay = as({ weekday: 'short' })
/** "Dec" */
export const shortMonth = as({ month: 'short' })
/** "December" */
export const longMonth = as({ month: 'long' })

/** "40 sec", "1 min 40 sec", "14 min", "1 hr 5 min": exact under five minutes. */
export function lasted(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} sec`
  const m = Math.floor(s / 60)
  if (s < 300 && s % 60) return `${m} min ${s % 60} sec`
  const whole = s < 300 ? m : Math.round(s / 60)
  return whole < 60 ? `${whole} min` : `${Math.floor(whole / 60)} hr${whole % 60 ? ` ${whole % 60} min` : ''}`
}
