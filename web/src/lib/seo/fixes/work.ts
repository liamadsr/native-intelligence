/**
 * The fix list's work, from Fix to "seen on your live website". All of it is
 * the website change flow (src/lib/website): one open change per website, one
 * approval card, one merge of exactly the version shown, one undo.
 *
 *   start    {@link startFixes}: a person's own press. A website_change with a
 *            `seo_fix` row per kind, then the background:
 *   prepare  {@link prepareFixes}: the live pages read again, the words
 *            written (./plan.ts), a coding run with the decided brief.
 *            Its pull request is checked in ./settle.ts, and the card raised.
 *   review   {@link leaveOut}, {@link changeWords}: the branch made again
 *            without that fix, or with those words, and the yes asked for the
 *            new version. {@link dontUse} and {@link stopPreparing} end it.
 *   yes      {@link putOnline}: the card's own accept, as a click. Refused
 *            while the website's own code moved under a fix.
 *   read     {@link secondRead}: the finding's own check on the live page.
 *   undo     {@link undoFixes}: GitHub's revert, and the person's press is its
 *            yes. {@link tryAgain} and {@link dropFailed} after a failure.
 *
 * Nothing here runs for a schedule or a model: every start is a person's.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { requestAgentRunCancel } from '@/lib/agent-run/request-run-cancel'
import { settleAttentionCard } from '@/lib/attention/settle-card'
import { businessName } from '@/lib/customers/store'
import { SEO_FIX_PREVIEW, SEO_FIX_REQUESTED } from '@/lib/inngest/client'
import { storedGithubToken } from '@/lib/oauth/github-token'
import { failChange, raiseMergeCard } from '@/lib/website/approval'
import { buildAgainPull, changeCommits, mergeableSoon, movedFiles, rebuildBranch, type ChangeCommit, type Rebuild } from '@/lib/website/branch'
import { closePull, findPreviewUrl, type GithubDeps } from '@/lib/website/github'
import { launchRun, siteFor, startUndo, type StartDeps, type Who } from '@/lib/website/start'
import { getChange, getSite, insertChange, recentChanges, updateChange } from '@/lib/website/store'
import type { WebsiteChange, WebsiteSite } from '@/lib/website/types'
import { getSiteAudit } from '../audit/queries'
import { READERS } from '../audit/reader-names'
import { BY_PLACE, fixesBrief } from './brief'
import { titleOf } from './copy'
import { findingsOf, isGood, pagesOf } from './findings'
import { findingKey, siteHost } from './keys'
import { KIND_ORDER, agentCanFix, isListedKind } from './kinds'
import { liveReader, lookAgain, opens, type LiveReader } from './live'
import { pageName } from './page-name'
import { PAGES_PER_FIX, placeholder, planFix } from './plan'
import { fixesAbout, restamp, sendFixEvent, summaryOf } from './settle'
import { auditSite } from './site'
import { dealtWith, fixesOfChange, fixesOfHost, ignoredOf, insertFixes, questionsOf, readersOf, updateFix, updateQuestion, type FixRecord } from './store'
import type { FixKind, FixPage } from './types'
import type { WordsDeps } from './words'

type Svc = SupabaseClient

export interface WorkDeps extends StartDeps {
  live?: LiveReader
  words?: WordsDeps
  event?: typeof sendFixEvent
  /** The card's accept or dismiss, as the person's own click. */
  settle?: (svc: Svc, userId: string, cardId: string, action: 'accept' | 'dismiss') => Promise<{ ok: boolean; error?: string }>
  raise?: typeof raiseMergeCard
  wait?: (ms: number) => Promise<void>
  cancelRun?: typeof requestAgentRunCancel
}

export type Done = { ok: true; changeId?: string } | { ok: false; code: string; error: string }
const no = (code: string, error: string): { ok: false; code: string; error: string } => ({ ok: false, code, error })

const REFUSED: Record<string, string> = {
  NO_SITE: 'Connect your website first.',
  NOT_CONNECTOR: 'Only the person who connected the website can change it.',
  NOT_ALLOWED: 'Only an owner or admin of the workspace can change its website.',
  OPEN_CHANGE: 'Your website takes one change at a time, and another one is open.',
  NO_GITHUB: 'GitHub is no longer connected. Connect it again in Settings, then try once more.',
  NOTHING_TO_UNDO: 'There’s nothing to take off: GitHub doesn’t have that change as merged.',
  REVERT_FAILED: 'GitHub couldn’t take these off by itself, usually because something on the same lines changed since. Ask me in chat to undo them by hand.',
}
const refusal = (out: { code?: unknown; error?: unknown }) => no(String(out.code ?? 'FAILED'), REFUSED[String(out.code)] ?? 'I couldn’t do that just now. Nothing on your website changed.')

async function github(svc: Svc, site: WebsiteSite, deps: WorkDeps): Promise<GithubDeps | null> {
  const token = await (deps.token ?? storedGithubToken)(svc, site.connectedBy)
  return token ? (deps.github?.(token) ?? { token }) : null
}

async function settleCard(svc: Svc, userId: string, cardId: string, action: 'accept' | 'dismiss'): Promise<{ ok: boolean; error?: string }> {
  const res = await settleAttentionCard(svc, userId, { id: cardId, action }, { actor: 'person', ownerMemberId: await memberOf(svc, cardId, userId) })
  const body = (await res.json().catch(() => null)) as { success?: boolean; error?: unknown } | null
  // A yes that ran and failed answers 200 with success: false.
  return { ok: res.ok && body?.success !== false, error: typeof body?.error === 'string' ? body.error : undefined }
}

/** The person's own member row, when the card is theirs; else an id that matches nothing. */
async function memberOf(svc: Svc, cardId: string, userId: string): Promise<string> {
  const { data } = await svc.from('attention_item').select('member_id, member:member_id(user_id)').eq('id', cardId).maybeSingle()
  const row = data as { member_id?: string; member?: { user_id?: string } | Array<{ user_id?: string }> | null } | null
  const owner = Array.isArray(row?.member) ? row?.member[0]?.user_id : row?.member?.user_id
  return row?.member_id && owner === userId ? row.member_id : '00000000-0000-0000-0000-000000000000'
}

async function cardOf(svc: Svc, change: WebsiteChange): Promise<string | null> {
  if (!change.approvalId) return null
  const { data } = await svc.from('tool_approval').select('card_id').eq('id', change.approvalId).eq('workspace_id', change.workspaceId).maybeSingle()
  return (data as { card_id?: string | null } | null)?.card_id ?? null
}

/** The batch the person is acting on: theirs, and carrying fixes. */
interface Batch {
  change: WebsiteChange
  site: WebsiteSite
  fixes: FixRecord[]
}
async function batch(svc: Svc, who: Who, changeId: string): Promise<Batch | null> {
  const change = await getChange(svc, who.workspaceId, changeId)
  const site = change ? await getSite(svc, who.workspaceId, change.siteId) : null
  if (!change || !site || site.connectedBy !== who.userId) return null
  const fixes = await fixesOfChange(svc, who.workspaceId, changeId)
  return fixes.length ? { change, site, fixes } : null
}
const GONE = no('NOT_FOUND', 'These fixes aren’t here any more.')

// ── Start ────────────────────────────────────────────────────────────────────

const PLACES_PER_CHANGE = 60

export interface StartInput {
  auditId: string
  kinds: readonly string[]
  /** For `training`: whether companies may train on the pages. */
  letTraining?: boolean
}

export async function startFixes(svc: Svc, who: Who, input: StartInput, deps: WorkDeps = {}): Promise<Done> {
  const audit = await getSiteAudit(svc, who.workspaceId, input.auditId)
  if (!audit) return no('NOT_FOUND', 'That check isn’t here any more.')
  const at = await auditSite(svc, who.workspaceId, audit.start_url)
  if (at.mode !== 'github' || !at.site) return no('NOT_HERE', 'I can only change a website that’s connected through GitHub.')
  const kinds = KIND_ORDER.filter((k) => input.kinds.includes(k) && (agentCanFix(k) || k === 'questions'))
  if (!kinds.length) return no('NOTHING', 'There’s nothing here I can fix.')
  const allowed = await siteFor(svc, who)
  if (!allowed.ok) return refusal(allowed.outcome as { code?: unknown })

  const places = await placesFor(svc, who.workspaceId, { id: audit.id, host: at.host, at: audit.completed_at ?? audit.created_at, origin: new URL(audit.start_url).origin }, kinds, input.letTraining)
  // One change holds what a person can look through and a branch can carry (a commit per place); the rest stay on the list for the next one.
  let room = PLACES_PER_CHANGE
  for (const k of kinds) {
    const all = places.get(k)
    if (!all || !BY_PLACE(k)) continue
    places.set(k, all.slice(0, room))
    room -= places.get(k)!.length
  }
  const wanted = kinds.filter((k) => places.get(k)?.length)
  if (!wanted.length) return no('NOTHING', 'There’s nothing left to fix here.')
  const titles = wanted.map((k) => titleOf(k, places.get(k)!))
  const made = await insertChange(svc, { workspaceId: who.workspaceId, siteId: allowed.site.id, kind: 'edit', request: `From your site audit: ${titles.join('; ')}`, requestedBy: who.userId })
  if (!made.ok) return refusal({ code: 'OPEN_CHANGE' })
  try {
    await insertFixes(svc, wanted.map((kind, i) => ({ workspaceId: who.workspaceId, host: at.host, auditId: audit.id, changeId: made.change.id, kind, position: i + 1, pages: places.get(kind)!, createdBy: who.userId })))
    await (deps.event ?? sendFixEvent)(SEO_FIX_REQUESTED, { workspaceId: who.workspaceId, changeId: made.change.id }, `seo-fix:${made.change.id}`)
  } catch (err) {
    await updateChange(svc, who.workspaceId, made.change.id, { state: 'failed', error: 'it never started' }, ['preparing']).catch(() => null)
    throw err
  }
  return { ok: true, changeId: made.change.id }
}

/** The findings a fix of each kind is for: still on the list, neither ignored nor fixed since. */
async function placesFor(svc: Svc, workspaceId: string, audit: { id: string; host: string; at: string; origin: string }, kinds: readonly FixKind[], letTraining?: boolean): Promise<Map<FixKind, FixPage[]>> {
  const [findings, ignored, before, pages] = await Promise.all([
    findingsOf(svc, workspaceId, audit.id, kinds),
    ignoredOf(svc, workspaceId, audit.host),
    fixesOfHost(svc, workspaceId, audit.host),
    pagesOf(svc, workspaceId, audit.id),
  ])
  const settled = new Set([...ignored.map((i) => i.key), ...before.filter((f) => dealtWith(f, audit.at)).flatMap((f) => f.pages.map((p) => p.key))])
  const names = new Map(pages.map((p) => [p.url, pageName(p)]))
  const out = new Map<FixKind, FixPage[]>()
  for (const f of findings) {
    if (settled.has(f.key)) continue
    const list = out.get(f.type as FixKind) ?? []
    if (list.length < PAGES_PER_FIX) list.push(placeholder(f, names.get(f.url) ?? pageName({ url: f.url })))
    out.set(f.type as FixKind, list)
  }
  const robots = new URL('/robots.txt', audit.origin).href
  if (kinds.includes('readers')) {
    const blocked = (await readersOf(svc, workspaceId, audit.id)).filter((c) => c.outcome === 'robots' && READERS.some((r) => r.bot === c.bot))
    out.set('readers', blocked.map((c) => ({ key: findingKey('readers', robots, c.bot), url: robots, where: 'robots.txt', now: '', new: null, target: c.bot, letIn: true })).filter((p) => !settled.has(p.key)))
  }
  if (kinds.includes('training') && letTraining !== undefined) out.set('training', [{ key: findingKey('training', robots), url: robots, where: 'robots.txt', now: '', new: null, letIn: letTraining }])
  if (kinds.includes('questions')) {
    const home = pages.find((p) => pathname(p.url) === '/')?.url ?? `${audit.origin}/`
    const put = new Set(before.filter((f) => f.kind === 'questions' && (f.state === 'fixed' || f.state === 'not_showing')).flatMap((f) => f.pages.map((p) => p.key)))
    const answered = (await questionsOf(svc, workspaceId, audit.host)).filter((q) => q.state === 'open' && q.answer && !put.has(q.id))
    out.set('questions', answered.slice(0, PAGES_PER_FIX).map((q) => {
      const url = q.pageUrl ?? home
      return { key: q.id, url, where: `${names.get(url) ?? pageName({ url })}, under “Questions people ask”`, now: 'Nothing about this', new: q.answer, question: q.question }
    }))
  }
  // What a shared title or text was: without it, "is it still shared" can't be asked of one page.
  for (const k of ['duplicate-title', 'duplicate-meta-description', 'duplicate-content'] as const) {
    const found = out.get(k)
    if (found?.length) out.set(k, await withWas(svc, workspaceId, audit.id, k, found))
  }
  return out
}

const pathname = (url: string) => {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

// ── Prepare (background) ─────────────────────────────────────────────────────

/** Decide every fix from the live pages and start the coding run. A batch with nothing left to do ends as failed, with why. */
export async function prepareFixes(svc: Svc, args: { workspaceId: string; changeId: string }, deps: WorkDeps = {}): Promise<{ started: boolean }> {
  const change = await getChange(svc, args.workspaceId, args.changeId)
  if (!change || change.state !== 'preparing' || change.agentRunId || change.prNumber) return { started: false }
  const site = await getSite(svc, args.workspaceId, change.siteId)
  const fixes = (await fixesOfChange(svc, args.workspaceId, change.id)).filter((f) => f.state === 'preparing')
  if (!site?.siteUrl || !fixes.length) return { started: false }
  const who = { userId: change.requestedBy, workspaceId: args.workspaceId }
  const pages = fixes[0].auditId ? await pagesOf(svc, args.workspaceId, fixes[0].auditId) : []
  const origin = pages[0] ? new URL(pages[0].url).origin : new URL(site.siteUrl).origin
  const name = await businessName(svc, args.workspaceId)
  const live = deps.live ?? liveReader()
  const choices = pages.filter((p) => isGood(p) && p.indexable).map((p) => ({ url: p.url, title: p.title, h1: p.h1 }))
  const titles = pages.flatMap((p) => (p.title ? [p.title] : []))
  const decided: Array<{ number: number; kind: FixKind; title: string; pages: FixPage[] }> = []
  let nothing = true
  for (const fix of fixes) {
    const planned = await planFix(svc, who, fix, { origin, visit: false, name, choices, titles }, live, deps.words)
    const placed = planned.pages.map((p, i) => ({ ...p, n: i + 1 }))
    if (!placed.length) {
      await updateFix(svc, args.workspaceId, fix.id, { state: 'cant', reason: planned.reason ?? 'It’s already mended on your live website.' })
      nothing &&= !planned.reason
      continue
    }
    nothing = false
    await updateFix(svc, args.workspaceId, fix.id, { pages: placed, reason: planned.reason })
    decided.push({ number: fix.position, kind: fix.kind, title: titleOf(fix.kind, placed), pages: placed })
  }
  if (!decided.length) {
    await updateChange(svc, args.workspaceId, change.id, { state: 'failed', error: nothing ? 'These are already mended on your live website. Check it again to bring the list up to date.' : 'I couldn’t prepare any of these.' }, ['preparing'])
    return { started: false }
  }
  // Stopped while the pages were being read.
  if ((await getChange(svc, args.workspaceId, change.id))?.state !== 'preparing') return { started: false }
  const request = fixesBrief({ businessName: name, site, fixes: decided })
  const out = await launchRun(svc, who, site, { ...change, request }, `Website fixes: ${decided.map((d) => d.title).join('; ')}`.slice(0, 120), deps)
  return { started: out.success }
}

export async function stopPreparing(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  const moved = await updateChange(svc, who.workspaceId, changeId, { state: 'declined' }, ['preparing'])
  if (!moved) return no('MOVED_ON', 'They’re ready already. Have a look at them.')
  if (moved.agentRunId) await (deps.cancelRun ?? requestAgentRunCancel)({ runId: moved.agentRunId, workspaceId: who.workspaceId }).catch(() => false)
  await closeQuietly(svc, at.site, moved, deps)
  return { ok: true }
}

async function closeQuietly(svc: Svc, site: WebsiteSite, change: WebsiteChange, deps: WorkDeps): Promise<void> {
  const gh = change.prNumber ? await github(svc, site, deps) : null
  if (gh && change.prNumber) await closePull(gh, site.repoFullName, change.prNumber, 'Not used. Nothing on the website changed.').catch(() => undefined)
}

// ── Review ───────────────────────────────────────────────────────────────────

/** The branch made again, and the yes asked for its new head. The change is held in `preparing` meanwhile, so two presses can't both do it. */
async function remake(svc: Svc, at: { change: WebsiteChange; site: WebsiteSite }, how: Rebuild, after: () => Promise<void>, deps: WorkDeps): Promise<Done> {
  const { change, site } = at
  const gh = await github(svc, site, deps)
  if (!gh || !change.prNumber || !change.headSha) return refusal({ code: 'NO_GITHUB' })
  const held = await updateChange(svc, change.workspaceId, change.id, { state: 'preparing' }, ['awaiting_yes'])
  if (!held) return no('MOVED_ON', 'These aren’t waiting for you any more.')
  const made = await rebuildBranch(gh, site.repoFullName, change.prNumber, how, change.headSha).catch(() => ({ ok: false as const, status: 0, error: 'GitHub did not answer' }))
  if (!made.ok) {
    await updateChange(svc, change.workspaceId, change.id, { state: 'awaiting_yes' }, ['preparing'])
    return no('CANT_SPLIT', made.error.startsWith('those words') ? 'I couldn’t find those words in your website’s code to change them. Leave this one out, and ask me in chat.' : 'I couldn’t change that one on its own: it shares lines with another fix. Use all of them, or none.')
  }
  await after()
  if (!(await restamp(svc, change, site, gh, made.value.headSha))) {
    await failChange(svc, change, site, 'GitHub would not show the fixes', { notify: async () => undefined })
    return no('FAILED', 'I changed it, and then GitHub wouldn’t show me the result. Nothing on your website changed.')
  }
  // The card for the version that is gone: no yes on it could merge anything, and nobody should be asked it.
  if (change.approvalId) {
    await svc.from('tool_approval').update({ status: 'expired', decided_at: new Date().toISOString() }).eq('id', change.approvalId).eq('workspace_id', change.workspaceId).eq('status', 'pending')
    const card = await cardOf(svc, change)
    if (card) await svc.from('attention_item').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', card).eq('status', 'pending')
  }
  const left = (await fixesOfChange(svc, change.workspaceId, change.id)).filter((f) => f.state === 'ready')
  await updateChange(svc, change.workspaceId, change.id, { approval_id: null, head_sha: made.value.headSha, preview_url: null, summary: summaryOf(left) }, ['preparing'])
  const raised = await (deps.raise ?? raiseMergeCard)(svc, { workspaceId: change.workspaceId, changeId: change.id, madeHead: made.value.headSha, announce: false }, deps)
  if (!raised.ok) return no('FAILED', 'I changed it, and then couldn’t ask for your yes. Try again in a few minutes.')
  await (deps.event ?? sendFixEvent)(SEO_FIX_PREVIEW, { workspaceId: change.workspaceId, changeId: change.id, head: made.value.headSha }, `seo-fix-preview:${change.id}:${made.value.headSha}`)
  return { ok: true, changeId: change.id }
}

export async function leaveOut(svc: Svc, who: Who, changeId: string, fixIds: readonly string[], deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  const out = at.fixes.filter((f) => f.state === 'ready' && fixIds.includes(f.id))
  if (!out.length) return GONE
  if (out.length === at.fixes.filter((f) => f.state === 'ready').length) return dontUse(svc, who, changeId, deps)
  const numbers = new Set(out.map((f) => f.position))
  return remake(svc, at, { without: (c) => c.fix !== null && numbers.has(c.fix) }, async () => {
    for (const f of out) await updateFix(svc, who.workspaceId, f.id, { state: 'left_out' }, ['ready'])
  }, deps)
}

/** One place of a fix left out (one answer of several); the last one left takes the whole fix. */
export async function leaveOutPlace(svc: Svc, who: Who, changeId: string, input: { fixId: string; key: string }, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  const fix = at?.fixes.find((f) => f.id === input.fixId && f.state === 'ready')
  const page = fix?.pages.find((p) => p.key === input.key)
  if (!at || !fix || !page) return GONE
  if (fix.pages.length === 1) return leaveOut(svc, who, changeId, [fix.id], deps)
  if (!page.n || !BY_PLACE(fix.kind)) return no('NOT_ALONE', 'This one goes with the others. Leave out all of them, or none.')
  return remake(svc, at, { without: (c) => c.fix === fix.position && c.place === page.n }, async () => {
    await updateFix(svc, who.workspaceId, fix.id, { pages: fix.pages.filter((p) => p !== page) })
  }, deps)
}

const WORDS_MAX: Partial<Record<FixKind, number>> = { questions: 1_200 }

export async function changeWords(svc: Svc, who: Who, changeId: string, input: { fixId: string; key: string; words: string }, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  const fix = at?.fixes.find((f) => f.id === input.fixId && f.state === 'ready')
  const page = fix?.pages.find((p) => p.key === input.key)
  if (!at || !fix || !page?.new) return GONE
  const words = input.words.replace(/\s+/g, ' ').trim()
  if (!words) return no('EMPTY', 'Write what it should say, or leave this one out.')
  if (words.length > (WORDS_MAX[fix.kind] ?? 300)) return no('TOO_LONG', 'That’s too long for here.')
  if (!editable(fix.kind)) return no('NOT_WORDS', 'There are no words to change in this one.')
  if (words === page.new) return { ok: true, changeId }
  if (fix.kind === 'broken-internal-link') {
    if (!/^\/[^\s"'<>\\]*$/.test(words) || words.startsWith('//')) return no('NOT_A_PAGE', 'Write the page’s address on your site, like /shop.')
    const target = await (deps.live ?? liveReader()).page(new URL(words, page.url).href).catch(() => null)
    if (!target || !opens(target)) return no('NOT_A_PAGE', 'That page doesn’t open. Pick one that does.')
  }
  const old = page.new
  return remake(svc, at, { words: { at: (c: ChangeCommit) => c.fix === fix.position && c.place === (page.n ?? null), from: old, to: words } }, async () => {
    await updateFix(svc, who.workspaceId, fix.id, { pages: fix.pages.map((p) => (p === page ? { ...p, new: words, byPerson: true } : p)) })
    if (fix.kind === 'questions') await updateQuestion(svc, who.workspaceId, page.key, { answer: words, answer_from: 'owner', answered_by: who.userId, answered_at: new Date().toISOString() })
  }, deps)
}

/** Kinds whose `new` is on the website as it stands, so a person can write their own: words, or where a link goes. */
export function editable(kind: FixKind): boolean {
  return kind === 'questions' || kind === 'broken-internal-link' || kind === 'missing-h1' || /title|description/.test(kind)
}

export async function dontUse(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  const card = at.change.state === 'awaiting_yes' ? await cardOf(svc, at.change) : null
  if (!card) return no('MOVED_ON', 'These aren’t waiting for you any more.')
  // The card's own no: it declines the change and closes its pull request.
  const out = await (deps.settle ?? settleCard)(svc, who.userId, card, 'dismiss')
  return out.ok ? { ok: true } : no('FAILED', 'I couldn’t do that just now. Nothing on your website changed.')
}

// ── Yes ──────────────────────────────────────────────────────────────────────

/** Mark the fixes whose files the website's own branch changed since they were written. True when there are any. */
async function markMoved(svc: Svc, at: { change: WebsiteChange; site: WebsiteSite; fixes: FixRecord[] }, gh: GithubDeps): Promise<boolean> {
  const read = await changeCommits(gh, at.site.repoFullName, at.change.prNumber!)
  if (!read.ok) return false
  const moved = await movedFiles(gh, at.site.repoFullName, read.value.base, at.site.defaultBranch)
  if (!moved.ok || !moved.value.size) return false
  let any = false
  for (const fix of at.fixes.filter((f) => f.state === 'ready')) {
    const files = read.value.commits.filter((c) => c.fix === fix.position).flatMap((c) => c.files.flatMap((f) => [f.path, f.from]))
    const when = files.map((f) => (f ? moved.value.get(f) : undefined)).find(Boolean)
    if (!when) continue
    any = true
    await updateFix(svc, at.change.workspaceId, fix.id, { moved_at: when })
  }
  return any
}

export async function putOnline(svc: Svc, who: Who, changeId: string, headSha: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  const { change, site } = at
  if (change.state !== 'awaiting_yes' || !change.prNumber) return no('MOVED_ON', 'These aren’t waiting for you any more.')
  if (change.headSha !== headSha) return no('CHANGED', 'These changed since you opened the page. Have a look at them again.')
  const gh = await github(svc, site, deps)
  if (!gh) return refusal({ code: 'NO_GITHUB' })
  const MOVED = no('PAGE_MOVED', 'Your website changed after I got these ready. I haven’t put anything online.')
  if (await markMoved(svc, at, gh)) return MOVED
  const fits = await mergeableSoon(gh, site.repoFullName, change.prNumber, headSha, deps.wait)
  if (fits === false) {
    for (const f of at.fixes.filter((x) => x.state === 'ready')) await updateFix(svc, who.workspaceId, f.id, { moved_at: new Date().toISOString() })
    return MOVED
  }
  return sayYes(svc, who, change, deps)
}

/** The card's own yes, as the person's click: it merges exactly the version it shows. */
async function sayYes(svc: Svc, who: Who, change: WebsiteChange, deps: WorkDeps): Promise<Done> {
  const card = await cardOf(svc, change)
  if (!card) return no('MOVED_ON', 'These aren’t waiting for you any more.')
  const out = await (deps.settle ?? settleCard)(svc, who.userId, card, 'accept')
  return out.ok ? { ok: true, changeId: change.id } : no('NOT_ONLINE', 'They couldn’t go online. Your website is the way it was before.')
}

/** The website moved under them: these end, and the same fixes are written again from the pages as they are now. */
export async function prepareAgain(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  const auditId = at.fixes.find((f) => f.auditId)?.auditId
  if (!auditId) return no('NOT_FOUND', 'The check these came from was deleted. Check your website again.')
  const wanted = at.fixes.filter((f) => f.state !== 'left_out')
  if (at.change.state === 'awaiting_yes') {
    const ended = await dontUse(svc, who, changeId, deps)
    if (!ended.ok) return ended
  }
  return startFixes(svc, who, { auditId, kinds: wanted.map((f) => f.kind), letTraining: wanted.find((f) => f.kind === 'training')?.pages[0]?.letIn }, deps)
}

// ── After a failure ──────────────────────────────────────────────────────────

/** Merged, and the host's build failed: the same version, built once more. Anything earlier: written again. */
export async function tryAgain(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  if (at.change.state !== 'failed') return no('MOVED_ON', 'These aren’t stuck any more.')
  if (!at.change.mergedAt) return prepareAgain(svc, who, changeId, deps)
  return turn(svc, who, at, true, deps)
}

/** The host builds the website's code as it is once more. `again`: the change whose build failed. */
async function buildAgain(svc: Svc, who: Who, at: Batch, again: WebsiteChange, deps: WorkDeps): Promise<Done> {
  const allowed = await siteFor(svc, who)
  if (!allowed.ok) return refusal(allowed.outcome as { code?: unknown })
  const gh = await github(svc, at.site, deps)
  if (!gh) return refusal({ code: 'NO_GITHUB' })
  const undo = again.kind === 'revert'
  const made = await insertChange(svc, { workspaceId: who.workspaceId, siteId: at.site.id, kind: undo ? 'revert' : 'edit', request: again.request, requestedBy: who.userId, summary: again.summary, ...(undo ? { revertsChangeId: again.revertsChangeId } : {}) })
  if (!made.ok) return refusal({ code: 'OPEN_CHANGE' })
  const pull = await buildAgainPull(gh, at.site.repoFullName, {
    branch: at.site.defaultBranch,
    name: `native-intelligence/build-again-${made.change.id.slice(0, 8)}`,
    title: 'Build the website again',
    body: `Owner summary: ${again.summary ?? 'The fixes from your site audit.'}\n\nChanges no file: it asks the host to build the version that failed once more.`,
  })
  if (!pull.ok) {
    await updateChange(svc, who.workspaceId, made.change.id, { state: 'failed', error: pull.error }, ['preparing'])
    return no('FAILED', 'I couldn’t ask your host to build it again just now.')
  }
  await updateChange(svc, who.workspaceId, made.change.id, { pr_number: pull.value.number, pr_url: pull.value.url }, ['preparing'])
  if (!undo) for (const f of at.fixes.filter((x) => x.state === 'ready')) await updateFix(svc, who.workspaceId, f.id, { change_id: made.change.id })
  return raiseAndSayYes(svc, who, made.change.id, deps)
}

/** Ask for the yes and give it: the person's press was for exactly this. Nothing is said elsewhere. */
async function raiseAndSayYes(svc: Svc, who: Who, changeId: string, deps: WorkDeps): Promise<Done> {
  const raised = await (deps.raise ?? raiseMergeCard)(svc, { workspaceId: who.workspaceId, changeId, announce: false }, deps)
  const change = raised.ok ? await getChange(svc, who.workspaceId, changeId) : null
  if (!change?.prNumber || !change.headSha) return no('FAILED', 'GitHub didn’t take it just now. Nothing on your website changed.')
  const site = await getSite(svc, who.workspaceId, change.siteId)
  const gh = site ? await github(svc, site, deps) : null
  if (site && gh) await mergeableSoon(gh, site.repoFullName, change.prNumber, change.headSha, deps.wait)
  return sayYes(svc, who, change, deps)
}

/** Give up on fixes that failed. Merged ones are in the website's code and would go online with its next build, so they are taken out. */
export async function dropFailed(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  if (at.change.state !== 'failed') return no('MOVED_ON', 'These aren’t stuck any more.')
  if (at.change.mergedAt) return undoFixes(svc, who, changeId, deps)
  for (const f of at.fixes) await updateFix(svc, who.workspaceId, f.id, { state: 'left_out' }, ['preparing', 'ready', 'cant'])
  await closeQuietly(svc, at.site, at.change, deps)
  return { ok: true }
}

// ── Undo ─────────────────────────────────────────────────────────────────────

/** Take a batch off the website, or put an undone one back (the undo's own undo). The press is the yes. */
export async function undoFixes(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const at = await batch(svc, who, changeId)
  if (!at) return GONE
  return turn(svc, who, at, at.fixes.some((f) => f.state === 'undone'), deps)
}

/**
 * Have the batch on the website, or off it. Which way the code stands is read
 * from the chain of merged changes (the batch, its undo, the undo's undo…), so
 * a second press after a failed build never turns it the other way.
 */
async function turn(svc: Svc, who: Who, at: Batch, on: boolean, deps: WorkDeps): Promise<Done> {
  const recent = (await recentChanges(svc, who.workspaceId, at.site.id, 50)).filter((c) => c.mergedAt)
  let target = at.fixes.find((f) => f.carrierChangeId)?.carrierChangeId ?? at.change.id
  // The build that counts is the link's newest; the lines are in its first (the others only built again).
  let built: WebsiteChange | undefined = at.change
  let stands = true
  for (let links = recent.filter((c) => c.revertsChangeId === target); links.length; links = recent.filter((c) => c.revertsChangeId === target)) {
    built = links[0]
    target = links.at(-1)!.id
    stands = !stands
  }
  if (stands === on) return built.state === 'failed' ? buildAgain(svc, who, at, built, deps) : no('MOVED_ON', on ? 'They’re on your website already.' : 'They’re off your website already.')
  const out = await startUndo(svc, who, { changeId: target }, { ...deps, send: async () => undefined })
  if (!out.success) return refusal(out)
  return raiseAndSayYes(svc, who, String(out.change_id), deps)
}

// ── The second read ──────────────────────────────────────────────────────────

/**
 * Read the live pages again after a change went online. `last` says this look
 * is the one that counts: what isn't there then is "not showing yet" and
 * looked at once more in an hour; missed again, it goes back on the list. A
 * page that didn't answer was not looked at: that is no miss (`unread`).
 */
export async function secondRead(svc: Svc, args: { workspaceId: string; changeId: string; last: boolean }, deps: WorkDeps = {}): Promise<{ done: boolean; unread?: boolean }> {
  const change = await getChange(svc, args.workspaceId, args.changeId)
  const about = change ? await fixesAbout(svc, change) : null
  if (!change || change.state !== 'live' || !about) return { done: true }
  const nowIso = new Date().toISOString()
  const live = deps.live ?? liveReader()
  let done = true
  let unread = false
  // Taken off since, and only an undo's own undo puts a fix back: an older look that comes late changes nothing.
  const back = change.kind === 'revert'
  for (const fix of about.fixes) {
    if (!about.on) {
      if (fix.state === 'undone' || fix.state === 'left_out' || fix.state === 'cant') continue
      await updateFix(svc, args.workspaceId, fix.id, { state: 'undone', checked_at: nowIso, look_again_at: null, misses: 0 })
      continue
    }
    if (fix.state !== 'ready' && fix.state !== 'not_showing' && !(back && fix.state === 'undone')) continue
    const look = await lookAgain(live, fix.kind, fix.pages, { origin: originOf(fix), visit: true })
    if (look.fixed) {
      await updateFix(svc, args.workspaceId, fix.id, { state: 'fixed', pages: look.pages, checked_at: nowIso, fixed_at: nowIso, look_again_at: null, misses: 0 }, [fix.state])
      if (fix.kind === 'questions') for (const p of look.pages) await updateQuestion(svc, args.workspaceId, p.key, { state: 'answered', page_url: p.url, page_title: p.where.split(', under ')[0], page_quote: p.new?.slice(0, 600) ?? null }).catch(() => null)
      continue
    }
    done = false
    if (!args.last) {
      await updateFix(svc, args.workspaceId, fix.id, { pages: look.pages, checked_at: nowIso }, [fix.state])
      continue
    }
    const missed = look.pages.filter((p) => p.seen !== 'fixed').length > look.unread
    unread ||= !missed
    const misses = fix.misses + (missed ? 1 : 0)
    await updateFix(svc, args.workspaceId, fix.id, {
      state: misses >= 2 ? 'back' : 'not_showing',
      pages: look.pages,
      checked_at: nowIso,
      misses,
      look_again_at: misses >= 2 ? null : new Date(Date.now() + 3_600_000).toISOString(),
    }, [fix.state])
  }
  return { done, ...(unread ? { unread } : {}) }
}

const originOf = (fix: FixRecord) => {
  const url = fix.pages[0]?.url
  return url ? new URL(url).origin : `https://${fix.host}`
}

/** "Look now": the fixes of a batch that aren't showing, read again at once. A miss here counts for nothing. */
export async function lookNow(svc: Svc, who: Who, changeId: string, deps: WorkDeps = {}): Promise<Done> {
  const fixes = (await fixesOfChange(svc, who.workspaceId, changeId)).filter((f) => f.state === 'not_showing')
  if (!fixes.length) return GONE
  await secondRead(svc, { workspaceId: who.workspaceId, changeId, last: false }, deps)
  return { ok: true, changeId }
}

/** The preview of a version made from the page, once the host has one. True when there is nothing left to wait for. */
export async function attachPreview(svc: Svc, args: { workspaceId: string; changeId: string; head: string }, deps: WorkDeps = {}): Promise<boolean> {
  const change = await getChange(svc, args.workspaceId, args.changeId)
  if (!change || !['preparing', 'awaiting_yes'].includes(change.state)) return true
  if (change.headSha && change.headSha !== args.head) return true
  const site = await getSite(svc, args.workspaceId, change.siteId)
  const gh = site ? await github(svc, site, deps) : null
  if (!site || !gh) return true
  const found = await findPreviewUrl(gh, site.repoFullName, args.head)
  if (found.state === 'failure') return true
  if (found.state !== 'success' || !found.url || change.state !== 'awaiting_yes') return false
  await updateChange(svc, args.workspaceId, change.id, { preview_url: found.url }, ['awaiting_yes'])
  return true
}

// ── Done by the person ───────────────────────────────────────────────────────

/** "I did it, look again": the finding's own check, on any website. What passes is kept as fixed by them. */
export async function lookAtMine(svc: Svc, who: Who, auditId: string, kind: string, deps: WorkDeps = {}): Promise<Done & { fixed?: number; left?: number }> {
  const audit = await getSiteAudit(svc, who.workspaceId, auditId)
  if (!audit || !isListedKind(kind) || kind === 'questions') return GONE
  const origin = new URL(audit.start_url).origin
  const at = await auditSite(svc, who.workspaceId, audit.start_url)
  const host = siteHost(audit.start_url)!
  let places: FixPage[]
  if (kind === 'readers_host') {
    const robots = new URL('/robots.txt', origin).href
    places = (await readersOf(svc, who.workspaceId, auditId)).filter((c) => c.outcome === 'host').map((c) => ({ key: findingKey(kind, robots, c.bot), url: robots, where: 'Your host', now: '', new: null, target: c.bot }))
  } else places = (await placesFor(svc, who.workspaceId, { id: audit.id, host, at: audit.completed_at ?? audit.created_at, origin }, [kind])).get(kind) ?? []
  if (!places.length) return GONE
  const look = await lookAgain(deps.live ?? liveReader(), kind, places, { origin, visit: at.own })
  if (look.unread === places.length) return no('NOT_READ', 'Your website didn’t answer just now. Try again in a minute.')
  const mended = look.pages.filter((p) => p.seen === 'fixed')
  const now = new Date().toISOString()
  if (mended.length) await insertFixes(svc, [{ workspaceId: who.workspaceId, host, auditId, changeId: null, kind, position: 0, state: 'fixed', byOwner: true, pages: mended, createdBy: who.userId, checkedAt: now, fixedAt: now }])
  return { ok: true, fixed: mended.length, left: places.length - mended.length }
}

/** What a shared title, description or text was when the site was read: the check compares with it. */
async function withWas(svc: Svc, workspaceId: string, auditId: string, kind: string, places: FixPage[]): Promise<FixPage[]> {
  const column = kind === 'duplicate-title' ? 'title' : kind === 'duplicate-meta-description' ? 'meta_description' : 'content_hash'
  const { data } = await svc.from('seo_audit_page').select(`url, ${column}`).eq('workspace_id', workspaceId).eq('audit_id', auditId).in('url', places.map((p) => p.url))
  const was = new Map(((data ?? []) as unknown as Array<Record<string, string | null>>).map((r) => [r.url, r[column]]))
  return places.map((p) => ({ ...p, was: was.get(p.url) ?? '' }))
}

