/**
 * The Site audit page's small words, pure, so the views and their
 * tests read the same strings.
 *
 * The fix list's sentences are fix-words.ts.
 */
import type { SiteAuditPageRow } from '@/lib/seo/audit/view'
import type { AuditPageFilter } from './api'

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

/** "1 page", "1,204 pages". */
export function count(n: number, one: string, many: string = `${one}s`): string {
  return `${n.toLocaleString()} ${plural(n, one, many)}`
}

/** "just now", "5 minutes ago", "yesterday", "3 days ago", "Mar 4". */
export function relativeWhen(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const minutes = Math.round((now.getTime() - t) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${count(minutes, 'minute')} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${count(hours, 'hour')} ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  const d = new Date(t)
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

// ── Pages ───────────────────────────────────────────────────

/** A URL as its path (and query): "/pricing", "/" for the root; the URL itself when it isn't one. */
export function pathOf(url: string | null | undefined): string {
  if (!url) return ''
  try {
    const u = new URL(url)
    return `${u.pathname || '/'}${u.search}`
  } catch {
    return url
  }
}

/** The Pages tab's filters, as the radiogroup lists them. */
export const PAGE_FILTERS: ReadonlyArray<{ value: AuditPageFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'errors', label: 'Errors' },
  { value: 'redirects', label: 'Redirects' },
  { value: 'noindex', label: 'Hidden from search' },
  { value: 'not_in_sitemap', label: 'Not in the sitemap' },
]

/** A crawled page's answer as the Pages tab shows it: the code, or what stood in the way. */
export function pageStatus(page: Pick<SiteAuditPageRow, 'status_code' | 'fetch_class'>): { text: string; tone: 'ok' | 'redirect' | 'error' } {
  if (page.fetch_class === 'blocked') return { text: 'Blocked', tone: 'error' }
  if (page.fetch_class === 'rate_limited') return { text: 'Rate limited', tone: 'error' }
  const code = page.status_code
  if (page.fetch_class === 'error' || code === null) return { text: code === null ? 'Failed' : String(code), tone: 'error' }
  if (code >= 400) return { text: String(code), tone: 'error' }
  if (code >= 300) return { text: String(code), tone: 'redirect' }
  return { text: String(code), tone: 'ok' }
}

/** The page budgets the start dialog offers (held to the route's bounds). */
export const PAGE_PRESETS: readonly number[] = [50, 100, 250, 500, 1000]
