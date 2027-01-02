/**
 * Reading a live page again, and whether a finding is gone from it: "fixed"
 * means seen on the live website, by the same check that found it. Used
 * before a fix is written (its page as it is now), after it is online, and
 * when a person says "I did it, look again".
 *
 * Every request asks the caches on the way for the page as it is now. The
 * crawl's own fetch rules hold (../audit/fetch.ts): public addresses only.
 */
import 'server-only'
import { crawlPage } from '../audit/crawl-page'
import { createCrawlThrottle } from '../audit/crawl-throttle'
import { discoverUrls } from '../audit/discovery'
import { crawlFetch, type CrawlFetch } from '../audit/fetch'
import { isAuditIssueType } from '../audit/view'
import { runPageReporters } from '../audit/page-reporters'
import { checkReaders, readRobotsTxt } from '../audit/readers'
import { turnedAway, type ReaderCheck } from '../audit/reader-names'
import type { CrawledPageResult } from '../audit/types'
import { normalizeUrl } from '../audit/url-utils'
import type { FixKind, FixPage } from './types'

export interface LiveDeps {
  fetch?: CrawlFetch
}

/** One sitting's reads: each address once, paced as the crawl is. */
export interface LiveReader {
  page(url: string): Promise<CrawledPageResult>
  readers(origin: string, visit: boolean): Promise<ReaderCheck[]>
  fetch: CrawlFetch
}

const MAX_HOPS = 6

export function liveReader(deps: LiveDeps = {}): LiveReader {
  const base = deps.fetch ?? crawlFetch
  const fresh: CrawlFetch = (url, opts) => base(url, { ...opts, fresh: true })
  const throttle = createCrawlThrottle(Date.now() + 120_000)
  const pages = new Map<string, Promise<CrawledPageResult>>()
  const robots = new Map<string, Promise<ReaderCheck[]>>()
  return {
    fetch: fresh,
    page(url) {
      const key = normalizeUrl(url) ?? url
      let read = pages.get(key)
      if (!read) {
        read = crawlPage({ auditId: 'live', url: key, crawlDepth: null, inSitemap: false }, throttle, fresh).then((page) => {
          if (!page) throw new Error('the website asked me to wait')
          return page
        })
        pages.set(key, read)
      }
      return read
    },
    readers(origin, visit) {
      const key = `${origin} ${visit}`
      let read = robots.get(key)
      if (!read) {
        read = readRobotsTxt(origin, { fetch: fresh }).then((robotsText) => checkReaders({ origin, robotsText, visit }, { fetch: fresh }))
        robots.set(key, read)
      }
      return read
    },
  }
}

export const opens = (page: Pick<CrawledPageResult, 'statusCode' | 'fetchClass'>) => page.fetchClass === 'ok' && page.statusCode >= 200 && page.statusCode < 300

/** Where an address ends up, and in how many turns. */
async function follow(live: LiveReader, url: string): Promise<{ hops: number; ok: boolean; end: string; loop: boolean }> {
  const seen = new Set<string>()
  let at = url
  for (let hops = 0; hops <= MAX_HOPS; hops++) {
    if (seen.has(at)) return { hops, ok: false, end: at, loop: true }
    seen.add(at)
    const page = await live.page(at)
    if (!page.redirectUrl) return { hops, ok: opens(page), end: at, loop: false }
    at = page.redirectUrl
  }
  return { hops: MAX_HOPS, ok: false, end: at, loop: true }
}

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Titles and descriptions a duplicate shares are compared with what they were. */
const WORDS: Partial<Record<FixKind, 'title' | 'metaDescription'>> = {
  'duplicate-title': 'title',
  'duplicate-meta-description': 'metaDescription',
}

/**
 * Whether the finding is gone from one place now. Throws when the website
 * didn't answer: that is "I couldn't look", never "fixed".
 */
export async function goneFrom(live: LiveReader, kind: FixKind, place: FixPage, site: { origin: string; visit: boolean }): Promise<boolean> {
  if (kind === 'readers' || kind === 'readers_host' || kind === 'training') {
    const checks = await live.readers(site.origin, kind !== 'training' && site.visit)
    const check = checks.find((c) => c.bot === place.target)
    if (!check) return false
    if (kind === 'training') return check.robotsAllowed === (place.letIn === true)
    // A row about robots.txt is mended by robots.txt; one about the host by the visit.
    return kind === 'readers_host' ? check.outcome === 'reads' : !turnedAway(check) || check.outcome === 'host'
  }
  if (kind === 'sitemap-other-site') {
    const found = await discoverUrls(site.origin, 50, live.fetch)
    return !found.otherSite || found.otherSite.count <= found.urls.length
  }
  if (kind === 'redirect-chain' || kind === 'redirect-loop') {
    const end = await follow(live, place.url)
    return end.ok && end.hops <= 1
  }
  if (kind === 'deep-page' || kind === 'orphan-page') {
    // The link to it, on the page it was put on.
    if (!place.target) return false
    const from = await live.page(place.target)
    if (!opens(from)) throw new Error('the page did not open')
    const to = normalizeUrl(place.url)
    return from.links.some((l) => l.targetUrl === to || l.targetUrl === place.url)
  }
  const page = await live.page(place.url)
  if (page.fetchClass === 'error') throw new Error('the page did not answer')
  if (kind === 'broken-internal-link') {
    if (!opens(page)) throw new Error('the page did not open')
    if (!place.target) return false
    const target = normalizeUrl(place.target) ?? place.target
    if (!page.links.some((l) => l.targetUrl === target || l.targetUrl === place.target)) return true
    const end = await follow(live, target)
    return end.ok
  }
  if (kind === 'broken-page' || kind === 'server-error' || kind === 'blocked-page' || kind === 'rate-limited-page') return (await follow(live, place.url)).ok
  if (!opens(page)) throw new Error('the page did not open')
  if (kind === 'questions') return !!place.new && plain(page.bodyText).includes(plain(place.new).slice(0, 200))
  // Words the person chose are right as they are, whatever a length rule says: they only have to be there.
  if (place.byPerson && place.new && [page.title, page.metaDescription, page.h1Text].some((t) => plain(t ?? '').includes(plain(place.new!)))) return true
  const shared = WORDS[kind]
  if (shared) {
    // Without what it was, nobody can say it changed.
    const was = place.was || place.now
    return !!was && !!page[shared] && !same(page[shared], was)
  }
  if (!isAuditIssueType(kind)) return false
  // A page nothing can read says nothing about its title.
  if (page.javascriptShell && kind !== 'javascript-rendering-suspected') throw new Error('the page looks empty until it has loaded')
  const issues = new Set<string>(runPageReporters(page).map((i) => i.issueType))
  if (kind === 'duplicate-content') return !issues.has('thin-content') && !!place.was && page.contentHash !== place.was
  return !issues.has(kind)
}

export interface Look {
  pages: FixPage[]
  /** All of them are gone. */
  fixed: boolean
  /** Some couldn't be looked at. */
  unread: number
}

/** Look at every place of a finding again. Never throws. */
export async function lookAgain(live: LiveReader, kind: FixKind, pages: readonly FixPage[], site: { origin: string; visit: boolean }): Promise<Look> {
  const out: FixPage[] = []
  let unread = 0
  for (const page of pages) {
    try {
      out.push({ ...page, seen: (await goneFrom(live, kind, page, site)) ? 'fixed' : 'not_yet' })
    } catch {
      unread += 1
      out.push({ ...page, seen: 'not_yet' })
    }
  }
  return { pages: out, fixed: out.length > 0 && out.every((p) => p.seen === 'fixed'), unread }
}
