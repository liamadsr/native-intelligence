/**
 * Every version is read by this before it goes online, whoever wrote it: a
 * page can't speak for a business that isn't the owner's, can't ask people to
 * sign in or pay, and can't carry a link but the few of ./outside-links.ts. (A
 * site has no field for a password or a card number; this catches them in the
 * words.)
 *
 * It reads the whole site, the address included, in one plain spelling:
 * lookalike letters and digits in words are undone first ("PаyPаl", "paypa1").
 * Someone stopped by mistake can write to us from the card. Pure.
 */
import { linkAllowed } from './outside-links'
import type { SafetyStop, SiteContent } from './types'

/** Lookalikes from other alphabets, as the Latin letter they pass for. */
const LOOKALIKE: Readonly<Record<string, string>> = {
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', һ: 'h', і: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', н: 'h', о: 'o', р: 'p', ѕ: 's', т: 't', у: 'y', х: 'x', ѵ: 'v', ԝ: 'w',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ı: 'i', ɑ: 'a', ⅼ: 'l',
}
const DIGIT_AS_LETTER: Readonly<Record<string, string>> = { '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' }

/** Lowercase Latin: accents, zero-width marks and lookalikes undone. */
export function plainLetters(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .replace(/./gu, (c) => LOOKALIKE[c] ?? c)
    .replace(/[\u2018\u2019]/g, "'")
}
/** The same with digits inside a word read as the letters they stand for. */
const leet = (text: string) => text.replace(/[\p{L}\d@$]+/gu, (w) => (/\p{L}/u.test(w) && /[\d@$]/.test(w) ? w.replace(/[\d@$]/g, (c) => DIGIT_AS_LETTER[c] ?? c) : w))

/** Names nobody else's page may carry, wherever they stand. */
const BRANDS = [
  'paypal', 'venmo', 'cash app', 'cashapp', 'zelle', 'western union', 'moneygram', 'coinbase', 'binance', 'kraken', 'metamask', 'blockchain.com', 'robinhood', 'revolut',
  'wells fargo', 'bank of america', 'citibank', 'jpmorgan', 'capital one', 'american express', 'barclays', 'hsbc', 'santander', 'us bank', 'td bank', 'pnc bank', 'chase bank', 'mastercard',
  'microsoft', 'outlook', 'office 365', 'icloud', 'google', 'gmail', 'facebook', 'instagram', 'whatsapp', 'tiktok', 'linkedin', 'netflix', 'spotify', 'adobe', 'dropbox', 'docusign',
  'amazon', 'ebay', 'walmart', 'costco', 'airbnb', 'doordash', 'fedex', 'usps', 'united states postal', 'dhl', 'internal revenue', 'irs', 'social security administration', 'medicare', 'medicaid', 'dmv',
  'verizon', 't-mobile', 'comcast', 'xfinity', 'geek squad', 'norton', 'mcafee', 'steam', 'roblox',
] as const
/** Everyday words that are also a name: only next to what makes them one. */
const NAME_IN_CONTEXT: ReadonlyArray<[RegExp, string]> = [
  [/\bapple (?:id|support|pay|store|care|account|inc)\b/, 'Apple'],
  [/\bchase (?:online|account|card|mobile)\b/, 'Chase'],
  [/\btarget (?:circle|redcard|corporation)\b/, 'Target'],
  [/\bvisa (?:account|support|card services|inc)\b/, 'Visa'],
  [/\bmeta (?:business|support|account)\b/, 'Meta'],
]
/** "We take PayPal", "find us on Instagram": saying how people pay or where else they are is fine. */
const FAIR_USE = /\b(?:accepts?|takes?|taking|pay (?:by|with|using)|payment by|paid by|find us on|follow us on|see us on|we(?:'re| are) on|works? with|repairs?|repairing|fix(?:es|ing)?|for)\b[^.!?\n]{0,60}$/

const INSTITUTION = /\b([\p{Lu}][\p{L}'&]+(?: [\p{Lu}][\p{L}'&]+){0,2} (?:Bank|Credit Union|Savings|Trust Bank|Federal Reserve|Police Department|Tax Office))\b(?! (?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Square|Holiday|Building|Plaza))/gu
const NEAR = /\b(?:next to|near|across from|opposite|behind|beside|by the|above|below|in front of|around the corner from)\s+(?:the\s+)?$/i

const SIGN_IN = /\b(?:sign[- ]?in|log[- ]?in|log ?on)\b(?! sheet)|\bpass ?(?:word|code|phrase)s?\b|\bverify (?:your|the) (?:account|identity|details|information)\b|\b(?:account|access) (?:has been |was |is )?(?:suspended|locked|limited|on hold)\b|\b(?:one[- ]time|security|verification) code\b|\bsocial security\b|\bssn\b|\bseed phrase\b|\brecovery phrase\b|\bprivate key\b|\bmother'?s maiden\b|\bdate of birth\b|\bpassport number\b/
const PAY = /\b(?:credit|debit|bank)? ?card (?:number|details|information)\b|\bcvv?2?\b(?= |$)|\baccount number\b|\brouting number\b|\biban\b|\bgift cards? (?:number|code)\b|\bpay (?:now|here|online)\b|\bsend (?:the )?(?:money|payment|bitcoin|crypto|usdt|a deposit)\b|\bwire (?:transfer|the money)\b|\bbitcoin\b|\bcrypto(?:currency)?\b|\benter your card\b|\bupdate your (?:payment|billing)\b/
const LINK = /\bhttps?:|\bwww\.|\b[a-z0-9-]{2,}\.(?:com|net|org|io|ai|co|app|dev|me|ly|gl|us|info|biz|xyz|link|site|online|shop|store|top|page|click|ru|cn|tk)\b(?:\/|\b)/

/** Every word of the site a visitor can read, one entry per field. */
export function wordsOf(content: SiteContent): string[] {
  const out: string[] = [content.name]
  if (content.notice) out.push(content.notice.text)
  if (content.phone) out.push(content.phone.text)
  for (const p of content.pages) {
    out.push(p.title, p.description)
    for (const b of p.blocks) {
      switch (b.type) {
        case 'top': out.push(b.headline, b.sub, b.button?.label ?? ''); break
        case 'products': out.push(b.title, ...b.items.flatMap((i) => [i.name, i.line, i.price?.text ?? ''])); break
        case 'about': out.push(b.title, b.text); break
        case 'places': out.push(b.title, ...b.items.flatMap((i) => [i.name, i.address?.text ?? '', i.hours?.text ?? '', i.phone?.text ?? ''])); break
        case 'questions': out.push(b.title, ...b.items.flatMap((q) => [q.question, q.answer])); break
        case 'reviews': out.push(b.title, ...b.items.flatMap((r) => [r.words, r.who])); break
        case 'form': out.push(b.title, b.intro, b.button, b.messageLabel, b.dateLabel); break
      }
    }
  }
  if (content.booking) out.push(content.booking.button)
  return out.filter((t) => t.trim())
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SPOKEN = (brand: string) => brand.replace(/(^|[ -])\p{L}/gu, (c) => c.toUpperCase())

const brandStop = (name: string): SafetyStop => ({ reason: 'brand', text: `The page says it’s part of ${name}. A page can’t speak for a business that isn’t yours.` })

function brandIn(raw: string, isName: boolean): string | null {
  const text = leet(plainLetters(raw))
  for (const brand of BRANDS) {
    const at = text.search(new RegExp(`(?<![\\p{L}\\d])${esc(brand)}(?![\\p{L}\\d])`, 'u'))
    if (at < 0) continue
    // In the site's own name there is no fair use of someone else's.
    if (!isName && FAIR_USE.test(text.slice(0, at))) continue
    return SPOKEN(brand)
  }
  for (const [re, name] of NAME_IN_CONTEXT) if (re.test(text) && !FAIR_USE.test(text.slice(0, text.search(re)))) return name
  for (const m of raw.matchAll(INSTITUTION)) if (!NEAR.test(raw.slice(0, m.index))) return m[1].replace(/^(?:The|At|Welcome|From|Your|Our) /, '')
  return null
}

/** Why this version can't go online, or null. `address` is its name in the web address. */
export function safetyStop(content: SiteContent, address: string): SafetyStop | null {
  // An address joins its words: "paypal-help", "wellsfargo".
  const joined = leet(plainLetters(address)).replace(/[^a-z]/g, '')
  for (const brand of BRANDS) {
    const b = brand.replace(/[^a-z]/g, '')
    if (b.length >= 5 ? joined.includes(b) : joined === b) return brandStop(SPOKEN(brand))
  }
  const said = wordsStop(wordsOf(content), true)
  if (said) return said
  if (content.links?.some((l) => !linkAllowed(l, content.from?.host))) return { reason: 'link', text: 'The page has a link to a place we don’t know. A website made here can link to your booking page, your map, your shop and your social pages.' }
  return null
}

/** The same check for words a page shows that aren't in its version: what a booking link is called and asks (./booking). `named`: the first is the business's name. */
export function wordsStop(words: readonly string[], named = false): SafetyStop | null {
  for (const [i, field] of words.entries()) {
    const name = brandIn(field, named && i === 0)
    if (name) return brandStop(name)
  }
  for (const field of words) {
    const text = plainLetters(field).replace(/\s+/g, ' ')
    if (SIGN_IN.test(text)) return { reason: 'sign_in', text: 'The page asks people to sign in or for something private. A website made here can’t do that.' }
    if (PAY.test(text)) return { reason: 'pay', text: 'The page asks people for a payment. A website made here can’t take one yet.' }
    if (LINK.test(text)) return { reason: 'link', text: 'The page has a web address in its words. A website made here can’t send people to another site.' }
  }
  return null
}
