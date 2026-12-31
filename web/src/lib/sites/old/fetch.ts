/**
 * Asking an old website for a page or a picture. The crawl's own fetch
 * (src/lib/seo/audit/fetch.ts) and the link preview's: public addresses only,
 * checked at the dial, nothing of the person's sent along, robots.txt
 * followed. A site that keeps programs out is left alone: no other name, no
 * browser, no copy from elsewhere.
 */
import { fetchPublicPage } from '@/lib/link-preview/safe-fetch'
import { classifyFetch } from '@/lib/seo/audit/classify-fetch'
import { crawlFetch, type CrawlFetch, type CrawlResponse } from '@/lib/seo/audit/fetch'
import { CRAWL_USER_AGENT } from '@/lib/seo/audit/limits'
import { isCrawlableUrl } from '@/lib/seo/audit/start-url'

export interface OldDeps {
  /** One page (tests answer from a table). */
  fetch?: CrawlFetch
  /** A picture or a PDF, whole. */
  fetchFile?: (url: string, maxBytes: number) => Promise<{ type: string; body: Uint8Array } | null>
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

const REDIRECTS = 4
export type Got = { ok: true; url: string; html: string; res: CrawlResponse } | { ok: false; why: 'blocked' | 'busy' | 'down' | 'gone'; wait?: number }

/** One page, its redirects followed while `may` allows each address. */
export async function getPage(start: string, deps: OldDeps, may: (url: string) => boolean | Promise<boolean> = () => true): Promise<Got> {
  let url = start
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    if (!isCrawlableUrl(url) || !(await may(url))) return { ok: false, why: 'gone' }
    let res: CrawlResponse
    try {
      res = await (deps.fetch ?? crawlFetch)(url, { wantBody: (status, type) => (status < 300 || status >= 400) && /html|xml|text\/plain|^$/.test(type) })
    } catch {
      return { ok: false, why: 'down' }
    }
    const to = res.status >= 300 && res.status < 400 ? res.header('location') : null
    if (to) {
      try {
        url = new URL(to, url).toString()
      } catch {
        return { ok: false, why: 'gone' }
      }
      continue
    }
    const kind = classifyFetch(res.status, !!res.header('cf-mitigated'), res.body.slice(0, 20_000))
    if (kind === 'blocked') return { ok: false, why: 'blocked' }
    if (kind === 'rate_limited') return { ok: false, why: 'busy', wait: Math.min(30, Number(res.header('retry-after')) || 10) * 1000 }
    if (res.status >= 500 || kind === 'error') return { ok: false, why: 'down' }
    if (res.status >= 400 || !/html/.test(res.contentType || 'text/html')) return { ok: false, why: 'gone' }
    return { ok: true, url, html: res.body, res }
  }
  return { ok: false, why: 'gone' }
}

/** A picture or a PDF, while `may` allows its address and each one it leads to. */
export async function getFile(url: string, maxBytes: number, deps: OldDeps, may: (url: string) => boolean | Promise<boolean> = () => true): Promise<{ type: string; body: Uint8Array } | null> {
  if (!(await may(url))) return null
  if (deps.fetchFile) return deps.fetchFile(url, maxBytes)
  if (!isCrawlableUrl(url)) return null
  try {
    const got = await fetchPublicPage(url, { maxBytes, timeoutMs: 15_000, userAgent: CRAWL_USER_AGENT, mayFollow: may, accept: 'image/webp,image/jpeg,image/png,application/pdf' })
    return got.status === 200 && !got.truncated ? { type: got.contentType, body: got.body } : null
  } catch {
    return null
  }
}

/** Whether a browser would show the page inside ours. */
export function mayFrame(res: Pick<CrawlResponse, 'header' | 'url'>): boolean {
  if (!res.url.startsWith('https:') || res.header('x-frame-options')) return false
  const ancestors = /frame-ancestors([^;]*)/i.exec(res.header('content-security-policy') ?? '')?.[1]
  return ancestors === undefined || /\s\*(?:\s|$)/.test(ancestors)
}
