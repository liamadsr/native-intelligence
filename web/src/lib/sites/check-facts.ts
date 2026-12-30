/**
 * Nothing on a customer's website that nobody told us. A model writes the
 * page; this decides what stays on it, in code:
 *
 *   • a price, hours, an address or a phone number stays only when its quote
 *     is in what we know (the business profile, the owner's own words) and the
 *     quote says that number about that thing;
 *   • in everything else (headlines, lines, answers) a sentence with a price,
 *     a number, a time or a claim (an award, "certified", "same day") that
 *     what we know doesn't have is taken out;
 *   • words in quotation marks are a customer's words: only when we were given
 *     them.
 *
 * What was taken off comes back in `removed`, so the agent can ask for it.
 * Pure.
 */
import type { DraftPage, Fact, FactSource, SiteBlock, SitePage } from './types'

/** What we know, by where it came from. */
export interface Known {
  profile: string
  owner: string
}

const DAY = /\b(mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:days?)?\b/g
const WORD_NUMBERS: Readonly<Record<string, string>> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', forty: '40', fifty: '50', hundred: '100',
}

/** One way to write the same words: case, quotes, spaces, "9:00" as "9", "1,150" as "1150". */
export function plainWords(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d):00\b/g, '$1')
    .replace(/(\d+)\.00\b/g, '$1')
    .replace(/\b([ap])\.\s?m\b\.?/g, '$1m')
    .replace(/(\d)\s+([ap]m)\b/g, '$1$2')
    .replace(DAY, (d) => d.slice(0, 3))
    .replace(/\s+/g, ' ')
    .trim()
}

const numbersIn = (text: string): string[] => plainWords(text).match(/\d+(?:\.\d+)?/g) ?? []

/** Every number we know, however it was written. */
function knownNumbers(text: string): Set<string> {
  const out = new Set(numbersIn(text))
  for (const word of plainWords(text).match(/[a-z]+/g) ?? []) if (WORD_NUMBERS[word]) out.add(WORD_NUMBERS[word])
  return out
}

/** The words of a name worth matching ("The market bunch" → market, bunch), cut to a stem. */
const stems = (text: string): string[] =>
  (plainWords(text).match(/\p{L}{3,}/gu) ?? []).filter((w) => !['the', 'and', 'our', 'with', 'for', 'your', 'from'].includes(w)).map((w) => w.replace(/(?:ies|es|s|y)$/, '').slice(0, 7))

const mentions = (text: string, name: string): boolean => {
  const have = stems(text)
  return stems(name).some((s) => have.includes(s))
}

/** Words that say nothing about what a thing is. */
const PLAIN_IN_A_NAME = new Set(['season', 'service', 'work', 'job'].map((w) => stems(w)[0]))
/** What a thing for sale is called, in words we know: "Silk rugs" of a shop that told us "wool rugs" is "Rugs"; '' when nothing is left. */
function knownName(name: string, known: Known): string {
  const have = new Set(stems(`${known.owner}\n${known.profile}`))
  const words = name.trim().split(/\s+/)
  const strange = (w: string) => stems(w).some((s) => !have.has(s) && !PLAIN_IN_A_NAME.has(s))
  if (!words.some(strange)) return mentions(`${known.owner}\n${known.profile}`, name) ? name.trim() : ''
  const kept = words.filter((w) => !strange(w)).join(' ').replace(/^(?:(?:and|with|of|in|for|the|a|an|&)\s+)+|(?:\s+(?:and|with|of|in|for|the|a|an|&))+$/gi, '')
  return stems(kept).some((s) => have.has(s)) ? kept.charAt(0).toUpperCase() + kept.slice(1) : ''
}

/** The business's name as its owner wrote it, or null: every word of it is in the quote, and the quote is theirs. */
export function checkName(draft: Draft, known: Known): string | null {
  if (!draft?.text.trim() || !sourceOf(draft.quote, known)) return null
  const name = draft.text.replace(/\s+/g, ' ').trim()
  return name.length <= 60 && plainWords(draft.quote).includes(plainWords(name)) ? name : null
}

/** Where a quote was said, or null when it wasn't. */
export function sourceOf(quote: string, known: Known): FactSource | null {
  const q = plainWords(quote).replace(/^["'.,\s]+|["'.,\s]+$/g, '')
  if (q.length < 2) return null
  if (plainWords(known.owner).includes(q)) return { from: 'owner', quote: quote.trim() }
  if (plainWords(known.profile).includes(q)) return { from: 'profile', quote: quote.trim() }
  return null
}

/** Where one thing ends and the next begins in "Market bunch 38, peonies 54 and weekly from 45". */
const clauses = (text: string): string[] => plainWords(text).split(/[,;\n]|\.\s|\.$|\band\b|\bplus\b(?=\s+[a-z])/).map((c) => c.trim()).filter(Boolean)

type Draft = { text: string; quote: string } | null

const fact = (draft: NonNullable<Draft>, source: FactSource): Fact => ({ text: draft.text.trim(), source })
const allIn = (part: readonly string[], whole: readonly string[]) => part.every((p) => whole.includes(p))

/** A price, when the quote gives that price for that thing. */
export function checkPrice(name: string, draft: Draft, known: Known): Fact | null {
  if (!draft?.text.trim()) return null
  const source = sourceOf(draft.quote, known)
  if (!source) return null
  const digits = numbersIn(draft.text)
  const said = clauses(draft.quote)
  const own = said.filter((c) => mentions(c, name))
  if (!digits.length) {
    // "Free", "Ask us": only in the words we were given.
    const words = plainWords(draft.text)
    return own.some((c) => c.includes(words)) ? fact(draft, source) : null
  }
  const clause = own.find((c) => allIn(digits, numbersIn(c)))
  if (!clause) return null
  // "from 45" never becomes "45", nor "about 60" a promise.
  const soft = clause.match(/\b(from|about|around|up to|plus|start(?:s|ing)? (?:at|from))\b/)?.[1]
  const text = plainWords(draft.text)
  if (soft && !/\b(from|about|around|up to|plus)\b/.test(text)) {
    const word = soft.startsWith('start') ? 'from' : soft
    return fact({ ...draft, text: `${word} ${draft.text.trim()}` }, source)
  }
  if (!soft && /\bfrom\b/.test(text)) return fact({ ...draft, text: draft.text.replace(/^\s*from\s+/i, '') }, source)
  return fact(draft, source)
}

/** Hours, when every time and day in them is in the quote, and the quote isn't about another place. */
export function checkHours(place: string, draft: Draft, known: Known, others: readonly string[] = []): Fact | null {
  if (!draft?.text.trim()) return null
  const source = sourceOf(draft.quote, known)
  if (!source) return null
  if (others.some((o) => mentions(draft.quote, o) && !mentions(place, o)) && !mentions(draft.quote, place)) return null
  const text = plainWords(draft.text)
  const said = plainWords(draft.quote)
  // The part of the quote about this place, when it is about several.
  const several = others.some((o) => mentions(said, o))
  const parts = several ? said.split(/[;\n]|\.\s/).filter((p) => mentions(p, place)) : [said]
  const days = text.match(/\b(mon|tue|wed|thu|fri|sat|sun)\b/g) ?? []
  const ok = parts.some((p) => allIn(numbersIn(text), numbersIn(p)) && days.every((d) => new RegExp(`\\b${d}\\b`).test(p)) && (!/\b(every day|daily|7 days|24)/.test(text) || /\b(every day|daily|7 days|seven days|24|day and night|all week)/.test(p)))
  return ok ? fact(draft, source) : null
}

/** An address or a phone number: its digits, and an address's words, are in the quote. */
export function checkAddress(draft: Draft, known: Known): Fact | null {
  if (!draft?.text.trim()) return null
  const source = sourceOf(draft.quote, known)
  if (!source || !allIn(numbersIn(draft.text), numbersIn(draft.quote))) return null
  const have = stems(draft.quote)
  const words = stems(draft.text).filter((w) => !['street', 'road', 'avenue', 'suite'].includes(w))
  return words.every((w) => have.includes(w)) ? fact(draft, source) : null
}
const digitsOf = (s: string) => s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
export function checkPhone(draft: Draft, known: Known): Fact | null {
  if (!draft?.text.trim()) return null
  const source = sourceOf(draft.quote, known)
  const digits = digitsOf(draft.text)
  if (!source || digits.length < 7 || digits.length > 15 || !/^[+\d\s().-]+$/.test(draft.text.trim())) return null
  return digitsOf(draft.quote).includes(digits) ? fact(draft, source) : null
}

/** Claims a business has to have told us before its page makes them. */
const CLAIMS: readonly RegExp[] = [
  /\baward/, /#\s?1\b/, /\bnumber one\b/, /\b(?:top|best|highly|5|five)[- ]rated\b/, /\bbest\b(?! (?:way|time|for|day|fit))/, /\bstars?\b/, /\breviews?\b/, /\bvoted\b/, /\btrusted\b/,
  /\bcertified\b/, /\blicen[sc]ed\b/, /\binsured\b/, /\bbonded\b/, /\bguarante/, /\bwarrant/, /\baccredited\b/, /\bqualified\b/, /\bexperts?\b/, /\bexperienced?\b/,
  /\bsince\b/, /\bestablished\b/, /\bfounded\b/, /\bgenerations?\b/, /\bfamily[- ](?:owned|run)\b/, /\byears?\b/, /\bdecades?\b/,
  /\borganic\b/, /\blocal(?:ly)?\b/, /\bsustainabl/, /\beco\b/, /\bvegan\b/, /\bgluten/, /\ballerg/, /\bhand[- ]?(?:made|crafted|tied|picked)\b/, /\bby hand\b/, /\bhomemade\b/, /\bfresh(?:ly)?\b/,
  /\bfree\b/, /\bdiscounts?\b/, /\bcheap(?:est)?\b/, /\blowest\b/, /\baffordable\b/,
  /\bsame[- ]day\b/, /\bnext[- ]day\b/, /\bdeliver/, /\bemergenc/, /\b24\s?\/\s?7\b/, /\bday and night\b/, /\bevery day\b/, /\bdaily\b/, /\bopen\b/, /\bwithin (?:an?|the)\b/, /\bright away\b/, /\bimmediate/, /\bfast(?:est)?\b/,
  /\bwalk[- ]?ins?\b/, /\bparking\b/, /\bwheelchair\b/, /\baccessible\b/, /\bships?\b/, /\bshipping\b/, /\bworldwide\b/, /\bnationwide\b/,
]

const stem = (s: string) => s.replace(/[- ]/g, '').replace(/(?:ies|ed|es|s|y|ly|ing)$/, '').slice(0, 8)

/** What a sentence says that we don't know; null when it is fine. */
export function unsourced(sentence: string, known: Known, allow: ReadonlySet<string> = new Set()): string | null {
  const facts = `${known.owner}\n${known.profile}`
  const text = plainWords(sentence)
  const have = plainWords(facts)
  const nums = knownNumbers(facts)
  // Money: the amount must be known for something this sentence is about, not just be a number we have.
  for (const m of text.matchAll(/[$€£]\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?(?:dollars|bucks|euros?|pounds)\b/g)) {
    const n = m[1] ?? m[2]
    if (!clauses(facts).some((c) => numbersIn(c).includes(n) && mentions(c, sentence))) return m[0]
  }
  // A time of day must be one we were told, not a number that happens to match.
  for (const m of text.matchAll(/\b(\d{1,2}(?::\d{2})?)[ap]m\b/g)) if (!new RegExp(`(?<![\\d:.$])${m[1]}(?:[ap]m\\b|(?![\\d.:]))`).test(have)) return m[0]
  for (const n of numbersIn(sentence)) if (!nums.has(n) && !allow.has(n)) return n
  // "twenty years", "two shops": a number in words is still a number.
  for (const m of text.matchAll(/\b([a-z]+)[- ](?:years?|shops?|stores?|locations?|places?|hours?|days?|minutes?|generations?|stars?|people|trucks?|vans?|stems?|chairs?)\b/g)) {
    const n = WORD_NUMBERS[m[1]]
    if (n && !nums.has(n) && !allow.has(n)) return m[0]
  }
  const squeezed = have.replace(/[- ]/g, '')
  for (const claim of CLAIMS) {
    const hit = text.match(claim)?.[0]
    if (hit && !have.match(claim) && !squeezed.includes(stem(hit))) return hit.trim()
  }
  for (const m of text.matchAll(/"([^"]{12,})"/g)) if (!have.includes(m[1].replace(/[.,!?]+$/, ''))) return 'a customer’s words'
  return null
}

const sentencesOf = (text: string): string[] => text.match(/[^.!?]+(?:[.!?](?=\S)[^.!?]*)*[.!?]*\s*/g) ?? []

/** The text without the sentences we have no source for. */
export function keepKnown(text: string, known: Known, removed: string[], allow?: ReadonlySet<string>): string {
  const kept: string[] = []
  for (const s of sentencesOf(text)) {
    const why = unsourced(s, known, allow)
    if (why) removed.push(s.trim())
    else kept.push(s)
  }
  return kept.join('').trim()
}

export interface CheckedPages {
  pages: SitePage[]
  /** What was taken off because nobody told us. */
  removed: string[]
}

const PROMISE = /\b(?:within|in) (?:an?|\d+|one|two|the)\b|\b(?:today|tonight|tomorrow|right away|immediately|same day|shortly|asap|soon)\b/i

/**
 * The model's pages as the site keeps them: photos that exist, facts that have
 * a source, words that claim nothing we weren't told. A block left with
 * nothing to say goes. `photo`: a draft's photo number to the photo's id.
 */
export function checkPages(drafts: readonly DraftPage[], opts: { known: Known; name: string; photo: (ref: string | null) => string | null; hasPhone: boolean }): CheckedPages {
  const { known, name } = opts
  const removed: string[] = []
  const pages: SitePage[] = []
  // How many places there are is ours to count: "our two shops".
  const places = drafts.flatMap((p) => p.blocks.flatMap((b) => (b.type === 'places' ? b.items : [])))
  const allow = new Set(places.length ? [String(places.length)] : [])
  const keep = (t: string) => keepKnown(t, known, removed, allow)
  const heading = (t: string, fallback: string) => keep(t) || fallback

  for (const page of drafts) {
    const blocks: SiteBlock[] = []
    for (const b of page.blocks) {
      switch (b.type) {
        case 'top': {
          const button = b.button && (b.button.to === 'form' || opts.hasPhone) ? { ...b.button, label: heading(b.button.label, b.button.to === 'call' ? 'Call us' : 'Write to us') } : null
          blocks.push({ type: 'top', headline: heading(b.headline, name), sub: keep(b.sub), button, photo: opts.photo(b.photo) })
          break
        }
        case 'products': {
          const items = b.items.flatMap((i) => {
            // The thing itself must be something they told us they sell.
            const called = knownName(i.name, known)
            if (called !== i.name.trim()) removed.push(i.name)
            if (!called) return []
            const price = checkPrice(called, i.price, known)
            if (i.price && !price) removed.push(`${i.name}: ${i.price.text}`)
            return [{ name: heading(called, ''), line: keep(i.line), price, photo: opts.photo(i.photo) }].filter((x) => x.name)
          })
          if (items.length) blocks.push({ type: 'products', title: heading(b.title, 'What we do'), items })
          break
        }
        case 'about': {
          const text = keep(b.text)
          if (text) blocks.push({ type: 'about', title: heading(b.title, `About ${name}`), text, photo: opts.photo(b.photo) })
          break
        }
        case 'places': {
          const names = b.items.map((i) => i.name)
          const items = b.items.flatMap((i) => {
            const out = {
              name: i.name.trim(),
              address: checkAddress(i.address, known),
              hours: checkHours(i.name, i.hours, known, names.filter((n) => n !== i.name)),
              phone: checkPhone(i.phone, known),
            }
            for (const key of ['address', 'hours', 'phone'] as const) if (i[key]?.text && !out[key]) removed.push(`${i.name}: ${i[key]!.text}`)
            return out.address || out.hours || out.phone ? [out] : []
          })
          if (items.length) blocks.push({ type: 'places', title: heading(b.title, 'Where we are'), items })
          break
        }
        case 'questions': {
          const items = b.items.flatMap((q) => {
            const answer = keep(q.answer)
            return answer && !unsourced(q.question, known, allow) ? [{ question: q.question.trim(), answer }] : []
          })
          if (items.length) blocks.push({ type: 'questions', title: heading(b.title, 'Good to know'), items })
          break
        }
        case 'form': {
          // Never a promise of when somebody answers.
          const intro = sentencesOf(keep(b.intro)).filter((s) => !PROMISE.test(s)).join('').trim()
          blocks.push({ type: 'form', title: heading(b.title, 'Write to us'), intro, button: heading(b.button, 'Send'), messageLabel: heading(b.messageLabel, 'What do you need?'), askDate: b.askDate, dateLabel: heading(b.dateLabel, 'For which day?') })
          break
        }
      }
    }
    if (blocks.length) pages.push({ slug: page.slug, title: heading(page.title, 'Page'), description: keep(page.description) || name, blocks })
  }
  return { pages, removed: [...new Set(removed)] }
}
