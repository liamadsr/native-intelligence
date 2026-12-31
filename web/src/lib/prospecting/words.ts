/**
 * The words a client search uses about itself, worked out from what the person
 * typed: "Hotels in New York City with rugs in their rooms" is a list of
 * hotels, in New York City, called "Hotels in New York City".
 *
 * Nothing here is stored. A list made before this file existed gets its words
 * the same way, from its own description, and falls back to "businesses".
 *
 * Pure and client-safe.
 */

export interface Noun {
  /** "hotel" */
  one: string
  /** "hotels" */
  many: string
}

export const DEFAULT_NOUN: Noun = { one: 'business', many: 'businesses' }

/** Where the kind of business ends and the narrowing starts. */
const NOUN_ENDS = /[,.;:(]|\s(?:in|with|that|who|whose|which|near|around|for|at|from|on|of|across|within|under|over|like|to|and|or|having|using|needing|looking|run|based)\s/i

/** "Hotels", "IT companies", "B2B software companies": lower-case all but the shouted words. */
function lowerWords(phrase: string): string {
  return phrase
    .split(' ')
    .map((word) => (/^[^a-z]*[A-Z0-9][^a-z]+$/.test(word) ? word : word.toLowerCase()))
    .join(' ')
}

/** One of a plural noun: agencies → agency, churches → church, hotels → hotel. */
export function singularOf(many: string): string {
  const words = many.split(' ')
  const last = words[words.length - 1]
  let one = last
  if (/[^aeiou]ies$/i.test(last)) one = `${last.slice(0, -3)}y`
  else if (/(ss|x|ch|sh)es$/i.test(last)) one = last.slice(0, -2)
  else if (/s$/i.test(last) && !/ss$/i.test(last)) one = last.slice(0, -1)
  return [...words.slice(0, -1), one].join(' ')
}

/** What a search looks for, in one or two words. "businesses" when the text doesn't start with a kind. */
export function nounOf(text: string | null | undefined): Noun {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return DEFAULT_NOUN
  const cut = `${clean} `.search(NOUN_ENDS)
  const phrase = (cut >= 0 ? clean.slice(0, cut) : clean).trim()
  const words = phrase.split(' ').filter(Boolean)
  // "find me some …" and a whole sentence are not a kind of business.
  if (words.length === 0 || words.length > 4) return DEFAULT_NOUN
  const last = words[words.length - 1]
  if (!/^[A-Za-z][A-Za-z'’-]*s$/.test(last) || /ss$/i.test(last)) return DEFAULT_NOUN
  const many = lowerWords(phrase)
  return { one: singularOf(many), many }
}

/** "1 hotel", "24 hotels". */
export function countOf(n: number, noun: Noun): string {
  return `${n} ${n === 1 ? noun.one : noun.many}`
}

/** "1 person", "12 people". */
export function peopleOf(n: number): string {
  return `${n} ${n === 1 ? 'person' : 'people'}`
}

/** First letter up: "Hotels go on the list…". */
export function capital(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text
}

const PLACE = /\b(?:in|near|around|across)\s+((?:the\s+)?[A-Z][\p{L}.'’-]*(?:[ ,]+(?:of|the|and|de|la|[A-Z][\p{L}.'’-]*))*)/u

/** The place a search names ("in New York City"), or null. Only a capitalized name counts. */
export function placeIn(text: string | null | undefined): string | null {
  const match = PLACE.exec(text ?? '')
  if (!match) return null
  const place = match[1].replace(/[\s,]+(?:of|the|and|de|la)$/i, '').replace(/[.,\s]+$/, '')
  return place || null
}

/** A list's name from its search: the kind and the place, short enough for a sidebar. */
export function listNameFor(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '')
  if (!clean) return 'New list'
  const place = placeIn(clean)
  const noun = nounOf(clean)
  const name = noun !== DEFAULT_NOUN ? capital(place ? `${noun.many} in ${place}` : noun.many) : clean
  return name.length > 60 ? `${name.slice(0, 57).trimEnd()}…` : capital(name)
}

/** A title whose last word names a person's job, and so takes an s: "manager", "principal", "owner". */
const JOB = /(?:er|or|ist|ant|ent|cian|principal|chef)$/i

/** Titles as one phrase: "Housekeeping and general managers". */
export function whoPhrase(titles: readonly string[]): string {
  const clean = titles.map((t) => t.trim()).filter(Boolean)
  if (clean.length === 0) return 'Anyone who decides'
  let shown = clean.slice(0, 3)
  if (shown.every((t) => JOB.test(t))) {
    const last = shown.map((t) => t.split(/\s+/).at(-1)!.toLowerCase())
    // The word they share is said once, with the last of them.
    const shared = shown.length > 1 && last.every((w) => w === last[0]) && shown.every((t) => /\s/.test(t))
    shown = shown.map((t, i) => (shared && i < shown.length - 1 ? t.replace(/\s+\S+$/, '') : `${t}s`))
  }
  const text = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${lowerWords(shown[shown.length - 1])}`
  return capital(clean.length > 3 ? `${text}, and ${clean.length - 3} more` : text)
}

/** "$0.75". Always cents: these are real charges. */
export function dollars(value: unknown): string {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return `$${(Number.isFinite(n) && n > 0 ? n : 0).toFixed(2)}`
}

/** "$20", or "$20.50" when it isn't whole. */
export function wholeDollars(value: number): string {
  return Number.isInteger(value) ? `$${value}` : dollars(value)
}

/** The day the month's money starts again: "January 1". */
export function resetDay(iso: string | null | undefined): string {
  const date = new Date(iso ?? '')
  if (Number.isNaN(date.getTime())) return 'the 1st'
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date)
}

/** The seven reasons to dismiss one, as people read them. */
export const DISMISS_REASON_TEXT: Record<string, string> = {
  not_icp: 'Not a fit',
  too_small: 'Too small',
  too_big: 'Too big',
  competitor: 'Competitor',
  already_customer: 'Already a customer',
  no_contact: 'No one to contact',
  other: 'Something else',
}

export const NEEDS_CHECK_TEXT =
  'I found this person in one place only. Check that they still work there before you add them.'
