/**
 * Which question is the name, the phone, the email, the date and the message.
 * Matched once, on a form's first entry, and kept; the owner can change it.
 * After that no model reads a form: an entry is read by the kept questions,
 * and by the shape of its answers where one is missing. Pure.
 */
import { normalizePhone } from '@/lib/crm/import/record'
import { PARTS, type Answer, type Part, type QuestionMap } from './types'

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i
export const emailIn = (v: string | undefined): string | null => (v && EMAIL.test(v.trim()) ? v.trim().toLowerCase() : null)
export const phoneIn = (v: string | undefined): string | null => {
  const digits = (v ?? '').replace(/\D/g, '')
  return v && digits.length >= 7 && digits.length <= 15 && !/[a-z]{4,}/i.test(v) ? normalizePhone(v) : null
}
const DATE = /^\d{4}-\d{2}-\d{2}|^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}/

const ASKS: Record<Part, RegExp> = {
  email: /e-?mail/i,
  phone: /phone|mobile|\bcell\b|\btel\b|number to (?:call|reach)|whatsapp/i,
  name: /\bname\b|who (?:are you|is this)|call you\b/i,
  date: /\bdate\b|\bwhen\b|\bday\b|what time/i,
  message: /message|how can we|help|tell us|about|detail|comment|question|note|describe|looking for|request|need|anything else/i,
}
const NOT_NAME = /company|business|event|pet|file|user|last name|surname|family name/i

/** The best guess from the questions' words and the answers' shapes. */
export function guessQuestions(answers: readonly Answer[]): QuestionMap {
  const map: QuestionMap = {}
  const used = new Set<string>()
  const take = (part: Part, found: Answer | undefined) => {
    if (!found || map[part]) return
    map[part] = found.q
    used.add(found.q)
  }
  const free = () => answers.filter((a) => !used.has(a.q))
  take('email', free().find((a) => ASKS.email.test(a.q) && emailIn(a.a)) ?? free().find((a) => emailIn(a.a)))
  take('phone', free().find((a) => ASKS.phone.test(a.q) && phoneIn(a.a)) ?? free().find((a) => phoneIn(a.a) && !DATE.test(a.a) && !/\d{4}-\d{2}/.test(a.a) && a.a.replace(/\D/g, '').length >= 10))
  take('name', free().find((a) => ASKS.name.test(a.q) && !NOT_NAME.test(a.q)))
  take('date', free().find((a) => ASKS.date.test(a.q) && a.a.length <= 60) ?? free().find((a) => DATE.test(a.a)))
  // The longest thing they wrote is what they asked for, when no question says so.
  take('message', free().filter((a) => ASKS.message.test(a.q)).sort((a, b) => b.a.length - a.a.length)[0] ?? free().filter((a) => a.a.length >= 15).sort((a, b) => b.a.length - a.a.length)[0])
  return map
}

/** Only questions this form really asks, each used once. */
export function realQuestions(map: QuestionMap, answers: readonly Answer[]): QuestionMap {
  const asked = new Set(answers.map((a) => a.q))
  const out: QuestionMap = {}
  for (const part of PARTS) {
    const q = map[part]
    if (q && asked.has(q) && !Object.values(out).includes(q)) out[part] = q
  }
  return out
}

export interface Person {
  name: string | null
  phone: string | null
  email: string | null
  date: string | null
  message: string | null
}

/**
 * Who sent it and what they asked for. A part with no kept question (one the
 * first entry left empty), or no usable answer, falls back to the shapes, among
 * the questions no other part is read from. '' is the owner's "none of them".
 */
export function readPerson(answers: readonly Answer[], map: QuestionMap | null): Person {
  const kept = new Set(Object.values(map ?? {}))
  const guess = guessQuestions(answers.filter((a) => !kept.has(a.q)))
  const at = (q: string | undefined) => answers.find((a) => a.q === q)?.a
  const none = (part: Part) => map?.[part] === ''
  const of = (part: Part) => at(map?.[part] || undefined)
  const other = (part: Part) => (none(part) ? undefined : at(guess[part]))
  const surname = none('name') ? undefined : answers.find((a) => /last name|surname|family name/i.test(a.q))?.a
  const first = of('name') ?? other('name')
  const line = (v: string | undefined, max: number) => v?.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, max) || null
  return {
    name: line(first && surname && !first.toLowerCase().includes(surname.toLowerCase()) ? `${first} ${surname}` : (first ?? surname), 120),
    phone: phoneIn(of('phone')) ?? phoneIn(other('phone')),
    email: emailIn(of('email')) ?? emailIn(other('email')),
    date: line(of('date') ?? other('date'), 60),
    message: line(of('message') ?? other('message'), 1_000),
  }
}

/** What the lead says they asked for: their message, and the day when they gave one. */
export function askedFor(p: Pick<Person, 'date' | 'message'>): string | null {
  const text = p.message && p.date ? `${p.message}${/[.!?…]$/.test(p.message) ? '' : '.'} For ${p.date}` : (p.message ?? (p.date ? `For ${p.date}` : ''))
  return text ? (text.length > 200 ? `${text.slice(0, 199).trimEnd()}…` : text) : null
}
