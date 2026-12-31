/**
 * What an old website says, sorted into what can come over. A model without
 * tools points at it (utility kind `site_read`); this keeps only what is on
 * the page word for word, compares prices and hours with what the owner told
 * us and their Google listing, and makes each mismatch a question. Links,
 * photos, the shop and the blog are found in code. Pure.
 */
import { z } from 'zod'
import type { GoogleBusinessHours } from '@/lib/seo/local/view'
import { checkAddress, checkPhone, plainWords, type Known } from '../check-facts'
import { linkOf } from '../outside-links'
import type { SiteLink } from '../types'
import type { OldAnswer, OldFound, OldItem, OldLeft, OldPage, OldPhoto, OldQuestion, OldSaying } from './types'

const page = z.number().int().describe('The number of the page it is on')
const copied = (max: number, what: string) => z.string().max(max).describe(`${what}. Copied exactly from the page`)
const Said = z.object({ text: copied(200, 'As the page has it') }).nullable()

/** What the reading model fills in. */
export const OldDraft = z.object({
  name: z.string().max(80).nullable().describe('The name of the business, as the website writes it'),
  words: z
    .array(
      z.object({
        page,
        title: z.string().max(60).describe('What it is about, in a few plain words, such as "How the shop started"'),
        words: copied(1200, 'The sentences, whole and in order'),
        empty: z.boolean().describe('true when it says nothing about the business, such as "Welcome to our website!"'),
      }),
    )
    .max(24),
  questions: z.array(z.object({ page, question: copied(200, 'The question'), answer: copied(700, 'Its answer') })).max(30),
  reviews: z.array(z.object({ page, words: copied(700, 'What the customer wrote, all of it'), who: copied(60, 'The name under it') })).max(12),
  prices: z.array(z.object({ page, name: copied(80, 'What it is'), price: copied(40, 'The price, with every word that belongs to it, such as "From $45.00"') })).max(60),
  places: z.array(z.object({ page, name: z.string().max(60).describe('The place, such as its street or town'), address: Said, hours: Said, phone: Said })).max(6),
})
export type OldDraft = z.infer<typeof OldDraft>

const bare = (line: string) => line.replace(/^# /, '')
const flat = (s: string) => plainWords(s).replace(/\s+/g, ' ')

interface Read {
  n: number
  title: string
  /** The page's words as one text, and line by line, spelled one way. */
  text: string
  lines: string[]
}
const nameIn = (all: readonly Read[], name: string) => all.some((r) => has(r, name) || flat(r.title).includes(flat(name)))
const readOf = (p: OldPage): Read => ({ n: p.n, title: p.title, text: flat((p.data?.lines ?? []).map(bare).join(' ')), lines: (p.data?.lines ?? []).map((l) => flat(bare(l))) })

/** Whether the page has these words, whatever it breaks lines on. */
const has = (r: Read | null | undefined, words: string): boolean => !!r && flat(words).length > 1 && r.text.includes(flat(words))
/** Whether two things stand together: on one line, or within three of each other. */
function together(r: Read, a: string, b: string): boolean {
  const [x, y] = [flat(a), flat(b)]
  return r.lines.some((l, i) => l.includes(x) && r.lines.slice(Math.max(0, i - 3), i + 4).join(' ').includes(y))
}

const list = (all: readonly string[], max = 3): string => {
  const names = [...new Set(all)]
  if (names.length <= max) return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const many = (n: number, one: string, more: string) => `${n < NUMBERS.length ? NUMBERS[n].replace(/^./, (c) => c.toUpperCase()) : n} ${n === 1 ? one : more}`
const short = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, '')}…`)
const amount = (s: string): number | null => {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(s)
  return m ? Number(m[0].replace(/,/g, '')) : null
}
const shortPrice = (s: string) => s.trim().replace(/\.00\b/g, '')

/** What is priced in the owner's own words: "Market bunch 38, peonies 54". */
function pricedBy(known: Known, name: string): { text: string; says: string } | null {
  const words = (flat(name).match(/\p{L}{3,}/gu) ?? []).filter((w) => !['the', 'and', 'our', 'with', 'for'].includes(w))
  if (!words.length) return null
  // The newest is right when two differ.
  for (const clause of `${known.profile}\n${known.owner}`.split(/[,;\n]|\.\s/).reverse()) {
    const c = flat(clause)
    if (!words.every((w) => c.includes(w.replace(/s$/, '')))) continue
    const m = /(\$\s?)?(\d[\d,]*(?:\.\d+)?)(?!\s*(?:am|pm|:|%|years?|stems?|minutes?|hours?|days?))/.exec(c)
    if (m) return { text: `$${m[2].replace(/\.00$/, '')}`, says: clause.trim() }
  }
  return null
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
const minutes = (h: string, m: string | undefined, half: string | undefined, end: boolean): number => {
  const n = Number(h) % 24
  if (half) return ((n % 12) + (half === 'pm' ? 12 : 0)) * 60 + Number(m ?? 0)
  // "8 to 6": a shop closes in the afternoon.
  return (end && n <= 8 ? n + 12 : n) * 60 + Number(m ?? 0)
}
/** "Mon-Sat 8-6, Sunday closed" as each day's minutes; a day it doesn't name is left out. Null when it can't be read for sure. */
export function weekOf(text: string): Map<string, string> | null {
  const out = new Map<string, string>()
  let waiting: string[] = []
  for (const part of flat(text).split(/[,;|/]|\band\b(?=\s*(?:mon|tue|wed|thu|fri|sat|sun|closed))/)) {
    const days: string[] = []
    if (/\b(?:every day|daily|7 days)\b/.test(part)) days.push(...DAYS)
    for (const m of part.matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)\b(?:\s*(?:-|to|through|until)\s*(mon|tue|wed|thu|fri|sat|sun)\b)?/g)) {
      const [from, to] = [m[1], m[2] ?? m[1]].map((d) => DAYS.findIndex((x) => x.startsWith(d)))
      for (let i = from; ; i = (i + 1) % 7) {
        days.push(DAYS[i])
        if (i === to) break
      }
    }
    const span = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to|until|till)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(part)
    const said = /\bclosed\b/.test(part) ? 'closed' : span ? `${minutes(span[1], span[2], span[3], false)}-${minutes(span[4], span[5], span[6], true)}` : null
    waiting.push(...days)
    if (!said) continue
    if (!waiting.length) return null
    for (const d of waiting) out.set(d, said)
    waiting = []
  }
  return out.size && !waiting.length ? out : null
}
const clock = (min: number) => `${((Math.floor(min / 60) + 11) % 12) + 1}${min % 60 ? `:${String(min % 60).padStart(2, '0')}` : ''}`
const spoken = (v: string) => (v === 'closed' ? 'Closed' : v.split('-').map((m) => clock(Number(m))).join(' to '))
const Day = (d: string) => d.replace(/^./, (c) => c.toUpperCase())

/** A week in one line: "Elm Street: Monday to Saturday 8 to 6, Sunday closed". */
function weekLine(place: string, week: Readonly<Record<string, string>>): string {
  const runs: Array<{ from: number; to: number; v: string }> = []
  DAYS.forEach((d, i) => {
    const last = runs[runs.length - 1]
    if (!week[d]) return
    if (last?.v === week[d] && last.to === i - 1) last.to = i
    else runs.push({ from: i, to: i, v: week[d] })
  })
  return `${place}: ${runs.map((r) => `${Day(DAYS[r.from])}${r.to > r.from ? ` to ${Day(DAYS[r.to])}` : ''} ${r.v === 'closed' ? 'closed' : spoken(r.v)}`).join(', ')}`
}

export interface GoogleListing {
  address: string | null
  phone: string | null
  hours: GoogleBusinessHours[] | null
}
const googleWeek = (hours: readonly GoogleBusinessHours[]) =>
  new Map(hours.filter((h) => h.spans.length <= 1).map((h) => [h.day.toLowerCase(), h.spans[0] ? h.spans[0].split('-').map((t) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1] ?? 0)).join('-') : 'closed']))

/** Days on which the website and the Google listing don't agree, those with the same answer together. */
function hoursQuestions(place: string, words: string, saying: string, listing: GoogleListing | null): OldQuestion[] {
  const [site, google] = [weekOf(words), listing?.hours ? googleWeek(listing.hours) : null]
  if (!site || !google) return []
  const groups = new Map<string, string[]>()
  for (const d of DAYS) {
    const [a, b] = [site.get(d) ?? 'closed', google.get(d)]
    if (b && a !== b) groups.set(`${a}|${b}`, [...(groups.get(`${a}|${b}`) ?? []), d])
  }
  return [...groups].slice(0, 3).map(([key, days]) => {
    const [a, b] = key.split('|')
    const on = list(days.map((d) => `${Day(d)}s`), 7)
    const google = Object.fromEntries(days.map((d) => [d, b]))
    const week = { place, site: Object.fromEntries(site), google }
    return {
      id: `h-${saying}-${days[0]}`, title: `${place} on ${on}`, saying, pick: 0, week,
      line: `The website says ${spoken(a).toLowerCase()}. Your Google listing says ${spoken(b).toLowerCase()}.`,
      options: [{ text: spoken(a), from: 'site', says: weekLine(place, week.site) }, { text: spoken(b), from: 'google', says: weekLine(place, { ...week.site, ...google }) }],
    }
  })
}

export interface FoundArgs {
  drafts: readonly OldDraft[]
  pages: readonly OldPage[]
  known: Known
  listing: GoogleListing | null
  photos: readonly OldPhoto[]
  now: number
}

const SOCIAL_NAMES = (links: readonly SiteLink[]) => list(links.filter((l) => l.kind === 'social').map((l) => l.label), 4)

export function foundFrom({ drafts, pages, known, listing, photos, now }: FoundArgs): OldFound {
  const read = new Map(pages.filter((p) => p.data).map((p) => [p.n, readOf(p)]))
  /** The page a draft names, or whichever one has the words: a wrong number is no reason to lose them. */
  const on = (n: number, words: string): Read | null => {
    const named = read.get(n)
    if (named && has(named, words)) return named
    return [...read.values()].find((r) => has(r, words)) ?? null
  }
  const items: OldItem[] = []
  const questions: OldQuestion[] = []
  const all = <K extends 'words' | 'questions' | 'reviews' | 'prices' | 'places'>(k: K) => drafts.flatMap((d) => d[k] as OldDraft[K][number][])
  const once = new Set<string>()
  const first = (key: string) => !once.has(key) && !!once.add(key)
  let n = 0
  const say = (about: string, words: string, r: Read): OldSaying => ({ id: `s${++n}`, about, words: words.trim(), page: r.n })
  const where = (ns: readonly number[]) => {
    const names = [...new Set(ns)].map((x) => read.get(x)!.title)
    return names.length > 2 ? `${many(names.length, 'page', 'pages')}` : list(names)
  }

  for (const w of all('words')) {
    const r = on(w.page, w.words)
    if (!r || !first(`w${flat(w.words)}`)) continue
    const text = w.words.trim()
    items.push(
      w.empty
        ? { id: `i${items.length + 1}`, kind: 'words', title: `“${short(text, 60)}”`, line: 'Your agent would leave this out', where: r.title, on: false, sayings: [say(w.title, text, r)] }
        : { id: `i${items.length + 1}`, kind: 'words', title: short(w.title.trim() || r.title, 60), line: `“${short(text, 90)}”`, where: r.title, on: true, sayings: [say(w.title, text, r)] },
    )
  }
  const asked = all('questions').flatMap((q) => {
    const r = on(q.page, q.question)
    return r && has(r, q.answer) && first(`q${flat(q.question)}`) ? [{ q, r }] : []
  })
  if (asked.length)
    items.push({ id: `i${items.length + 1}`, kind: 'questions', title: `${many(asked.length, 'question people ask', 'questions people ask')}`, line: short(list(asked.map(({ q }) => q.question.trim()), 2), 110), where: where(asked.map(({ r }) => r.n)), on: true, sayings: asked.map(({ q, r }) => say(q.question.trim(), `${q.question.trim()} ${q.answer.trim()}`, r)) })
  const praise = all('reviews').flatMap((v) => {
    const r = on(v.page, v.words)
    return r && v.who.trim() && together(r, v.words, v.who) && first(`r${flat(v.words)}`) ? [{ v, r }] : []
  })
  if (praise.length)
    items.push({ id: `i${items.length + 1}`, kind: 'reviews', title: many(praise.length, 'review', 'reviews'), line: `Word for word, with the ${praise.length === 1 ? 'name as it is' : 'names as they are'} there`, where: where(praise.map(({ r }) => r.n)), on: true, sayings: [], reviews: praise.map(({ v, r }) => ({ words: v.words.trim().replace(/^["“]|["”]$/g, ''), who: v.who.replace(/^[-–—\s]+/, '').trim(), page: r.n })) })

  // Prices: one line, each compared with what the owner told us and with the other pages.
  const prices: Array<{ saying: OldSaying; text: string }> = []
  for (const p of all('prices')) {
    const r = on(p.page, p.name)
    if (!r || !/\d/.test(p.price) || !together(r, p.name, p.price)) continue
    const same = prices.find((x) => flat(x.saying.about) === flat(p.name))
    if (same) {
      if (amount(same.text) !== amount(p.price) && !questions.some((q) => q.saying === same.saying.id))
        questions.push({ id: `p-${same.saying.id}`, title: same.saying.about, line: `${read.get(same.saying.page)!.title} says ${shortPrice(same.text)}. ${r.title} says ${shortPrice(p.price)}.`, saying: same.saying.id, pick: 0, options: [{ text: shortPrice(same.text), from: 'site', says: `${same.saying.about} ${shortPrice(same.text)}` }, { text: shortPrice(p.price), from: 'page', says: `${same.saying.about} ${shortPrice(p.price)}` }] })
      continue
    }
    const saying = say(p.name.trim(), `${p.name.trim()} ${p.price.trim()}`, r)
    prices.push({ saying, text: p.price })
    const ours = pricedBy(known, p.name)
    if (ours && amount(ours.text) !== amount(p.price))
      questions.push({ id: `p-${saying.id}`, title: saying.about, line: `You told your agent ${ours.text}. The website says ${shortPrice(p.price)}.`, saying: saying.id, pick: 0, options: [{ text: ours.text, from: 'app', says: ours.says }, { text: shortPrice(p.price), from: 'site', says: `${saying.about} ${shortPrice(p.price)}` }] })
  }
  if (prices.length) items.push({ id: `i${items.length + 1}`, kind: 'prices', title: `${prices.length} ${prices.length === 1 ? 'price' : 'prices'}`, line: short(list(prices.map((p) => `${p.saying.about} ${shortPrice(p.text).replace(/^From\b/, 'from')}`), 3), 120), where: where(prices.map((p) => p.saying.page)), on: true, sayings: prices.map((p) => p.saying) })

  // Places: each fact as the page has it.
  const places: Array<{ name: string; sayings: OldSaying[]; has: string[] }> = []
  for (const p of all('places')) {
    const facts = ([['address', p.address], ['hours', p.hours], ['phone', p.phone]] as const).flatMap(([what, f]) => {
      const r = f && on(p.page, f.text)
      if (!r) return []
      const whole: Known = { profile: f.text, owner: '' }
      if (what === 'address' && !checkAddress({ text: f.text, quote: f.text }, whole)) return []
      if (what === 'phone' && !checkPhone({ text: f.text, quote: f.text }, whole)) return []
      return first(`${what}${flat(f.text)}${flat(p.name)}`) ? [{ what, text: f.text.trim(), r }] : []
    })
    if (!facts.length) continue
    const name = p.name.trim() || facts[0].text
    const sayings = facts.map((f) => say(name, plainWords(f.text).includes(plainWords(name)) ? f.text : `${name}: ${f.text}`, f.r))
    const here = places.find((x) => flat(x.name) === flat(name))
    if (here) (here.sayings.push(...sayings), here.has.push(...facts.map((f) => f.what)))
    else places.push({ name, sayings, has: facts.map((f) => f.what) })
    facts.forEach((f, i) => {
      // One listing is one place: only the place at its address, or the only one.
      const mine = listing && (all('places').length === 1 || (listing.address && p.address && flat(listing.address).includes(flat(p.address.text).split(/[ ,]+/).slice(0, 2).join(' '))))
      if (f.what === 'hours' && mine) questions.push(...hoursQuestions(name, f.text, sayings[i].id, listing))
      if (f.what === 'phone' && mine && listing.phone && f.text.replace(/\D/g, '').slice(-10) !== listing.phone.replace(/\D/g, '').slice(-10))
        questions.push({ id: `t-${sayings[i].id}`, title: `${name}, phone`, line: `The website says ${f.text}. Your Google listing says ${listing.phone}.`, saying: sayings[i].id, pick: 0, options: [{ text: f.text, from: 'site', says: `${name}: ${f.text}` }, { text: listing.phone, from: 'google', says: `${name}: ${listing.phone}` }] })
    })
  }
  if (places.length) {
    const what = ['address', 'hours', 'phone'].filter((w) => places.some((p) => p.has.includes(w))).map((w) => (w === 'address' ? (places.length > 1 ? 'addresses' : 'address') : w === 'phone' ? (places.length > 1 ? 'phone numbers' : 'phone number') : 'hours'))
    items.push({ id: `i${items.length + 1}`, kind: 'places', title: `${places.length === 1 ? 'Your' : places.length === 2 ? 'Both' : 'All'} ${list(what)}`, line: list(places.map((p) => p.name), 4), where: where(places.flatMap((p) => p.sayings.map((s) => s.page))), on: true, sayings: places.flatMap((p) => p.sayings) })
  }

  // Links that open a place we know: a booking page, a map, their other pages.
  const links = new Map<string, { link: SiteLink; pages: number[] }>()
  for (const p of pages)
    for (const l of p.data?.links ?? []) {
      const link = linkOf(l.href, l.text)
      if (!link || link.kind === 'shop') continue
      const key = link.kind === 'social' ? link.label : link.url
      const at = links.get(key)
      if (at) at.pages.push(p.n)
      else links.set(key, { link, pages: [p.n] })
    }
  const kept = [...links.values()].slice(0, 12)
  if (kept.length) {
    const names = [SOCIAL_NAMES(kept.map((k) => k.link)), kept.some((k) => k.link.kind === 'booking') ? 'the booking page' : '', kept.some((k) => k.link.kind === 'map') ? 'the map links' : ''].filter(Boolean)
    const on = new Set(kept.flatMap((k) => k.pages))
    items.push({ id: `i${items.length + 1}`, kind: 'links', title: `Your ${list(names, 6).replace(/^the /, '')}`, line: 'They open the same places as before', where: on.size >= read.size && read.size > 1 ? 'Every page' : where([...on].filter((x) => read.has(x))), on: true, sayings: [], links: kept.map((k) => k.link) })
  }

  return {
    name: drafts.map((d) => d.name?.trim()).find((name): name is string => !!name && nameIn([...read.values()], name)) ?? null,
    items,
    questions: questions.slice(0, 12),
    photos: [...photos],
    left: leftFrom(pages),
    thin: pages.filter((p) => p.state === 'thin').map((p) => p.title),
    readAt: new Date(now).toISOString(),
  }
}

/** What has no place on a website made here. */
export function leftFrom(pages: readonly OldPage[]): OldLeft[] {
  const out: OldLeft[] = []
  const shops = pages.flatMap((p) => (p.data?.links ?? []).map((l) => linkOf(l.href, l.text))).filter((l) => l?.kind === 'shop')
  const own = pages.find((p) => p.kind === 'page' && p.data?.shop && /shop|store|product|order/i.test(p.url)) ?? pages.find((p) => p.data?.shop)
  const url = shops[0]?.url ?? own?.url
  if (url) out.push({ kind: 'shop', title: 'Online checkout', line: 'People can order with the form, or your agent links to the shop you have.', url })
  const posts = pages.filter((p) => p.kind === 'post')
  if (posts.length) {
    const newest = posts.map((p) => p.data?.date ?? /\/((?:19|20)\d{2})\//.exec(p.url)?.[1] ?? '').sort().pop()
    out.push({ kind: 'blog', title: `The blog, ${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`, line: `${newest ? `The newest one is from ${newest.slice(0, 4)}. ` : ''}Your agent can save the words in Drive.` })
  }
  if (pages.some((p) => p.data?.signIn)) out.push({ kind: 'sign_in', title: 'Sign-in', line: 'A page here can’t have a password. Send people what they need by email.' })
  if (pages.some((p) => p.data?.forms)) out.push({ kind: 'form', title: 'Your old form', line: 'You get a new one that lands in Leads. What people sent before stays in the old one.' })
  return out
}

// ── What the owner kept ──────────────────────────────────────────────────────

const HOURS = /\b\d{1,2}(?::\d\d)?\s*(?:am|pm|a\.m|p\.m)\b|\b(?:open|close[sd]?|hours)\b.*\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?\b|\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?\b.*\b(?:open|close[sd]?|hours)\b/i
/** Whether words repeat an answer the owner didn't pick: that price, that phone number, or hours at all when the website's are wrong. */
function wrongSaid(found: OldFound): (words: string) => boolean {
  const prices: RegExp[] = []
  const phones: string[] = []
  let hours = false
  for (const q of found.questions) {
    if (q.week) {
      hours ||= q.options[q.pick]?.from !== 'site'
      continue
    }
    for (const o of q.options.filter((o, i) => i !== q.pick && (o.from === 'site' || o.from === 'page'))) {
      const digits = o.text.replace(/\D/g, '')
      const n = amount(o.text)
      if (digits.length >= 7 && !/[$€£]/.test(o.text)) phones.push(digits.slice(-10))
      else if (n !== null) {
        const at = String(n).replace('.', '\\.')
        prices.push(new RegExp(`(?:[$€£]|\\b(?:usd|eur|gbp)\\b)\\s?${at}(?![\\d.]*[1-9])|(?<![\\d.,])${at}(?:\\.0+)?\\s?(?:dollars?|bucks|euros?|pounds|usd|eur|gbp|[€£])`, 'i'))
      }
    }
  }
  return (words) => prices.some((p) => p.test(words)) || (hours && HOURS.test(words)) || phones.some((p) => words.replace(/\D/g, '').includes(p))
}

/** The old website's words as the writer gets them, page by page: only what has a tick, without what the owner said is wrong. */
export function oldWords(found: OldFound, pages: ReadonlyArray<Pick<OldPage, 'n' | 'title'>>): string {
  const wrong = new Map(found.questions.filter((q) => q.options[q.pick]?.from !== 'site').map((q) => [q.saying, q]))
  const says = wrongSaid(found)
  // A sentence that repeats what the owner said is wrong goes, wherever it stands; a question and its answer go together.
  const right = (words: string, whole: boolean) => (whole ? (says(words) ? '' : words) : words.split(/(?<=[.!?])\s+/).filter((x) => !says(x)).join(' '))
  const byPage = new Map<number, string[]>()
  const add = (n: number, words: string) => byPage.set(n, [...(byPage.get(n) ?? []), words])
  for (const item of found.items.filter((i) => i.on)) {
    for (const s of item.sayings) {
      if (item.kind !== 'words' && wrong.has(s.id)) continue
      const words = item.kind === 'prices' || item.kind === 'places' ? s.words : right(s.words, item.kind !== 'words')
      if (words) add(s.page, item.kind === 'words' ? `${s.about}: ${words}` : words)
    }
    for (const r of item.reviews ?? []) add(r.page, `A customer wrote: "${r.words}" ${r.who}`)
  }
  return pages.filter((p) => byPage.has(p.n)).map((p) => `Page "${p.title}"\n${byPage.get(p.n)!.join('\n')}`).join('\n\n')
}

/** What the owner's picks say where the website and the app didn't: their own words from now on. */
export function pickedWords(found: OldFound): string[] {
  const out: string[] = []
  const weeks = new Map<string, NonNullable<OldQuestion['week']>>()
  const kept = new Set(found.items.filter((i) => i.on).flatMap((i) => i.sayings.map((s) => s.id)))
  for (const q of found.questions) {
    const o: OldAnswer | undefined = q.options[q.pick]
    // About something they took out: it says nothing any more.
    if (!o || !kept.has(q.saying)) continue
    // Several days of one place are one line.
    if (q.week) {
      if (o.from === 'google') weeks.set(q.saying, { ...q.week, site: { ...(weeks.get(q.saying) ?? q.week).site, ...q.week.google } })
    } else if (o.from === 'google' || o.from === 'page' || (o.from === 'site' && q.options.some((x) => x.from === 'app'))) out.push(o.says)
  }
  return [...out, ...[...weeks.values()].map((w) => weekLine(w.place, w.site))]
}

export const oldLinks = (found: OldFound): SiteLink[] => [
  ...found.items.filter((i) => i.on).flatMap((i) => i.links ?? []),
  ...found.left.flatMap((l) => (l.kind === 'shop' && l.done && l.url ? [{ kind: 'shop' as const, label: 'Shop online', url: l.url }] : [])),
]

/** What a page has, in a few words, for the list while it reads. */
export function pageLine(p: Pick<OldPage, 'data' | 'state' | 'kind'>): string {
  if (p.state === 'failed') return 'Didn’t open'
  if (p.state === 'thin') return 'Mostly pictures'
  if (!p.data) return ''
  const text = p.data.lines.join('\n')
  const prices = new Set(text.match(/[$€£]\s?\d[\d,.]*/g) ?? []).size
  const parts = [p.data.images.length ? `${p.data.images.length} ${p.data.images.length === 1 ? 'photo' : 'photos'}` : '', prices ? `${prices} ${prices === 1 ? 'price' : 'prices'}` : ''].filter(Boolean)
  if (parts.length) return parts.join(', ')
  const asked = p.data.lines.filter((l) => l.trim().endsWith('?')).length
  if (asked > 1) return `${asked} questions`
  const heading = p.data.lines.filter((l) => l.startsWith('# '))[1] ?? p.data.lines.find((l) => l.startsWith('# '))
  return heading ? short(heading.slice(2), 40) : ''
}
