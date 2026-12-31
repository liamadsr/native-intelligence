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
  /** What the owner kept of the website they had (./old/found.ts). */
  old?: string
}
const whole = (known: Known) => [known.owner, known.profile, known.old].filter(Boolean).join('\n')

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
  const have = new Set(stems(whole(known)))
  const words = name.trim().split(/\s+/)
  const strange = (w: string) => stems(w).some((s) => !have.has(s) && !PLAIN_IN_A_NAME.has(s))
  if (!words.some(strange)) return mentions(whole(known), name) ? name.trim() : ''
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
  if (known.old && plainWords(known.old).includes(q)) return { from: 'old', quote: quote.trim() }
  return null
}

/** Where one thing ends and the next begins in "Market bunch 38, peonies 54 and weekly from 45". */
const clauses = (text: string): string[] => plainWords(text).split(/[,;\n]|\.\s|\.$|\band\b|\bplus\b(?=\s+[a-z])/).map((c) => c.trim()).filter(Boolean)

type Draft = { text: string; quote: string } | null

const wordsIn = (text: string): string[] => plainWords(text).replace(/\d+(?:\.\d+)?(?:am|pm)?/g, ' ').match(/\p{L}[\p{L}']*/gu) ?? []
/** Whether every word of a short fact is one of `free`, or one the quote has: "$38, best price in town" isn't a price. */
const onlyWords = (text: string, quote: string, free: ReadonlySet<string>): boolean => {
  const have = new Set([...wordsIn(quote), ...stems(quote)])
  return wordsIn(text).every((w) => free.has(w) || have.has(w) || (stems(w)[0] !== undefined && have.has(stems(w)[0])))
}
const PRICE_WORDS = new Set(['from', 'about', 'around', 'up', 'to', 'plus', 'a', 'an', 'the', 'per', 'each', 'and', 'or', 'dollar', 'dollars'])
const HOUR_WORDS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'to', 'through', 'thru', 'until', 'till', 'and', 'from', 'open', 'closed', 'every', 'day', 'daily', 'days', 'a', 'week', 'am', 'pm'])
/** Money of another country is only what the owner wrote. */
const sameMoney = (text: string, quote: string): boolean =>
  ([[/€|\beuros?\b/, /€|\beur(?:os?)?\b/], [/£|\bpounds?\b/, /£|\b(?:gbp|pounds?|quid)\b/]] as const).every(([in_, said]) => in_.test(plainWords(text)) === said.test(plainWords(quote)))

const fact = (draft: NonNullable<Draft>, source: FactSource): Fact => ({ text: draft.text.trim(), source })
const allIn = (part: readonly string[], whole: readonly string[]) => part.every((p) => whole.includes(p))

/** "from 45" as a customer reads it: "from $45". A bare number is dollars; euros and pounds always say so (sameMoney). */
const asMoney = (text: string): string => (/[$€£%]|\b(?:dollars?|euros?|eur|pounds?|quid|gbp|cents?)\b/i.test(text) ? text : text.replace(/\d/, '$$$&'))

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
  if (!onlyWords(draft.text, clause, PRICE_WORDS) || !sameMoney(draft.text, draft.quote)) return null
  const text = plainWords(draft.text)
  if (soft && !/\b(from|about|around|up to|plus)\b/.test(text)) {
    const word = soft.startsWith('start') ? 'from' : soft
    return fact({ ...draft, text: asMoney(`${word} ${draft.text.trim()}`) }, source)
  }
  if (!soft && /\bfrom\b/.test(text)) return fact({ ...draft, text: asMoney(draft.text.replace(/^\s*from\s+/i, '')) }, source)
  return fact({ ...draft, text: asMoney(draft.text) }, source)
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
interface Opening {
  days: Set<string>
  times: string[]
  closed: boolean
}
/** "Mon-Fri 9-5, Sat 10-2, closed Sunday": which times go with which days. */
function openings(text: string): Opening[] {
  const out: Opening[] = []
  let now: Opening | null = null
  const whole = (o: Opening) => o.days.size > 0 && (o.closed || o.times.length > 0)
  for (const part of plainWords(text).split(/[,;\n]|\.\s|\band\b|\bbut\b/)) {
    const days = new Set<string>()
    for (const m of part.matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)\b(?:\s*(?:-|to|through|thru|until|till)\s*(mon|tue|wed|thu|fri|sat|sun)\b)?/g)) {
      const [from, to] = [WEEK.indexOf(m[1]), WEEK.indexOf(m[2] ?? m[1])]
      for (let i = from; ; i = (i + 1) % 7) {
        days.add(WEEK[i])
        if (i === to) break
      }
    }
    if (/\b(?:every day|daily|(?:7|seven) days|all week)\b|\b24\s?\/\s?7\b|\bday and night\b/.test(part)) WEEK.forEach((d) => days.add(d))
    if (/\bweekdays?\b/.test(part)) WEEK.slice(0, 5).forEach((d) => days.add(d))
    if (/\bweekends?\b/.test(part)) WEEK.slice(5).forEach((d) => days.add(d))
    const next: Opening = { days, times: numbersIn(part), closed: /\b(?:closed|not open)\b/.test(part) }
    if (!days.size && !next.times.length && !next.closed) continue
    // A day alone after "closed Monday" is closed too; anything else starts anew once the one before is whole.
    const joins: boolean = !!now && (!whole(now) ? !(now.closed && next.times.length) && !(next.closed && now.times.length) : now.closed && days.size > 0 && !next.times.length)
    if (now && joins) {
      days.forEach((d) => now!.days.add(d))
      now.times.push(...next.times)
      now.closed ||= next.closed
    } else out.push((now = next))
  }
  return out
}
/** Whether each opening in `text` is one the quote gives: those times on those days, and no day it says is closed. */
function sameOpenings(text: string, quote: string): boolean {
  const said = openings(quote)
  const shut = new Set(said.filter((o) => o.closed).flatMap((o) => [...o.days]))
  // "7pm" isn't "7am".
  const other = [...plainWords(text).matchAll(/\b(\d{1,2}(?::\d{2})?)(am|pm)\b/g)].some((m) => new RegExp(`(?<![\\d:])${m[1]}${m[2] === 'am' ? 'pm' : 'am'}\\b`).test(plainWords(quote)) && !plainWords(quote).includes(m[0]))
  return !other && openings(text).every((o) => (o.closed ? [...o.days].every((d) => shut.has(d)) : ![...o.days].some((d) => shut.has(d)) && said.some((q) => !q.closed && allIn(o.times, q.times) && [...o.days].every((d) => q.days.has(d)))))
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
  const ok = !!openings(text).length && parts.some((p) => onlyWords(text, p, HOUR_WORDS) && sameOpenings(text, p))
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

const NO = /\b(?:no|not|never|nor|neither|without|cannot|\w+n't)\b/
/** What was said and whether it was said not to be so. "Not licensed, bonded or insured" is a no to all three. */
function saidWithNo(text: string): Array<{ text: string; no: boolean }> {
  let before = false
  return plainWords(text).split(/([,;\n]|\.\s|\.$|[!?]\s|\band\b|\bbut\b)/).reduce<Array<{ text: string; no: boolean }>>((out, part, i) => {
    if (i % 2) {
      // Only a list carries its "not" on.
      if (part !== ',' && part !== 'and') before = false
      return out
    }
    const clause = part.trim()
    if (!clause) return out
    const goesOn = before && clause.split(' ').length <= 3 && !/\b(?:we|i|our|my|you|it|is|are|they)\b/.test(clause)
    before = NO.test(clause) || goesOn
    return [...out, { text: clause, no: before }]
  }, [])
}

const stem = (s: string) => s.replace(/[- ]/g, '').replace(/(?:ies|ed|es|s|y|ly|ing)$/, '').slice(0, 8)

/** What a sentence says that we don't know; null when it is fine. */
export function unsourced(sentence: string, known: Known, allow: ReadonlySet<string> = new Set()): string | null {
  const facts = whole(known)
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
  const [said, says] = [saidWithNo(facts), saidWithNo(sentence)]
  for (const claim of CLAIMS) {
    const hit = text.match(claim)?.[0]
    if (!hit) continue
    if (!have.match(claim) && !squeezed.includes(stem(hit))) return hit.trim()
    // "We don't deliver" is no source for "We deliver".
    const where = said.filter((c) => claim.test(c.text) || c.text.replace(/[- ]/g, '').includes(stem(hit)))
    const no = says.find((c) => claim.test(c.text))?.no ?? false
    if (where.length && !where.some((c) => c.no === no)) return hit.trim()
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

/** A review stays only whole: the words and the name under them, as we were given them. */
function checkReview(words: string, who: string, known: Known): boolean {
  const have = plainWords(whole(known))
  const w = plainWords(words).replace(/^"|"$/g, '')
  return w.length > 5 && !!who.trim() && have.includes(`${w}" ${plainWords(who)}`)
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
              name: unsourced(i.name, known, allow) ? '' : i.name.trim(),
              address: checkAddress(i.address, known),
              hours: checkHours(i.name, i.hours, known, names.filter((n) => n !== i.name)),
              phone: checkPhone(i.phone, known),
            }
            for (const key of ['address', 'hours', 'phone'] as const) if (i[key]?.text && !out[key]) removed.push(`${i.name}: ${i[key]!.text}`)
            if (!out.name) removed.push(i.name)
            return out.address || out.hours || out.phone ? [{ ...out, name: out.name || out.address?.text || name }] : []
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
        case 'reviews': {
          const items = b.items.filter((r) => checkReview(r.words, r.who, known) || (removed.push(r.words), false)).map((r) => ({ words: r.words.trim().replace(/^["“]|["”]$/g, ''), who: r.who.trim() }))
          if (items.length) blocks.push({ type: 'reviews', title: unsourced(b.title, known, allow) ? 'What people say' : b.title.trim() || 'What people say', items })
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
