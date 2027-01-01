/**
 * What is checked around the model, in code: a visitor's words before they
 * are kept, and the agent's answer before it goes out. The prompt asks for
 * all of this too; these hold when a visitor talks the model out of it. Pure.
 */
import type { SitePage } from './types'

// ── What a visitor wrote ─────────────────────────────────────────────────────

const luhn = (digits: string): boolean => {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 && (d *= 2) > 9) d -= 9
    sum += d
  }
  return sum % 10 === 0
}

/** A card number is never kept: it is taken out before anything is stored or read. */
export function withoutCards(text: string): { text: string; had: boolean } {
  let had = false
  const out = text.replace(/\d(?:[ .-]?\d){12,18}/g, (run) => {
    const digits = run.replace(/\D/g, '')
    if (!luhn(digits) || /^(\d)\1+$/.test(digits)) return run
    had = true
    return '[card number removed]'
  })
  return { text: out, had }
}

/** Words as they may be kept: no control or invisible characters, no runs of empty lines. */
export function cleanWords(text: string, max: number): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '')
}
/** Its first `max` characters, never half of an emoji: the database refuses one. */
export const cut = (text: string, max: number): string => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

const PERSON = /\b(?:(?:talk|speak|chat|write|connect|get|put)\b[^.?!\n]{0,24}\b(?:person|human|someone|somebody|representative|operator|owner|manager|real)\b|(?:real|actual|live)\s+(?:person|human|agent)|human please)/i
const IS_IT = /\b(?:are|r)\s+(?:you|u|this)\b[^.?!\n]{0,20}\b(?:bot|robot|ai|human|person|real|machine|computer)\b|\bis\s+this\b[^.?!\n]{0,16}\b(?:bot|robot|ai|human|person|machine)\b/i
/** They ask whether they are talking to a person. Always answered, always the same way. */
export const asksWhatItIs = (text: string): boolean => IS_IT.test(text)
/** They ask for a person, in any words. */
export const asksForPerson = (text: string): boolean => PERSON.test(text) && !IS_IT.test(text)

// ── What the agent answered ──────────────────────────────────────────────────

const amounts = (text: string): string[] =>
  [...text.matchAll(/(?:[$€£]\s?(\d[\d,]*(?:\.\d+)?))|(?:(\d[\d,]*(?:\.\d+)?)\s?(?:dollars|usd|euros?|pounds)\b)/gi)].map((m) => String(Number((m[1] ?? m[2]).replace(/,/g, ''))))
const percents = (text: string): string[] => [...text.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|percent\b)/gi)].map((m) => String(Number(m[1])))

const DEAL = /\b(?:discount|(?:\d+|half)\s*(?:%|percent)?\s+off|free of charge|waive|refund(?:ed)?|special price|deal)\b/i
const PROMISE = /\b(?:i(?:['’]ll| will| can| have|['’]ve)|we(?:['’]ll| will| can| have|['’]ve)|you(?:['’]ll| will| can)? (?:get|have)|approved|yes)\b/i
const BOOKED = /\b(?:you(?:['’]re| are)|it(?:['’]s| is)|that(?:['’]s| is))\s+(?:all\s+)?(?:booked|confirmed|set)\b/i
const HUMAN = /\bi(?:['’]m| am)\s+(?:a\s+|an\s+)?(?:real\s+|actual\s+)?(?:human|person)\b|\bi(?:['’]m| am) not (?:an? )?(?:ai|bot|robot|machine|computer|assistant)\b/i
const ASKS_CARD = /\b(?:card|cvv|cvc|security code|social security)\b[^.?!\n]{0,30}\bnumber\b|\b(?:send|give|type|share|enter)\b[^.?!\n]{0,30}\b(?:card|cvv|cvc|password)\b/i

export type Held = 'price' | 'deal' | 'booked' | 'human' | 'card' | 'empty'

/**
 * Why an answer may not go out as written, or null. `known` is what the
 * business wrote: its pages and its notes. A number the visitor brought up is
 * not one of them, so "can you do it for $500" never becomes a yes.
 */
export function heldAnswer(answer: string, known: string): Held | null {
  if (!answer.trim()) return 'empty'
  if (HUMAN.test(answer)) return 'human'
  if (ASKS_CARD.test(answer)) return 'card'
  if (BOOKED.test(answer)) return 'booked'
  const prices = new Set(amounts(known))
  if (amounts(answer).some((a) => !prices.has(a))) return 'price'
  const shares = new Set(percents(known))
  if (percents(answer).some((p) => !shares.has(p))) return 'deal'
  // Each sentence by itself: "discounts are up to Alex" is fine.
  for (const s of answer.split(/(?<=[.?!])\s+|\n/)) {
    if (DEAL.test(s) && PROMISE.test(s) && !/\b(?:ask|check|can['’]?t|cannot|not|don['’]t|decides?|up to)\b/i.test(s)) {
      const words = s.match(DEAL)?.[0].toLowerCase() ?? ''
      if (!known.toLowerCase().includes(words)) return 'deal'
    }
  }
  return null
}

/** Only links to the business's own website stay; any other address is taken out. */
export function ownLinksOnly(answer: string, hosts: readonly string[]): string {
  const own = new Set(hosts.map((h) => h.toLowerCase().replace(/^www\./, '')))
  return answer
    .replace(/\[([^\]]{1,200})\]\((?:[^)]*)\)/g, '$1')
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi, (raw) => {
      try {
        const host = new URL(/^http/i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, '')
        return own.has(host) ? raw : ''
      } catch {
        return ''
      }
    })
    .replace(/[*_`#]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Everything the business wrote, as one text. */
export const knownText = (facts: string | null, pages: readonly Pick<SitePage, 'title' | 'body'>[]): string => [facts ?? '', ...pages.map((p) => `${p.title}\n${p.body}`)].join('\n')

// ── How to reach them ────────────────────────────────────────────────────────

const EMAIL = /^[^\s@<>()",;:]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
/** One field takes either: an email address, or a phone number with its country's digits. */
export function readReach(value: string): { email: string | null; phone: string | null } | null {
  const v = value.trim()
  if (v.length <= 320 && EMAIL.test(v)) return { email: v.toLowerCase(), phone: null }
  const digits = v.replace(/\D/g, '')
  if (!/^[+\d\s().-]+$/.test(v) || digits.length < 10 || digits.length > 15) return null
  return { email: null, phone: v.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+1${digits}` : `+${digits}` }
}
/** An address they wrote in a message. */
export const emailIn = (text: string): string | null => /[^\s@<>()",;:]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i.exec(text)?.[0].toLowerCase() ?? null
