/**
 * The Search performance page's words, numbers and dates, pure, so the views
 * and their tests read the same strings.
 *
 * House style (as ../ui-helpers.ts): sentence case, plural-aware counts, a
 * clause whose number is zero dropped, ` · ` between clauses, no em dashes.
 */
import type {
  GoogleAccountOption,
  GscDateRange,
  MetricChange,
  UrlInspectionRow,
} from '@/lib/seo/google/view'

// ── The period ───────────────────────────────────────────────────────────

/** The page's periods (at the end of its tab row): the backend's presets, in plain words. */
export type SearchPeriod = Extract<GscDateRange, 'last_7_days' | 'last_28_days' | 'last_3_months' | 'last_12_months'>

/** `short`: the period's words where the page's tab row is narrow (FilterChips). */
export const SEARCH_PERIODS: ReadonlyArray<{ value: SearchPeriod; label: string; short: string; words: string }> = [
  { value: 'last_7_days', label: '7 days', short: '7d', words: 'the 7 days before' },
  { value: 'last_28_days', label: '28 days', short: '28d', words: 'the 28 days before' },
  { value: 'last_3_months', label: '3 months', short: '3m', words: 'the 3 months before' },
  { value: 'last_12_months', label: '12 months', short: '12m', words: 'the 12 months before' },
]

export const DEFAULT_PERIOD: SearchPeriod = 'last_28_days'

const DAY_MS = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function monthsBack(date: Date, months: number): Date {
  const day = date.getUTCDate()
  const d = new Date(date)
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return d
}

/**
 * A period's dates for a product that takes dates, not presets: Search
 * Console's ends three days ago (its data trails), Analytics' yesterday (the
 * last complete day; the server clamps it to the property's own time zone).
 * Mirrors src/lib/seo/google/dates.ts, which is server code.
 */
export function periodDates(period: SearchPeriod, product: 'search_console' | 'analytics', now: Date = new Date()): { start_date: string; end_date: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (product === 'search_console' ? 3 : 1) * DAY_MS)
  let start: Date
  if (period === 'last_7_days') start = new Date(end.getTime() - 6 * DAY_MS)
  else if (period === 'last_28_days') start = new Date(end.getTime() - 27 * DAY_MS)
  else start = monthsBack(end, period === 'last_3_months' ? 3 : 12)
  return { start_date: iso(start.getTime()), end_date: iso(end.getTime()) }
}

/** "Nov 1 to Nov 28" (UTC dates, as the reports are). */
export function dateSpan(start: string, end: string): string {
  const fmt = (s: string) => {
    const d = new Date(`${s}T00:00:00Z`)
    return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }
  return `${fmt(start)} to ${fmt(end)}`
}

/** Analytics names a day 20261101: the ISO date, or null. */
export function gaDate(value: unknown): string | null {
  const s = String(value ?? '')
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null
}

/** Every day from start to end, both included. */
export function daysBetween(start: string, end: string): string[] {
  const a = Date.parse(`${start}T00:00:00Z`)
  const b = Date.parse(`${end}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return []
  const out: string[] = []
  for (let t = a; t <= b && out.length < 800; t += DAY_MS) out.push(iso(t))
  return out
}

// ── Numbers ──────────────────────────────────────────────────────────────

/** A 0..1 rate as a percentage: "3.4%", "12%"; "—" for none. */
export function percent(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—'
  const p = rate * 100
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`
}

/** An average position: "4.2"; "—" for none. */
export function position(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—'
  return value.toFixed(1)
}

/** "1,204". */
export function whole(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString()
}

export type ChangeTone = 'up' | 'down' | 'flat'

/**
 * A tile's change against the period before, in plain words and a tone
 * (up = better). Clicks and impressions move by a percentage, the click rate
 * by points, the position by places (a LOWER position is better). Null when
 * there is nothing to say (no previous number).
 */
export function changeNote(kind: 'count' | 'rate' | 'position', change: MetricChange | null | undefined): { note: string; tone: ChangeTone } | null {
  if (!change || change.current == null || change.previous == null) return null
  const abs = change.absolute_change ?? change.current - change.previous
  if (kind === 'count') {
    if (change.previous === 0) return change.current > 0 ? { note: 'New this period', tone: 'up' } : null
    const pct = change.percent_change ?? abs / change.previous
    const shown = Math.round(Math.abs(pct) * 100)
    if (shown === 0) return { note: 'No change', tone: 'flat' }
    return { note: `${pct > 0 ? 'Up' : 'Down'} ${shown.toLocaleString()}%`, tone: pct > 0 ? 'up' : 'down' }
  }
  if (kind === 'rate') {
    const points = abs * 100
    if (Math.abs(points) < 0.05) return { note: 'No change', tone: 'flat' }
    const n = Math.abs(points) >= 10 ? Math.round(Math.abs(points)).toString() : Math.abs(points).toFixed(1)
    return { note: `${points > 0 ? 'Up' : 'Down'} ${n} ${n === '1.0' || n === '1' ? 'point' : 'points'}`, tone: points > 0 ? 'up' : 'down' }
  }
  if (change.current <= 0 || change.previous <= 0) return null
  if (Math.abs(abs) < 0.05) return { note: 'No change', tone: 'flat' }
  const n = Math.abs(abs).toFixed(1)
  // Lower is better: a fall in the number is a climb up the page.
  return abs < 0 ? { note: `${n} ${n === '1.0' ? 'place' : 'places'} higher`, tone: 'up' } : { note: `${n} ${n === '1.0' ? 'place' : 'places'} lower`, tone: 'down' }
}

// ── Sites and accounts ───────────────────────────────────────────────────

/** A Search Console site as people say it: "sc-domain:example.com" → "example.com", "https://www.example.com/" → "www.example.com". */
export function siteLabel(siteUrl: string): string {
  if (siteUrl.startsWith('sc-domain:')) return siteUrl.slice('sc-domain:'.length)
  try {
    const u = new URL(siteUrl)
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')
    return `${u.host}${path}`
  } catch {
    return siteUrl
  }
}

/** What kind of Search Console property it is, for a title. */
export function siteKind(siteUrl: string): string {
  return siteUrl.startsWith('sc-domain:') ? 'The whole domain, every address on it' : `Addresses starting with ${siteUrl}`
}

/** Whether the connection a source reads through is one of the viewer's own. */
export function isMine(accountId: string | null | undefined, mine: readonly GoogleAccountOption[]): boolean {
  return !!accountId && mine.some((a) => a.account_id === accountId)
}

// ── URL inspection ───────────────────────────────────────────────────────

const FETCH_WORDS: Record<string, string> = {
  SOFT_404: 'Google thinks the page is empty or missing',
  BLOCKED_ROBOTS_TXT: 'robots.txt tells Google not to read it',
  NOT_FOUND: 'The page answered “not found” (404)',
  ACCESS_DENIED: 'The page asked Google to sign in (401)',
  ACCESS_FORBIDDEN: 'The page refused Google (403)',
  SERVER_ERROR: 'The server answered with an error',
  REDIRECT_ERROR: 'Its redirects did not lead to a page',
  BLOCKED_4XX: 'The page answered with an error',
  INTERNAL_CRAWL_ERROR: 'Google could not read it this time',
  INVALID_URL: 'Google could not read the address',
}

const INDEXING_WORDS: Record<string, string> = {
  BLOCKED_BY_META_TAG: 'The page tells search engines not to list it (noindex)',
  BLOCKED_BY_HTTP_HEADER: 'The server tells search engines not to list it (noindex)',
  BLOCKED_BY_ROBOTS_TXT: 'robots.txt tells Google not to read it',
}

/**
 * One inspected page in plain words: whether Google lists it, and why not.
 * Google's own coverage sentence ("Crawled - currently not indexed") is
 * kept, it is already plain; the enum states are said in words.
 */
export function inspectionSummary(row: UrlInspectionRow): { tone: 'ok' | 'bad' | 'neutral'; headline: string; reasons: string[] } {
  if (row.error) return { tone: 'neutral', headline: 'Could not check this page', reasons: [row.error] }
  const reasons: string[] = []
  if (row.coverage_state) reasons.push(row.coverage_state)
  if (row.page_fetch_state && FETCH_WORDS[row.page_fetch_state]) reasons.push(FETCH_WORDS[row.page_fetch_state])
  if (row.indexing_state && INDEXING_WORDS[row.indexing_state] && !reasons.includes(INDEXING_WORDS[row.indexing_state])) reasons.push(INDEXING_WORDS[row.indexing_state])
  if (row.robots_txt_state === 'DISALLOWED' && !reasons.includes(FETCH_WORDS.BLOCKED_ROBOTS_TXT)) reasons.push(FETCH_WORDS.BLOCKED_ROBOTS_TXT)
  if (row.canonical_mismatch && row.google_canonical) reasons.push(`Google treats ${row.google_canonical} as the main copy of this page`)
  if (row.verdict === 'PASS') return { tone: 'ok', headline: 'On Google', reasons }
  if (row.verdict === 'FAIL' || row.verdict === 'PARTIAL') return { tone: 'bad', headline: 'Not on Google', reasons }
  return { tone: 'neutral', headline: 'Google has not listed it', reasons }
}
