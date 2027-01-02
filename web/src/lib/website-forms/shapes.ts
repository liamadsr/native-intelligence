/**
 * What somebody sent, whichever way their form sends it: a plain form post,
 * JSON, and the shapes Typeform, Jotform and Framer use. Each becomes the same
 * thing: the questions and answers in the form's order, and the tool's own id
 * for the entry when it has one.
 *
 * Everything here is a stranger's words: cleaned, clipped, and never acted on.
 * Files are not taken. Pure, except for reading the request's body.
 */
import { createHash } from 'node:crypto'
import { cleanText } from '@/lib/customers/intake'
import { INTAKE_TEST_FIELD } from '@/lib/website/types'
import type { Answer } from './types'

/** Typeform sends the whole form's definition with each entry, so this is larger than the quote form's cap. */
export const ENTRY_MAX_BYTES = 256_000
export const ANSWERS_MAX = 60
const QUESTION_MAX = 200
const ANSWER_MAX = 4_000

/** Fields no person fills: a value in one is a bot's. `website` is not here: a form may really ask for it. */
const HONEYPOTS = new Set(['_gotcha', '_honeypot', 'honeypot', 'bot-field'])
/** Usually hidden, but a form may really ask it: such an entry is kept, makes no lead, and the page counts it. */
const MAYBE_BOT = new Set(['company_website', 'hp'])
/** What a form's own machinery adds. Not a question anybody was asked. */
const PLUMBING = /^(?:_.*|submission_?id|external_id|form-name|form_?id|csrf.*|authenticity_token|g-recaptcha-response|h-captcha-response|cf-turnstile-response|utm_.*|gclid|fbclid)$/i
/** Never kept, whatever a form sends: a password or a card. */
const SECRET = /pass(?:word|code|phrase)|\bpwd\b|card.?(?:number|num|no\b)|cc.?(?:number|num|exp|csc)|\bcvv2?\b|\bcvc\b|\bcsc\b|security.?code|social.?security|\bssn\b/i
const CARD = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g

export type Body = { json: Record<string, unknown> } | { fields: Array<[string, string]> }

export interface ReadEntry {
  answers: Answer[]
  /** The tool's own id for this entry. */
  id: string | null
  bot: boolean
  /** Filled a field that is usually hidden. */
  maybeBot?: boolean
  nonce: string | null
  /** Which visit to the website it came from (src/lib/site-visits). */
  visit?: string | null
}

async function textWithin(request: Request, max: number): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** The body, or null when it is too large or not a form. */
export async function readBody(request: Request): Promise<Body | null> {
  const type = (request.headers.get('content-type') ?? '').toLowerCase()
  if (Number(request.headers.get('content-length') ?? 0) > ENTRY_MAX_BYTES) return null
  try {
    if (type.includes('multipart/form-data')) {
      // Without a length its size can't be known before it is read whole.
      if (!request.headers.get('content-length')) return null
      const fields: Array<[string, string]> = []
      for (const [k, v] of (await request.formData()).entries()) if (typeof v === 'string') fields.push([k, v])
      return { fields }
    }
    const text = await textWithin(request, ENTRY_MAX_BYTES)
    if (!text) return null
    if (type.includes('application/x-www-form-urlencoded')) return { fields: [...new URLSearchParams(text)] }
    // A script's beacon says text/plain for the same JSON, and a form tool may not say what it sends at all.
    if (!type || type.includes('json') || type.includes('text/plain')) {
      const json = JSON.parse(text) as unknown
      return json && typeof json === 'object' && !Array.isArray(json) ? { json: json as Record<string, unknown> } : null
    }
  } catch {
    return null
  }
  return null
}

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const idOf = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? cleanText(v, 160) : null)

/** One value as words: a list joined, a name's or an address's parts in order. */
function words(v: unknown, depth = 0): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (depth > 2) return ''
  if (Array.isArray(v)) return v.map((x) => words(x, depth + 1)).filter(Boolean).join(', ')
  const r = record(v)
  if (!r) return ''
  // Jotform's date and phone boxes come apart.
  if (r.year && r.month && r.day) return `${words(r.year)}-${words(r.month).padStart(2, '0')}-${words(r.day).padStart(2, '0')}${r.hour && r.min ? ` ${words(r.hour)}:${words(r.min)}${r.ampm ? ` ${words(r.ampm)}` : ''}` : ''}`
  if (typeof r.full === 'string') return r.full
  return Object.values(r).map((x) => words(x, depth + 1)).filter(Boolean).join(' ')
}

/** Kept answers: cleaned, in order, one per question, no secrets. */
function clean(pairs: Array<[unknown, unknown]>): Answer[] {
  const out: Answer[] = []
  for (const [k, v] of pairs) {
    const q = cleanText(k, QUESTION_MAX)
    if (!q || PLUMBING.test(q) || SECRET.test(q)) continue
    const a = cleanText(words(v), ANSWER_MAX, { multiline: true })?.replace(CARD, (n) => (luhn(n) ? '[removed]' : n))
    if (!a) continue
    // Ticked boxes share one name: one question, every answer.
    const same = out.find((x) => x.q === q)
    if (same) same.a = `${same.a}, ${a}`.slice(0, ANSWER_MAX)
    else if (out.length < ANSWERS_MAX) out.push({ q, a })
  }
  return out
}

function luhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, '')
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2
    sum += d
  }
  return digits.length >= 13 && sum % 10 === 0
}

/** "q3_yourName" as a person would read it: "Your name". */
export function fieldWords(name: string): string {
  const s = name.replace(/^q\d+_/, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return s ? s[0].toUpperCase() + s.slice(1) : name
}

/** Typeform: the answers name a question by id, and its title is in the definition. */
function typeform(response: Record<string, unknown>): ReadEntry {
  const titles = new Map<string, string>()
  for (const f of (record(response.definition)?.fields as unknown[] | undefined) ?? []) {
    const r = record(f)
    // A title can hold a recalled answer's token; it says nothing here.
    if (r && typeof r.id === 'string') titles.set(r.id, String(r.title ?? '').replace(/\{\{[^}]*\}\}/g, '').replace(/[*_]{1,2}(\S[^*_]*)[*_]{1,2}/g, '$1'))
  }
  const answers = Array.isArray(response.answers) ? response.answers : []
  const pairs = answers.map((raw): [unknown, unknown] => {
    const a = record(raw) ?? {}
    const field = record(a.field) ?? {}
    return [titles.get(String(field.id)) || fieldWords(String(field.ref ?? field.type ?? 'Answer')), typeformValue(a)]
  })
  return { answers: clean(pairs), id: idOf(response.token), bot: false, nonce: null }
}

function typeformValue(a: Record<string, unknown>): unknown {
  switch (a.type) {
    case 'choice': {
      const c = record(a.choice)
      return c?.label ?? c?.other
    }
    case 'choices': {
      // A checkbox question sends a plain list; the others an object with labels.
      if (Array.isArray(a.choices)) return a.choices.map((c) => record(c)?.label)
      const c = record(a.choices)
      return [...(Array.isArray(c?.labels) ? c.labels : []), ...(c?.other ? [c.other] : [])]
    }
    case 'multi_format': {
      const m = record(a.multi_format)
      return m?.text ?? m?.transcript
    }
    // A file, a signature or a payment is not something to copy.
    case 'file_url':
    case 'file_urls':
    case 'signature':
    case 'payment':
      return null
    default:
      return typeof a.type === 'string' ? a[a.type] : null
  }
}

/** Jotform: the answers are JSON in one field, keyed "q3_name", with the form's own labels in `pretty`. */
function jotform(fields: Map<string, string>): ReadEntry | null {
  const raw = fields.get('rawRequest')
  if (raw === undefined || !fields.has('formID')) return null
  let answers: Record<string, unknown> = {}
  try {
    answers = record(JSON.parse(raw)) ?? {}
  } catch {
    // `pretty` below still says what was asked and answered.
  }
  const asked = Object.entries(answers).filter(([k]) => /^q\d+_/.test(k))
  const pairs = asked.map(([k, v]): [unknown, unknown] => [fieldWords(k), v])
  const labels = jotformLabels(fields.get('pretty') ?? '', pairs.map(([, v]) => words(v)))
  return { answers: clean(pairs.length ? pairs.map(([q, v], i) => [labels[i] ?? q, v]) : prettyPairs(fields.get('pretty') ?? '')), id: idOf(fields.get('submissionID')), bot: false, nonce: null }
}

/** `pretty` isn't in Jotform's documentation, so it only ever improves a label. "Name:Dana Reed, E-mail:dana@…": the label before each answer, when its answer is found right after one. */
function jotformLabels(pretty: string, values: string[]): Array<string | null> {
  let from = 0
  return values.map((value) => {
    const v = value.trim()
    const at = v ? pretty.indexOf(`:${v}`, from) : -1
    if (at < 0) return null
    const label = pretty.slice(from, at).replace(/^[\s,]+/, '').trim()
    from = at + 1 + v.length
    return label && label.length <= QUESTION_MAX ? label : null
  })
}
const prettyPairs = (pretty: string): Array<[string, string]> => pretty.split(/,\s+(?=[^,:]{1,80}:)/).flatMap((part): Array<[string, string]> => {
  const at = part.indexOf(':')
  return at > 0 ? [[part.slice(0, at), part.slice(at + 1)]] : []
})

/** One entry, whatever sent it. Null when there is nothing in it. */
export function readEntry(body: Body, headers: Headers): ReadEntry | null {
  let entry: ReadEntry | null = null
  if ('json' in body) {
    const response = record(body.json.form_response)
    entry = response ? typeform(response) : plain(unwrap(body.json))
  } else {
    entry = jotform(new Map(body.fields)) ?? plain(body.fields)
  }
  entry.id ??= idOf(headers.get('framer-webhook-submission-id'))
  return entry.answers.length || entry.bot || entry.nonce ? entry : null
}

const LABELS = ['label', 'title', 'question', 'name', 'key'] as const
const VALUES = ['value', 'answer', 'text'] as const
const WRAPS = /^(?:data|payload|submission|entry|response|form|form_data|formData|body|fields|answers|questions|values)$/
/** A list of labelled answers, as many tools send: [{label, value}, …]. */
function labelled(v: unknown): Array<[string, unknown]> | null {
  if (!Array.isArray(v) || !v.length) return null
  const pairs = v.map((x): [string, unknown] | null => {
    const r = record(x)
    const label = r && LABELS.map((k) => r[k]).find((l) => typeof l === 'string' && l.trim())
    const value = r && VALUES.find((k) => k in r)
    return r && value && label ? [label as string, r[value]] : null
  })
  return pairs.every((p) => p !== null) ? (pairs as Array<[string, unknown]>) : null
}
/** JSON's named fields, wherever the tool put them: at the top, inside `data`, or as a list of labelled answers. */
function unwrap(json: Record<string, unknown>): Array<[string, unknown]> {
  return listIn(json) ?? named(json)
}
const ENTRY_ID = /^(?:submission_?id|external_id)$/i
/** The labelled answers, with the entry's id. What else stands beside them is the tool's own. */
function listIn(json: Record<string, unknown>, depth = 0): Array<[string, unknown]> | null {
  for (const [k, v] of Object.entries(json)) {
    if (!WRAPS.test(k)) continue
    const inner = depth < 3 ? record(v) : null
    const list = labelled(v) ?? (inner && listIn(inner, depth + 1))
    if (list) return [...Object.entries(json).filter(([n]) => ENTRY_ID.test(n)), ...list]
  }
  return null
}
function named(json: Record<string, unknown>, depth = 0): Array<[string, unknown]> {
  return Object.entries(json).flatMap(([k, v]): Array<[string, unknown]> => {
    const inner = WRAPS.test(k) && depth < 3 ? record(v) : null
    return inner ? named(inner, depth + 1) : [[k, v]]
  })
}

/** Named fields: a website's own form, Framer's JSON (its inputs' names), and our own line. */
function plain(pairs: Array<[string, unknown]>): ReadEntry {
  const get = (...names: string[]) => pairs.find(([k]) => names.includes(k))?.[1]
  const nonce = get(INTAKE_TEST_FIELD)
  const visit = get('_visit')
  return {
    // A field named like a variable reads as words; one named in words stays as it is.
    answers: clean(pairs.filter(([k]) => !HONEYPOTS.has(k.toLowerCase())).map(([k, v]) => [/^[a-z\d]+(?:[_-][a-z\d]+)*$|^[a-z]+(?:[A-Z][a-z\d]*)+$/.test(k) && !PLUMBING.test(k) ? fieldWords(k) : k, v])),
    id: idOf(get('submission_id', 'submissionId', 'external_id')),
    bot: pairs.some(([k, v]) => HONEYPOTS.has(k.toLowerCase()) && typeof v === 'string' && v.trim() !== ''),
    maybeBot: pairs.some(([k, v]) => MAYBE_BOT.has(k.toLowerCase()) && typeof v === 'string' && v.trim() !== ''),
    nonce: typeof nonce === 'string' ? nonce : null,
    ...(typeof visit === 'string' && visit ? { visit } : {}),
  }
}

/** What makes two sends one entry: the tool's own id, or the same words on the same day. */
export function entryKey(entry: Pick<ReadEntry, 'id' | 'answers'>, now: number): { key: string; yesterday: string | null } {
  if (entry.id) return { key: `id:${entry.id}`, yesterday: null }
  const hash = createHash('sha256').update(JSON.stringify(entry.answers)).digest('hex')
  const day = (t: number) => new Date(t).toISOString().slice(0, 10)
  return { key: `words:${hash}:${day(now)}`, yesterday: `words:${hash}:${day(now - 86_400_000)}` }
}
