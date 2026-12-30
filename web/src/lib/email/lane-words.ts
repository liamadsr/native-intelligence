/** The words on Mail's lane lines: when, what, and how it stands. Pure; the clock is passed in. */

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

const things = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Under Needs you: "The other 39 are sorted, and 26 things are done." */
export function restLine(others: number, done: number): string | null {
  const sorted = others ? (others === 1 ? 'The other one is sorted' : `The other ${others} are sorted`) : ''
  const finished = done ? `${things(done, 'thing is', 'things are')} done` : ''
  if (sorted && finished) return `${sorted}, and ${finished}.`
  if (sorted) return `${sorted}.`
  return finished ? `${finished}.` : null
}
