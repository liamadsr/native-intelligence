/**
 * What a fix will change, page by page, decided before any code is touched:
 * the live pages are read again, the words are written from them, and each
 * place gets its "now" and "new". The coding run (./brief.ts) only puts them
 * in. A place that is already mended is left out; one that can't be decided
 * is left out with why.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import type { CrawledPageResult } from '../audit/types'
import { TRAINING_BOTS, readerName } from '../audit/reader-names'
import { goneFrom, opens, type LiveReader } from './live'
import { pageName, pathOf } from './page-name'
import type { FixKind, FixPage } from './types'
import { writeWords, type Choice, type WordsAsk, type WordsDeps, type WordsTask } from './words'

/** Pages one fix touches at most: what a person can look through. The rest stay on the list for the next one. */
export const PAGES_PER_FIX = 20

const TASK: Partial<Record<FixKind, WordsTask>> = {
  'missing-title': 'title',
  'duplicate-title': 'title',
  'title-too-long': 'title',
  'title-too-short': 'title',
  'missing-meta-description': 'description',
  'duplicate-meta-description': 'description',
  'meta-description-too-long': 'description',
  'meta-description-too-short': 'description',
  'missing-h1': 'heading',
  'broken-internal-link': 'link',
  'redirect-loop': 'link',
  'orphan-page': 'link_from',
  'deep-page': 'link_from',
  'no-outgoing-links': 'link_to',
}

/** Kinds whose new text has to be in the code the run writes, word for word. */
export const WORDS_KINDS: ReadonlySet<FixKind> = new Set<FixKind>([...(Object.keys(TASK) as FixKind[]).filter((k) => !TASK[k]!.startsWith('link')), 'questions'])

/** A place as it was chosen from the audit, before its page is read again. */
export function placeholder(f: { key: string; url: string; details?: Record<string, unknown> }, name: string): FixPage {
  const target = typeof f.details?.targetUrl === 'string' ? f.details.targetUrl : undefined
  return { key: f.key, url: f.url, where: name, now: '', new: null, ...(target ? { target } : {}) }
}

export interface Planned {
  pages: FixPage[]
  /** Why places were left out, in a sentence for the person; null when none were. */
  reason: string | null
}

const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const nowOf = (task: WordsTask, page: CrawledPageResult) => (task === 'title' ? page.title : task === 'description' ? page.metaDescription : '')
const NONE: Partial<Record<WordsTask, string>> = { title: 'No title', description: 'No description', heading: 'No main heading' }

export async function planFix(
  svc: SupabaseClient,
  who: { userId: string; workspaceId: string },
  fix: { kind: FixKind; pages: readonly FixPage[] },
  site: { origin: string; visit: boolean; name: string; choices: readonly Choice[]; titles: readonly string[] },
  live: LiveReader,
  deps: WordsDeps = {},
): Promise<Planned> {
  const { kind } = fix
  const places = fix.pages.slice(0, PAGES_PER_FIX)
  if (kind === 'questions') return { pages: [...places], reason: null }

  if (kind === 'readers' || kind === 'training') {
    const checks = await live.readers(site.origin, false)
    if (kind === 'training') {
      const letIn = places[0]?.letIn === true
      const wrong = TRAINING_BOTS.filter((b) => checks.find((c) => c.bot === b.bot)?.robotsAllowed !== letIn)
      return {
        pages: wrong.map((b) => ({ ...places[0], key: `training:${b.bot}`, where: 'robots.txt', target: b.bot, letIn, now: letIn ? 'Your robots.txt says no to companies that train AI.' : 'Your robots.txt lets companies use your pages to train AI.', new: letIn ? 'It lets them. Search tools are treated as they are today.' : 'It says no to them. Search tools are treated as they are today.' })),
        reason: null,
      }
    }
    const blocked = checks.filter((c) => c.outcome === 'robots' && readerName(c.bot))
    const names = list(blocked.map((c) => readerName(c.bot)!.search))
    const training = checks.filter((c) => TRAINING_BOTS.some((b) => b.bot === c.bot))
    const still = training.length > 0 && training.every((c) => !c.robotsAllowed)
    return {
      pages: blocked.map((c) => ({
        key: places.find((p) => p.target === c.bot)?.key ?? `readers:${c.bot}`,
        url: new URL('/robots.txt', site.origin).href,
        where: 'robots.txt',
        target: c.bot,
        letIn: true,
        now: `Your robots.txt file turns away ${names}.`,
        new: `It lets ${blocked.length === 1 ? 'it' : blocked.length === 2 ? 'both' : 'them'} in.${still ? ' Companies that collect pages to train AI are still turned away, as they are today.' : ''}`,
        was: c.robotsLines ?? undefined,
      })),
      reason: null,
    }
  }

  if (kind === 'sitemap-other-site') {
    return { pages: places.map((p) => ({ ...p, where: 'Your sitemap', now: 'It lists pages at another address.', new: `It lists your own pages, at ${new URL(site.origin).host}.`, target: site.origin })), reason: null }
  }

  const out: FixPage[] = []
  const unread: string[] = []
  const asks: Array<{ place: FixPage; page: CrawledPageResult; ask: WordsAsk }> = []
  const task = TASK[kind]
  for (const place of places) {
    let page: CrawledPageResult
    try {
      page = await live.page(place.url)
      if (kind !== 'orphan-page' && kind !== 'deep-page' && (await goneFrom(live, kind, place, { origin: site.origin, visit: false }))) continue
    } catch {
      unread.push(place.where)
      continue
    }
    const name = pageName({ url: page.url, h1: page.h1Text, title: page.title })
    if (task) {
      const link = page.links.find((l) => l.targetUrl === place.target)
      asks.push({ place: { ...place, where: name }, page, ask: { task, page, ...(task === 'link' ? { link: { words: link?.anchor ?? null, target: place.target ?? place.url } } : {}) } })
      continue
    }
    const at = (now: string, next: string, target?: string): FixPage => ({ ...place, where: name, now, new: next, ...(target ? { target } : {}) })
    if (kind === 'multiple-h1') out.push(at(`${page.h1Count} main headings`, page.h1Text ? `One: “${page.h1Text}”. The others are one size smaller.` : 'One. The others are one size smaller.'))
    else if (kind === 'heading-order-skip') out.push(at('Its headings skip a size', 'Its headings are in order. The words stay.'))
    else if (kind === 'noindex-page') out.push(at('It asks search engines not to list it', 'Search engines can list it'))
    else if (kind === 'canonicalized-page') out.push(at(`It names ${pathOf(page.canonicalUrl ?? page.headerCanonicalUrl ?? '')} as the page to list`, `It names itself, ${pathOf(page.url)}`, page.url))
    else if (kind === 'canonical-conflict') out.push(at(`${page.canonicalUrl} and ${page.headerCanonicalUrl}`, `${page.url}, in both places`, page.url))
    else if (kind === 'redirect-chain') {
      const hops: string[] = [page.url]
      let next = page.redirectUrl
      while (next && hops.length < 8 && !hops.includes(next)) {
        hops.push(next)
        next = (await live.page(next).catch(() => null))?.redirectUrl ?? null
      }
      const end = hops.at(-1)!
      const last = await live.page(end).catch(() => null)
      if (!last || !opens(last)) unread.push(name)
      else out.push(at(hops.map(pathOf).join(', then '), `${pathOf(page.url)}, then ${pathOf(end)}`, end))
    }
  }

  const unwritten: string[] = []
  if (asks.length) {
    const answers = await writeWords(svc, who, asks.map((a) => a.ask), { name: site.name, choices: site.choices, titles: site.titles }, deps)
    answers.forEach((answer, i) => {
      const { place, page, ask } = asks[i]
      if ('words' in answer) out.push({ ...place, now: nowOf(ask.task, page) || NONE[ask.task]!, new: answer.words, was: nowOf(ask.task, page) })
      else if ('choice' in answer) {
        const to = pathOf(answer.choice.url)
        const named = pageName(answer.choice)
        if (kind === 'broken-internal-link') out.push({ ...place, where: `${place.where}${ask.link?.words ? `, the link “${ask.link.words.slice(0, 80)}”` : ''}`, now: `${pathOf(place.target ?? '')}, which is gone`, new: to })
        else if (kind === 'redirect-loop') out.push({ ...place, where: pathOf(place.url), now: 'It sends people in a circle', new: to })
        else if (kind === 'no-outgoing-links') out.push({ ...place, now: 'No links', new: `A link to ${named}, ${to}`, target: answer.choice.url })
        else out.push({ ...place, now: kind === 'deep-page' ? 'Many clicks from Home' : 'No page links to it', new: `A link on ${named}`, target: answer.choice.url })
      } else unwritten.push(place.where)
    })
  }
  const why = [
    unwritten.length ? `I left out ${list(unwritten.slice(0, 4))}. ${task?.startsWith('link') ? 'No page on your site fits well enough.' : 'The page doesn’t say enough for me to write it from.'}` : null,
    unread.length ? `I couldn’t read ${list(unread.slice(0, 4))} just now.` : null,
  ].filter(Boolean)
  return { pages: out, reason: why.join(' ') || null }
}
