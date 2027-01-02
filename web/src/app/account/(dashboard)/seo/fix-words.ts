/**
 * The fix list's sentences, pure, so the page and its tests read the same
 * ones. Plain words, first person: the agent is talking.
 */
import type { SiteAuditView } from '@/lib/seo/audit/view'
import type { FixItem, FixListView, FixRow, FixWork } from '@/lib/seo/fixes/types'
import { count } from './ui-helpers'

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

/** "today at 9:12 AM", "tomorrow at 9:26 AM", "December 14". */
export function dayWords(iso: string | null | undefined, now: Date = new Date()): string {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const time = at.toLocaleTimeString('en-US', TIME)
  const near = (days: number) => sameDay(at, new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
  if (near(0)) return `today at ${time}`
  if (near(-1)) return `yesterday at ${time}`
  if (near(1)) return `tomorrow at ${time}`
  return at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/** After "I read 38 pages": "today at 9:12 AM", "on December 9". */
export function onDay(iso: string | null | undefined, now: Date = new Date()): string {
  const day = dayWords(iso, now)
  return !day || / at /.test(day) ? day : `on ${day}`
}

/** After "Seen on your live website": "at 9:31 AM" today, "on January 1" before. */
export function atTime(iso: string | null | undefined, now: Date = new Date()): string {
  const on = onDay(iso, now)
  return on.replace(/^today /, '')
}

const WORDS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const numberWord = (n: number) => WORDS[n] ?? n.toLocaleString()
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export const bigRows = (rows: readonly FixRow[]) => rows.filter((r) => r.group !== 'small')
export const agentRows = (rows: readonly FixRow[]) => rows.filter((r) => r.group === 'agent')

/** "2 left, and both need you" */
export function needYou(n: number, word: 'left' | 'more'): string {
  return n === 1 ? `1 ${word}, and it needs you` : `${n} ${word}, and ${n === 2 ? 'both' : 'all'} need you`
}

/** "5 left, and I can do 3" */
function leftWords(rows: readonly FixRow[], mayFix: boolean): string {
  const n = bigRows(rows).length
  const can = mayFix ? agentRows(rows).length : 0
  if (!n) return 'nothing big is left'
  return can ? `${n} left, and I can do ${can === n ? (n === 1 ? 'it' : 'all of them') : can}` : `${n} left`
}

/** An answers batch is counted in answers, any other in fixes. */
export function batchNoun(items: readonly Pick<FixItem, 'kind' | 'pages'>[]): { n: number; noun: string } {
  const answers = items.length > 0 && items.every((i) => i.kind === 'questions')
  const n = answers ? items.reduce((sum, i) => sum + i.pages.length, 0) : items.length
  return { n, noun: answers ? (n === 1 ? 'answer' : 'answers') : n === 1 ? 'fix' : 'fixes' }
}
export const batchName = (items: readonly Pick<FixItem, 'kind' | 'pages'>[]) => {
  const { n, noun } = batchNoun(items)
  return `${n} ${noun}`
}

/** The last time any of these were looked at on the live site. */
export const lastLook = (items: readonly FixItem[]): string | null => items.flatMap((i) => (i.checkedAt ? [i.checkedAt] : [])).sort().at(-1) ?? null

const DAY = 86_400_000
/** The newest batch, while its news is fresh: what the page opens with. */
export function freshBatch(list: FixListView, now: Date = new Date()): FixWork | null {
  const batch = list.fixed[0]
  const at = batch ? (lastLook(batch.items) ?? batch.onlineAt) : null
  return batch && !list.work && !list.busy && at && now.getTime() - Date.parse(at) < DAY ? batch : null
}

export const isShown = (i: FixItem) => i.state === 'fixed'
export const isLate = (i: FixItem) => i.state === 'not_showing'
export const isOff = (i: FixItem) => i.state === 'undone'

export function headline(list: FixListView, audit: SiteAuditView, now: Date = new Date()): { title: string; sub: string } {
  const big = bigRows(list.rows)
  const mayFix = list.mode === 'github' && list.canChange
  const can = mayFix ? agentRows(list.rows).length : 0
  const pages = count(audit.pages_crawled, 'page')
  const when = onDay(audit.completed_at ?? audit.created_at, now)
  const read = `I read ${pages} of ${list.host} ${when}.`
  if (audit.status === 'canceled') return { title: audit.pages_crawled ? `I stopped after ${pages}` : 'I stopped before I had read anything', sub: audit.pages_crawled ? 'Here’s what I found up to then.' : `You stopped this check ${when}.` }

  const fresh = freshBatch(list, now)
  const on = fresh?.items.filter((i) => isShown(i) || isLate(i)) ?? []
  if (fresh && on.length) {
    const sub = `I read your live pages again ${atTime(lastLook(on), now)}.`
    const late = on.filter(isLate).length
    const shown = on.length - late
    const { n, noun } = batchNoun(on)
    if (late) return { title: shown ? `${shown} ${shown === 1 ? 'fix works' : 'fixes work'}, and ${late} ${late === 1 ? 'isn’t' : 'aren’t'} showing yet` : on.length === 1 ? 'That one isn’t showing yet' : `${n} ${noun} are online, and not showing yet`, sub }
    if (noun.startsWith('answer')) return { title: n === 1 ? 'Your answer is online' : `Your ${n} answers are online`, sub }
    if (on.length === 1) return { title: `That one is fixed. ${upper(leftWords(list.rows, mayFix))}`, sub }
    return { title: `${n} fixes are online, and ${n === 2 ? 'both' : `all ${n}`} worked`, sub }
  }
  if (list.mode === 'other') return { title: big.length ? `${count(big.length, 'thing')} to fix on ${list.host}` : `Nothing big to fix on ${list.host}`, sub: `I read ${pages} ${when}.` }
  if (!big.length) return { title: list.rows.length ? 'Only small things to fix' : 'Nothing to fix', sub: list.cut ? read : `I read all ${pages} of ${list.host} ${when}.` }
  const title = count(big.length, 'thing')
  return { title: `${title} to fix${can ? `, and I can do ${can === big.length ? (can === 1 ? 'it' : can === 2 ? 'both' : 'all of them') : can}` : ''}`, sub: read }
}

/** A finding that is still there after the person said it was done: "ChatGPT and Claude search still can’t read your site". */
export function stillThere(title: string): string {
  if (/^No /.test(title)) return `${title} yet`
  const verb = /\s(can’t|has|have|goes|go|turns|turned|says|say|share|shares|is|are|names|name|sends|send|takes|take|asks|ask|lists|skip|look|looks|told)\s/
  return verb.test(title) ? title.replace(verb, ' still $1 ') : `${title}, still`
}

/** The pages tab's second line: "Two of them are gone, and one is hidden from search." */
export function pagesWords(pages: FixListView['pages']): string {
  const gone = pages.gone ? `${numberWord(pages.gone)} of them ${pages.gone === 1 ? 'is' : 'are'} gone` : ''
  const hidden = pages.hidden ? `${numberWord(pages.hidden)}${gone ? '' : ' of them'} ${pages.hidden === 1 ? 'is' : 'are'} hidden from search` : ''
  const all = [gone, hidden].filter(Boolean).join(', and ')
  return all ? ` ${upper(all)}.` : ''
}

/** One row in words someone else can act on. */
export function rowNote(row: FixRow, host: string): string {
  return [
    `${row.title} (${host})`,
    `${row.why}.`,
    ...(row.kind === 'questions' ? row.places.map((p) => `- ${p.page}`) : row.places.map((p) => `- ${p.url}${p.detail ? ` (${p.detail})` : ''}`)),
    ...(row.total > row.places.length ? [`- and ${row.total - row.places.length} more`] : []),
    '',
    'How to fix it:',
    ...row.steps.map((s, i) => `${i + 1}. ${s}`),
    ...(row.lines ? ['', row.lines] : []),
  ].join('\n')
}

export function listNote(list: FixListView, audit: SiteAuditView, now: Date = new Date()): string {
  return [`What to fix on ${list.host}, from a check of ${count(audit.pages_crawled, 'page')} ${onDay(audit.completed_at ?? audit.created_at, now)}.`, ...list.rows.map((r) => rowNote(r, list.host))].join('\n\n')
}
