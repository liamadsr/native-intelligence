/**
 * What a person's text means while the scripted setup runs. Plain rules, no
 * model: nothing here costs anything, and "send" is only ever a short list of
 * whole texts, so a sentence that merely contains it ("don't send it yet",
 * "send it but say Friday") is never a yes. Pure.
 */
import type { CustomerSource } from './words'

const clean = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/["\u201c\u201d]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.!,;:)]+$/g, '')
    .toLowerCase()

const SEND = /^(?:(?:yes|yep|yeah|ok|okay|sure|please|great|perfect|looks good|good)[,.!]? )?(?:please )?(?:send|send it|send that|send it please|send please|yes|yep|yeah|go ahead|go ahead and send it|looks good,? send it)$/
const NO = /^(?:no|nope|nah|no thanks|no thank you|don't|do not|don't send|don't send it|do not send|do not send it|dont send|dont send it|leave it|skip|skip it|cancel that|never ?mind|not this one)$/
const LATER = /^(?:not now|later|maybe later|not yet|not ready|not today|no|nope|nah|no thanks|no thank you|another time|i'll do it later|remind me later)$/
const CONNECT = /^(?:connect|connect (?:my )?(?:email|mail|gmail|google|calendar)|new link|send (?:me )?(?:a |the )?(?:new )?link|link|resend|again|gmail|google|i use gmail|ready|i'm ready|yes|ok|okay|sure)$/
const OUTLOOK = /\b(?:outlook|hotmail|office ?365|microsoft|live\.com|msn)\b/
const NEGATED_OUTLOOK = /\b(?:not|don't|no longer|never) (?:use |on |have )?(?:outlook|hotmail|microsoft)\b/

export type DraftAnswer = 'send' | 'no' | 'change'
export function readDraftAnswer(text: string): DraftAnswer {
  const said = clean(text)
  if (SEND.test(said)) return 'send'
  if (NO.test(said) || said === 'not now' || said === 'later') return 'no'
  return 'change'
}

export type ConnectAnswer = 'outlook' | 'connect' | 'later' | 'other'
export function readConnectAnswer(text: string): ConnectAnswer {
  const said = clean(text)
  if (LATER.test(said)) return 'later'
  if (OUTLOOK.test(said) && !NEGATED_OUTLOOK.test(said)) return 'outlook'
  return CONNECT.test(said) ? 'connect' : 'other'
}

export function readCustomerSource(text: string): CustomerSource | 'later' | null {
  const said = clean(text)
  if (/\bhub ?spot\b/.test(said)) return 'hubspot'
  if (/\b(?:google|gmail|contacts|phone|iphone)\b/.test(said) && !/\bspreadsheet|sheets?\b/.test(said)) return 'google_contacts'
  if (/\b(?:spread ?sheets?|sheets?|excel|csv|numbers|a list|file|quickbooks|square|jobber|mailchimp)\b/.test(said)) return 'list'
  if (/\b(?:nowhere|no ?where|nothing|none|not yet|in my head|paper|notebook|don't have)\b/.test(said)) return 'nowhere'
  return LATER.test(said) ? 'later' : null
}

export type PlanAnswer = 'yes' | 'later' | 'other'
export function readPlanAnswer(text: string): PlanAnswer {
  const said = clean(text)
  if (LATER.test(said)) return 'later'
  return /^(?:yes|yep|yeah|ok|okay|sure|plan|the plan|price|how much|how much is it|sign me up|i'm in|let's do it|link|send (?:me )?(?:the )?link|subscribe|upgrade)$/.test(said) ? 'yes' : 'other'
}

// ── "Alex, Fernhill Flowers" ────────────────────────────────────────────────

const NAME_MAX = 60
const GREETING = /^(?:(?:hi|hey|hello|yes|sure|ok|okay|thanks|good (?:morning|afternoon|evening))(?: there)?[,.!\s]+)+/i
const MY_NAME = /^(?:my name(?:'s| is)|name(?:'s| is)?:?|i am|i'm|im|this is|it's|its|call me)\s+/i
const BUSINESS_LEAD =
  /^(?:(?:and|&)\s+)?(?:(?:my|our|the)\s+(?:business|company|shop|store|firm)(?:'s name)?(?:\s+is|'s)?(?:\s+called)?|(?:the )?business(?: name)?(?:\s+is|:)?|(?:it|we)(?:'s|'re| is| are)(?:\s+called)?|i (?:run|own|have)|we (?:run|own)|owner of|from|at|with|called)\s+/i
const SPLIT =
  /\s*[,;\n/|]+\s*(?:and\s+)?|\s+[-–—]+\s+|\.\s+|\s+(?:and|&)\s+(?=(?:my|our|the|i|we|it)\b)|\s+(?=(?:from|owner of|i own|i run|we run)\s)|\s+(?:at|with)\s+(?=[A-Z0-9])/i

const tidy = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/^["'“‘\s]+|["'”’\s.!,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const usable = (s: string) => /[\p{L}\p{N}]/u.test(s) && s.length <= NAME_MAX && s.split(' ').length <= 8 && !/https?:|www\.|@/i.test(s)
const isPersonName = (s: string) => /^[\p{L}][\p{L}'’.-]*(?: [\p{L}][\p{L}'’.-]*){0,3}$/u.test(s)
const capital = (s: string) => (s && s === s.toLowerCase() ? s.replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : s)
const NOT_AN_ANSWER = /^(?:what|who|why|how|when|where|is this|are you|can you|do you|test|testing|hi|hey|hello|yes|no|ok|okay|sure|thanks|\?+|\d{3}[ -]?\d{3})\b.{0,40}$/i

/**
 * Their name and the business's, from one answer. Either may be missing: one
 * part alone is the business when it reads like one, otherwise the person.
 * Null when it names neither.
 */
export function nameAndBusinessIn(text: string): { name: string | null; business: string | null } | null {
  const said = text.replace(/[\u2018\u2019]/g, "'").trim().replace(GREETING, '')
  if (!said || said.endsWith('?') || said.length > 200) return null
  if (/https?:|www\./i.test(said)) return null
  let parts = said.split(SPLIT).map(tidy).filter(Boolean)
  if (!parts.length) return null
  // "Fernhill Flowers. I've got two shops.": a sentence about it, not the other half of the answer.
  if (parts[1] && /^(?:i|we|it|they|you)(?:'|\s)/i.test(parts[1]) && !BUSINESS_LEAD.test(parts[1])) parts = parts.slice(0, 1)
  const first = parts[0]
  const named = MY_NAME.test(first) || !BUSINESS_LEAD.test(first)
  if (parts.length === 1) {
    if (NOT_AN_ANSWER.test(first)) return null
    const personal = /^(?:my name|name|call me|i'm|i am|im|this is)\b/i.test(first)
    const alone = tidy(first.replace(MY_NAME, '').replace(BUSINESS_LEAD, ''))
    if (!usable(alone)) return null
    // One or two words with no business word in them is a person, when they said so or it is one word.
    return (personal || alone.split(' ').length === 1) && isPersonName(alone) ? { name: capital(alone), business: null } : { name: null, business: alone }
  }
  const person = named ? tidy(first.replace(MY_NAME, '')) : null
  const rest = tidy(parts[named ? 1 : 0].replace(BUSINESS_LEAD, ''))
  const name = person && isPersonName(person) && usable(person) ? capital(person) : null
  const business = usable(rest) ? rest : null
  return name || business ? { name, business } : null
}

/** What to call them: the first word of their name. */
export function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]
  return first && !/^(?:mr|mrs|ms|dr)\.?$/i.test(first) ? first : (name?.trim() || null)
}
