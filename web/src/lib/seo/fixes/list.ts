/**
 * The fix list as the page shows it: an audit's findings by kind, less what
 * the person ignored and what was fixed since, with the work going on, what
 * holds, who can read the site and the questions. One read, one shape
 * (./types.ts FixListView).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { openChangeKindWords } from './busy'
import { READER_ROWS, TRAINING_BOTS, readerName, turnedAway } from '../audit/reader-names'
import type { SiteAuditView } from '../audit/view'
import { getChange, getOpenChange, recentChanges } from '@/lib/website/store'
import { reconcileOpenChange } from '@/lib/website/reconcile'
import { isOpenChangeState, type WebsiteApprovalContext, type WebsiteChange } from '@/lib/website/types'
import { doneOf, readerNames, titleOf } from './copy'
import { findingsOf, isGood, pagesOf, type Finding } from './findings'
import { findingKey } from './keys'
import { agentCanFix, CUT_KINDS, groupOf, isListedKind, KIND_ORDER, kindCopy, type ListedKind } from './kinds'
import { pageName, pathOf } from './page-name'
import { fixesAbout } from './settle'
import { auditSite, mayChange } from './site'
import { noteFor } from './questions'
import { dealtWith, fixesOfHost, ignoredOf, questionsOf, readersOf, type FixRecord, type QuestionRecord } from './store'
import type { FindingPlace, FixItem, FixKind, FixListView, FixRow, FixWork, QuestionRow, ReadersView, WorkPhase } from './types'

const PLACES_SHOWN = 20
const bare = (url: unknown) => (typeof url === 'string' ? url.replace(/\/$/, '') : '')
const DAY = 86_400_000
/** A batch that ended stays on the page this long. */
const FIXED_SHOWN_MS = 30 * DAY

export const itemOf = (f: FixRecord): FixItem => ({
  id: f.id,
  kind: f.kind,
  state: f.state,
  title: titleOf(f.kind, f.pages),
  done: doneOf(f.kind, f.pages),
  pages: f.pages,
  diff: f.diff,
  reason: f.reason,
  movedAt: f.movedAt,
  checkedAt: f.checkedAt,
  fixedAt: f.fixedAt,
  lookAgainAt: f.lookAgainAt,
  byOwner: f.byOwner,
})

/** Where a batch is, from its change's state and its fixes'. Null: it ended without leaving anything to show. Pure. */
export function phaseOf(change: Pick<WebsiteChange, 'state'>, fixes: readonly Pick<FixRecord, 'state'>[], on = true): WorkPhase | null {
  switch (change.state) {
    case 'preparing':
      // Made again from the page: what was ready still is.
      return fixes.some((f) => f.state === 'ready') ? 'review' : 'preparing'
    case 'awaiting_yes':
      return 'review'
    case 'merging':
    case 'deploying':
      return 'going'
    case 'live':
      return fixes.some((f) => (on ? f.state === 'ready' : f.state === 'fixed' || f.state === 'not_showing')) ? 'checking' : 'done'
    case 'failed':
      // An undo, or putting back: the batch is where it was before the press.
      if (!on) return fixes.some((f) => ['fixed', 'not_showing'].includes(f.state)) ? 'failed' : null
      return fixes.some((f) => ['preparing', 'ready'].includes(f.state)) || fixes.every((f) => f.state === 'cant') ? 'failed' : null
    default:
      return null
  }
}

/** Why it stopped, in words for the page. Pure. */
export function failedWords(change: Pick<WebsiteChange, 'error' | 'mergedAt'>, place: string | null): string {
  const error = change.error ?? ''
  if (change.mergedAt) return `${place ?? 'Your host'} stopped the new version while it was building it.`
  if (/^I couldn’t|^These are|^the change held/.test(error)) return `${error.charAt(0).toUpperCase()}${error.slice(1)}${/[.]$/.test(error) ? '' : '.'}`
  if (/GitHub/i.test(error)) return 'GitHub didn’t take the change.'
  return 'I couldn’t finish writing them.'
}

async function workOf(svc: SupabaseClient, change: WebsiteChange, fixes: FixRecord[], on: boolean, place: string | null): Promise<FixWork | null> {
  const phase = phaseOf(change, fixes, on)
  if (!phase) return null
  let expiresAt: string | null = null
  let card: Partial<WebsiteApprovalContext> | undefined
  if (change.state === 'awaiting_yes' && change.approvalId) {
    const { data } = await svc.from('tool_approval').select('expires_at, context').eq('id', change.approvalId).eq('workspace_id', change.workspaceId).maybeSingle()
    const row = data as { expires_at?: string; context?: { website?: Partial<WebsiteApprovalContext> } | null } | null
    expiresAt = row?.expires_at ?? null
    card = row?.context?.website
  }
  const undo = change.kind === 'revert' ? (on ? 'redo' : 'undo') : null
  return {
    changeId: fixes.find((f) => f.changeId)?.changeId ?? change.id,
    phase,
    undo,
    items: fixes.filter((f) => f.state !== 'left_out' && (phase === 'preparing' || phase === 'review' || phase === 'failed' || f.state !== 'cant')).map(itemOf),
    previewUrl: change.previewUrl,
    headSha: change.headSha,
    outside: card?.outside ?? [],
    unchecked: card?.unchecked === true,
    pullUrl: change.prUrl,
    expiresAt,
    sentAt: change.mergedAt,
    onlineAt: change.liveAt,
    failed: phase === 'failed' ? failedWords(change, place) : null,
    merged: !!change.mergedAt,
    canUndo: change.state === 'live' && fixes.some((f) => f.state === 'fixed' || f.state === 'not_showing'),
  }
}

function groupByKind(findings: readonly Finding[]): Map<ListedKind, Finding[]> {
  const out = new Map<ListedKind, Finding[]>()
  for (const f of findings) {
    if (!isListedKind(f.type)) continue
    out.set(f.type, [...(out.get(f.type) ?? []), f])
  }
  return out
}

const detailOf = (f: Finding): string | null => {
  const d = f.details
  if (typeof d.targetUrl === 'string') return pathOf(d.targetUrl)
  if (typeof d.title === 'string') return d.title
  if (typeof d.description === 'string') return d.description
  if (typeof d.canonicalUrl === 'string') return pathOf(d.canonicalUrl)
  if (Array.isArray(d.otherUrls) && typeof d.otherUrls[0] === 'string') return `The same as ${pathOf(d.otherUrls[0])}`
  return null
}

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
const DATE = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })

/** "4 customers asked in your messages since October". Pure. */
export function askedWords(q: Pick<QuestionRecord, 'source' | 'asked' | 'firstAt' | 'lastAt'>): string {
  const since = q.firstAt ? ` since ${MONTH.format(new Date(q.firstAt))}` : ''
  const on = q.lastAt ? ` on ${DATE.format(new Date(q.lastAt))}` : ''
  switch (q.source) {
    case 'messages':
      return q.asked > 1 ? `${q.asked} customers asked in your messages${since}` : `A customer asked in your messages${on}`
    case 'calls':
      return q.asked > 1 ? `${q.asked} callers asked${since}` : `A caller asked${on}`
    case 'google_profile':
      return 'People asked on your Google page'
    case 'search':
      return 'People typed this into Google and saw your website'
    case 'page':
      return 'This page says very little'
    default:
      return 'You added this one'
  }
}

export async function fixList(svc: SupabaseClient, who: { userId: string; workspaceId: string }, audit: SiteAuditView): Promise<FixListView> {
  const { workspaceId } = who
  const at = await auditSite(svc, workspaceId, audit.start_url)
  const [canChange, findings, pages, ignored, fixes, checks, questions] = await Promise.all([
    mayChange(svc, who, at.site),
    findingsOf(svc, workspaceId, audit.id),
    pagesOf(svc, workspaceId, audit.id),
    ignoredOf(svc, workspaceId, at.host),
    fixesOfHost(svc, workspaceId, at.host),
    readersOf(svc, workspaceId, audit.id),
    at.own ? questionsOf(svc, workspaceId, at.host) : Promise.resolve([] as QuestionRecord[]),
  ])
  const agent = at.mode === 'github'
  const checkedAt = audit.completed_at ?? audit.created_at
  const names = new Map(pages.map((p) => [p.url, pageName(p)]))
  const nameOf = (url: string) => names.get(url) ?? pageName({ url })
  const off = new Set(ignored.map((i) => i.key))
  // Fixed after this check read the site: off its list. Fixed before it, and found again: back.
  const since = new Set<string>()
  const back = new Map<string, string>()
  for (const f of fixes) {
    const done = dealtWith(f, checkedAt)
    if (!done && (f.state !== 'fixed' || !f.fixedAt)) continue
    for (const p of f.pages) {
      if (done) since.add(p.key)
      else if (!back.has(p.key)) back.set(p.key, f.fixedAt!)
    }
  }
  const open = (key: string) => !off.has(key) && !since.has(key)

  const business = siteName(pages.map((p) => p.title))
  const rows: FixRow[] = []
  const good = pages.filter(isGood).length
  const push = (kind: ListedKind, places: FindingPlace[], over: Partial<FixRow> = {}, count = places.length) => {
    if (!places.length) return
    const copy = kindCopy(kind)
    const on = new Set(places.map((p) => p.url)).size
    const fixedBefore = places.map((p) => back.get(p.key)).filter((x): x is string => !!x).sort().at(-1) ?? null
    const title = copy.row(count, places[0].page)
    rows.push({
      kind,
      group: groupOf(kind, agent),
      title,
      why: count === 1 ? one(copy.why) : copy.why,
      where: on > 1 ? `${on} pages` : null,
      explain: copy.explain,
      plan: agent ? (copy.plan ?? null) : null,
      places: places.slice(0, PLACES_SHOWN).map((p) => (kind === 'missing-title' && business && p.page !== 'Home' ? { ...p, words: `${p.page} | ${business}` } : p)),
      total: places.length,
      steps: copy.steps,
      lines: null,
      fixedBefore,
      canIgnore: at.mode !== 'other',
      ...over,
    })
  }
  // A page that's gone and a link to it are one problem: mending the link mends it.
  const linked = new Set(findings.filter((f) => f.type === 'broken-internal-link').map((f) => bare(f.details.targetUrl)))
  const byKind = groupByKind(findings.filter((f) => open(f.key) && !(f.type === 'broken-page' && linked.has(bare(f.url)))))
  const robots = new URL('/robots.txt', audit.start_url).href
  const readerPlaces = (kind: 'readers' | 'readers_host', outcome: 'robots' | 'host') =>
    checks.filter((c) => c.outcome === outcome && readerName(c.bot)).map((c) => ({ key: findingKey(kind, robots, c.bot), url: robots, page: readerName(c.bot)!.name, detail: c.bot, lines: c.robotsLines })).filter((p) => open(p.key))
  for (const kind of KIND_ORDER) {
    if (kind === 'readers' || kind === 'readers_host') {
      const blocked = readerPlaces(kind, kind === 'readers' ? 'robots' : 'host')
      const who = readerNames(blocked.map((b) => b.detail))
      push(kind, blocked, kind === 'readers'
        ? { title: `${who} can’t read your site`, why: `A file on your website called robots.txt turns ${blocked.length === 1 ? 'it' : 'them'} away`, where: good > 1 ? `All ${good} pages` : null, lines: [...new Set(blocked.map((b) => b.lines).filter(Boolean))].join('\n\n') || null }
        : { title: `Your host turns ${who} away`, why: `It’s a setting at your host${at.place && at.mode === 'github' ? `, ${at.place},` : ','} and I can’t change it for you`, where: null })
      continue
    }
    if (kind === 'questions') {
      const unanswered = questions.filter((q) => q.state === 'open')
      push(kind, unanswered.map((q) => ({ key: q.id, url: q.pageUrl ?? audit.start_url, page: q.question, detail: null })), { where: null, canIgnore: false })
      continue
    }
    const group = byKind.get(kind) ?? []
    const photos = kind === 'images-missing-alt' ? group.reduce((n, f) => n + (Number(f.details.imagesMissingAlt) || 1), 0) : undefined
    push(kind, group.map((f) => ({ key: f.key, url: f.url, page: nameOf(f.url), detail: detailOf(f) })), {}, photos)
  }

  // The website's one open change: this list's own, or another that it waits for.
  let work: FixWork | null = null
  let busy: FixListView['busy'] = null
  const found = at.site ? await getOpenChange(svc, workspaceId, at.site.id) : null
  const change = found ? await reconcileOpenChange(svc, found) : null
  if (at.site && !change) {
    // An undo that stopped: the fixes are still on the website.
    const last = (await recentChanges(svc, workspaceId, at.site.id, 1))[0]
    const about = last?.kind === 'revert' && last.state === 'failed' && Date.now() - Date.parse(last.createdAt) < DAY ? await fixesAbout(svc, last) : null
    if (last && about) work = await workOf(svc, last, about.fixes, about.on, at.place)
  }
  if (change && isOpenChangeState(change.state)) {
    const about = await fixesAbout(svc, change)
    if (about) work = await workOf(svc, change, about.fixes, about.on, at.place)
    else busy = { state: change.state, what: openChangeKindWords(change) }
  }
  // What ended: each batch's own change, newest first.
  const fixed: FixWork[] = []
  const changes = [...new Set(fixes.flatMap((f) => (f.changeId ? [f.changeId] : [])))]
  for (const id of changes.slice(0, 8)) {
    if (work?.changeId === id) continue
    const ended = await getChange(svc, workspaceId, id)
    if (!ended) continue
    const batch = await workOf(svc, ended, fixes.filter((f) => f.changeId === id).sort((a, b) => a.position - b.position), true, at.place)
    if (!batch) continue
    // Only the newest batch can still be waiting on the person; an old failure was passed over.
    if (batch.phase === 'failed' || batch.phase === 'checking') {
      if (!work && id === changes[0]) work = batch
      continue
    }
    if (batch.phase === 'done' && Date.now() - Date.parse(ended.liveAt ?? ended.createdAt) < FIXED_SHOWN_MS) fixed.push(batch)
  }

  const cut = findings.find((f) => CUT_KINDS[f.type])
  return {
    mode: at.mode,
    host: new URL(audit.start_url).host,
    place: at.place,
    canChange,
    pages: { read: pages.length, gone: pages.filter((p) => p.status !== null && p.status >= 400).length, hidden: pages.filter((p) => isGood(p) && !p.indexable).length },
    rows,
    couldFix: agent ? 0 : rows.filter((r) => r.group !== 'small' && isListedKind(r.kind) && agentCanFix(r.kind)).length,
    work,
    busy,
    fixed,
    byHand: fixes.filter((f) => f.byOwner && f.fixedAt && f.fixedAt > checkedAt).map(itemOf),
    readers: readersView(checks, at.own, at.place),
    questions: at.own ? questions.filter((q) => q.state !== 'skipped').map((q) => questionRow(q, fixes, who.userId)) : null,
    ignored: ignored.map((i) => ({ key: i.key, kind: i.kind as FixKind, title: isListedKind(i.kind) ? kindCopy(i.kind).row(1, nameOf(i.url)) : nameOf(i.url), url: i.url, at: i.at })),
    cut: cut ? CUT_KINDS[cut.type] : null,
  }
}

/** The business's name as its own titles end with it ("Shop Online | Fernhill Flowers"), on two pages or more. Pure. */
export function siteName(titles: readonly (string | null | undefined)[]): string | null {
  const ends = new Map<string, number>()
  for (const t of titles) {
    const end = t?.match(/\s[|–—-]\s+([^|–—]{2,40})$/)?.[1].trim()
    if (end) ends.set(end, (ends.get(end) ?? 0) + 1)
  }
  const top = [...ends].sort((a, b) => b[1] - a[1])[0]
  return top && top[1] >= 2 ? top[0] : null
}

/** A row's second line for one place: "them" and "they" are said of several. */
const one = (why: string) => why.replace(/^They answer\b/, 'It answers').replace(/\bpress them\b/, 'press it')

export function readersView(checks: Awaited<ReturnType<typeof readersOf>>, own: boolean, place: string | null): ReadersView | null {
  if (!checks.length) return null
  const of = (bot: string) => checks.find((c) => c.bot === bot)
  const rows = READER_ROWS.flatMap((r) => {
    const c = of(r.bot)
    if (!c) return []
    const reason = {
      reads: r.as ?? r.bot,
      not_visited: r.as ?? `${r.bot}, allowed by robots.txt`,
      robots: `${r.bot}, turned away by robots.txt`,
      host: `${r.bot}, got an error from your host`,
      noindex: `${r.bot}, your home page asks not to be listed`,
    }[c.outcome]
    return [{ bot: r.bot, name: r.name, group: r.group, reason, outcome: c.outcome, reads: !turnedAway(c), lines: c.robotsLines }]
  })
  const training = TRAINING_BOTS.flatMap((b) => of(b.bot) ?? [])
  return { rows, training: training.length ? training.some((c) => c.robotsAllowed) : null, visited: own && checks.some((c) => c.outcome !== 'not_visited' && c.outcome !== 'robots') }
}

function questionRow(q: QuestionRecord, fixes: readonly FixRecord[], userId: string): QuestionRow {
  const put = fixes.find((f) => f.kind === 'questions' && f.pages.some((p) => p.key === q.id))
  return {
    id: q.id,
    question: q.question,
    state: q.state,
    asked: askedWords(q),
    page: q.pageUrl ? { url: q.pageUrl, name: q.pageTitle ?? pageName({ url: q.pageUrl }) } : null,
    note: noteFor(q, userId),
    answer: q.answer,
    put: put?.state === 'fixed' || put?.state === 'not_showing' ? 'online' : put?.state === 'ready' || put?.state === 'preparing' ? 'waiting' : null,
  }
}

