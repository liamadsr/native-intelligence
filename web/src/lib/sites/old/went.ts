/** Where an old website's words went on the new one: what the owner sees beside it, and what was left out. Worked out from the words themselves. Pure. */
import type { SiteBlock, SiteContent } from '../types'
import type { OldFound, OldPage } from './types'

const words = (s: string) => new Set((s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((w) => w.replace(/(?:ies|es|s)$/, '')))
const share = (of: Set<string>, among: Set<string>) => (of.size ? [...of].filter((w) => among.has(w)).length / of.size : 0)

function textOf(b: SiteBlock): string {
  switch (b.type) {
    case 'top': return `${b.headline} ${b.sub}`
    case 'products': return [b.title, ...b.items.flatMap((i) => [i.name, i.line, i.price?.text ?? ''])].join(' ')
    case 'about': return `${b.title} ${b.text}`
    case 'places': return [b.title, ...b.items.flatMap((i) => [i.name, i.address?.text ?? '', i.hours?.text ?? '', i.phone?.text ?? ''])].join(' ')
    case 'questions': return [b.title, ...b.items.flatMap((i) => [i.question, i.answer])].join(' ')
    case 'reviews': return [b.title, ...b.items.flatMap((r) => [r.words, r.who])].join(' ')
    case 'form': return ''
  }
}
export interface WentRow {
  /** The old page. */
  title: string
  url: string
  /** Where it is now: a page's name, its address here and the heading its words stand under; null when nothing of it came over. */
  to: { title: string; slug: string; part: string | null } | null
}
export interface Went {
  rows: WentRow[]
  /** For each new page, the old one most like it: the two stand side by side. */
  beside: Record<string, string>
  /** What the owner's old website said that the new one doesn't, a few words of each. */
  cut: string[]
}

export function whereItWent(content: SiteContent, pages: ReadonlyArray<Pick<OldPage, 'title' | 'url' | 'data' | 'kind'>>, found: OldFound | null): Went {
  const read = pages.filter((p) => p.data && p.kind !== 'post')
  const front = read[0]
  // Words on most of its pages (a menu, an address at the bottom) say nothing about one of them.
  const often = new Map<string, number>()
  const olds = read.map((p) => ({ p, words: words(p.data!.lines.join(' ')) }))
  for (const o of olds) for (const w of o.words) often.set(w, (often.get(w) ?? 0) + 1)
  const own = (set: Set<string>) => new Set([...set].filter((w) => read.length < 3 || often.get(w)! <= read.length / 2))
  const news = content.pages.map((n) => ({ page: n, words: words(`${n.title} ${n.blocks.map(textOf).join(' ')}`) }))
  const rows = olds.map(({ p, words: w }): WentRow => {
    const mine = own(w)
    const best = news.map((n) => ({ n, score: [...mine].filter((x) => n.words.has(x)).length })).sort((a, b) => b.score - a.score)[0]
    const page = p === front ? news[0] : best && best.score >= 4 && best.score >= mine.size * 0.08 ? best.n : null
    const parts = (page?.page.blocks ?? []).flatMap((b) => ('title' in b && b.type !== 'form' ? [{ title: b.title, score: [...mine].filter((x) => words(textOf(b)).has(x)).length }] : []))
    const part = parts.sort((a, b) => b.score - a.score)[0]
    return { title: p === front ? 'Front page' : p.title, url: p.url, to: page ? { title: page.page.slug ? page.page.title : 'Front page', slug: page.page.slug, part: p !== front && part && part.score > 1 ? part.title : null } : null }
  })
  const beside: Record<string, string> = {}
  for (const n of news) {
    const best = olds.map((o) => ({ o, score: share(own(o.words), n.words) })).sort((a, b) => b.score - a.score)[0]
    const to = n.page.slug === '' ? front : best && best.score > 0 ? best.o.p : front
    if (to) beside[n.page.slug] = to.url
  }
  const all = new Set(news.flatMap((n) => [...n.words]))
  const cut = (found?.items ?? []).flatMap((i) => {
    if (i.kind === 'links') return i.on ? [] : [i.title]
    if (!i.on) return [i.title]
    return i.sayings.flatMap((s) => s.words.split(/(?<=[.!?])\s+/)).filter((x) => words(x).size > 3 && share(words(x), all) < 0.5)
  })
  return { rows, beside, cut: cut.map((c) => (c.length > 160 ? `${c.slice(0, 157).replace(/\s+\S*$/, '')}…` : c)).slice(0, 12) }
}
