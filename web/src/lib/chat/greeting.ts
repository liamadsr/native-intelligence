/** The empty chat's greeting, as a plain string for the local hour ("Good evening, Sam"). Pure. */

/**
 * The greeting for a local hour (0–23): morning 5–12, afternoon 12–17, evening
 * 17–24, and a plain "Hello" after midnight ("Good night" reads as a goodbye
 * to someone opening the app at 1am).
 */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 17) return 'Good afternoon'
  if (hour >= 17) return 'Good evening'
  return 'Hello'
}

const MAX_NAME_CHARS = 24

/**
 * The first word of a display name, or null when there isn't a usable one (no
 * name, an email address standing in for one, something too long to greet).
 */
export function firstNameOf(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0] ?? ''
  if (!first || first.includes('@') || first.length > MAX_NAME_CHARS) return null
  if (!/\p{L}/u.test(first)) return null
  return first
}

/** The greeting line: "Good evening, Sam", or just "Good evening". */
export function greetingLine(hour: number, name: string | null | undefined): string {
  const first = firstNameOf(name)
  return first ? `${greetingFor(hour)}, ${first}` : greetingFor(hour)
}
