/**
 * Where the website flow meets the fix list (src/lib/website/approval.ts and
 * deploy.ts call these two): a batch's pull request is ready, and a batch is
 * online.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { inngest, SEO_FIX_LIVE, SEO_FIX_PREVIEW } from '@/lib/inngest/client'
import { knownHosts } from '@/lib/website/approval'
import { addsMore, addsWords, changeCommits, diffOf, rebuildBranch, type ChangeCommit } from '@/lib/website/branch'
import { addedHostsOf, type GithubDeps } from '@/lib/website/github'
import { getChange } from '@/lib/website/store'
import type { WebsiteChange, WebsiteSite } from '@/lib/website/types'
import { BY_PLACE } from './brief'
import { titleOf } from './copy'
import { WORDS_KINDS } from './plan'
import { fixesOfChange, updateFix, type FixRecord, type Svc } from './store'

export type Settled = { ok: true; head: string; summary: string } | { ok: false; reason: string }

/** The part of the words that is in the code: a template may add the business's name around it. */
const core = (words: string) => words.split(/\s[|–—·]\s/).sort((a, b) => b.length - a.length)[0].trim()

/**
 * A batch's commits against what was decided: a place with no commit, or
 * whose words aren't the ones decided, is left out (its commit taken off the
 * branch), with why. A commit that is no fix's fails the batch: the person
 * would say yes to something they weren't shown. Null for a change that
 * carries no fixes.
 */
export async function settleFixes(svc: SupabaseClient, change: WebsiteChange, site: WebsiteSite, gh: GithubDeps): Promise<Settled | null> {
  const fixes = await fixesOfChange(svc, change.workspaceId, change.id)
  const active = fixes.filter((f) => f.state === 'preparing' || f.state === 'ready')
  if (!fixes.length || !change.prNumber) return null
  const read = await changeCommits(gh, site.repoFullName, change.prNumber)
  if (!read.ok) return { ok: false, reason: 'GitHub would not show the fixes' }
  const { commits, pull } = read.value
  // Only asking the host to build again: the fixes' commits are in the site already.
  if (active.length && active.every((f) => f.carrierChangeId && f.carrierChangeId !== change.id)) return { ok: true, head: pull.headSha, summary: summaryOf(active) }
  if (commits.some((c) => c.fix === null || c.parents !== 1 || !active.some((f) => f.position === c.fix))) return { ok: false, reason: 'the change held more than the fixes, so I stopped it' }

  // An address in the owner's own answer is theirs to add. Anything else new, they would be saying yes to unseen.
  const told = new Set([...knownHosts(site), ...addedHostsOf(active.flatMap((f) => f.pages.flatMap((p) => (f.kind === 'questions' ? [`+${p.new ?? ''}`, `+${p.question ?? ''}`] : []))))])
  if (addsMore(commits, told)) return { ok: false, reason: 'the change held more than the fixes, so I stopped it' }

  const drop = new Set<string>()
  const ready: FixRecord[] = []
  for (const fix of active) {
    const own = commits.filter((c) => c.fix === fix.position)
    const missing: string[] = []
    const pages = fix.pages.filter((p) => {
      const mine = BY_PLACE(fix.kind) ? own.filter((c) => c.place === p.n) : own
      const words = WORDS_KINDS.has(fix.kind) ? [core(p.new ?? ''), ...(p.question ? [p.question] : [])] : []
      const good = mine.length > 0 && words.every((w) => addsWords(mine, w))
      if (!good) {
        missing.push(p.where)
        for (const c of mine) drop.add(c.sha)
      }
      return good
    })
    // A commit that names no place of this fix was not shown to anyone.
    if (BY_PLACE(fix.kind)) for (const c of own) if (!pages.some((p) => p.n === c.place)) drop.add(c.sha)
    const names = [...new Set(missing)].slice(0, 4).join(', ')
    const why = missing.length ? `I couldn’t find where this is set in your website’s code: ${names}. Whoever built the site can add it.` : null
    const reason = [fix.reason, why].filter(Boolean).join(' ') || null
    if (!pages.length) {
      await updateFix(svc, change.workspaceId, fix.id, { state: 'cant', reason: reason ?? 'I couldn’t find where this is set in your website’s code.' })
      continue
    }
    const kept = own.filter((c) => !drop.has(c.sha))
    await updateFix(svc, change.workspaceId, fix.id, { state: 'ready', pages, reason, diff: diffOf(kept), commit_sha: kept.at(-1)!.sha })
    ready.push({ ...fix, pages })
  }
  if (!ready.length) return { ok: false, reason: 'I couldn’t find where these are set in your website’s code' }
  let head = pull.headSha
  if (drop.size) {
    const rebuilt = await rebuildBranch(gh, site.repoFullName, change.prNumber, { without: (c: ChangeCommit) => drop.has(c.sha) }, head)
    if (!rebuilt.ok) return { ok: false, reason: 'part of the change could not be left out' }
    head = rebuilt.value.headSha
    if (!(await restamp(svc, change, site, gh, head))) return { ok: false, reason: 'GitHub would not show the fixes' }
    await sendFixEvent(SEO_FIX_PREVIEW, { workspaceId: change.workspaceId, changeId: change.id, head }, `seo-fix-preview:${change.id}:${head}`)
  }
  return { ok: true, head, summary: summaryOf(ready) }
}

/**
 * The branch was made again: what each fix shows is read from the commits that
 * are there now, so nobody says yes to lines other than the ones they see.
 * False when GitHub doesn't show them, or shows another version.
 */
export async function restamp(svc: SupabaseClient, change: WebsiteChange, site: WebsiteSite, gh: GithubDeps, head: string): Promise<boolean> {
  const read = await changeCommits(gh, site.repoFullName, change.prNumber!)
  if (!read.ok || read.value.commits.at(-1)?.sha !== head) return false
  for (const fix of (await fixesOfChange(svc, change.workspaceId, change.id)).filter((f) => f.state === 'ready')) {
    const own = read.value.commits.filter((c) => c.fix === fix.position)
    if (!own.length) return false
    await updateFix(svc, change.workspaceId, fix.id, { diff: diffOf(own), commit_sha: own.at(-1)!.sha })
  }
  return true
}

/** What the card and the text say: the fixes by name. */
export function summaryOf(fixes: readonly FixRecord[]): string {
  const names = fixes.map((f) => titleOf(f.kind, f.pages))
  return `${fixes.length === 1 ? '1 fix' : `${fixes.length} fixes`} from your site audit: ${names.join('; ')}.`.slice(0, 320)
}

export async function sendFixEvent(name: string, data: { workspaceId: string; changeId: string; head?: string }, id: string): Promise<void> {
  await inngest.send({ name, id, data })
}

/**
 * The fixes a change is about, and which way: itself, or the batch its undo
 * (or the undo of its undo) takes off or puts back. Null when it is about none.
 */
export async function fixesAbout(svc: Svc, change: WebsiteChange): Promise<{ fixes: FixRecord[]; on: boolean } | null> {
  let at: WebsiteChange | null = change
  let on = true
  for (let i = 0; at && i < 12; i++) {
    const fixes = await fixesOfChange(svc, change.workspaceId, at.id, true)
    if (fixes.length) return { fixes, on }
    if (at.kind !== 'revert' || !at.revertsChangeId) return null
    at = await getChange(svc, change.workspaceId, at.revertsChangeId)
    on = !on
  }
  return null
}

/** A change is online: when it is about fixes, their live pages are read again in the background. */
export async function fixesWentLive(svc: Svc, change: WebsiteChange): Promise<void> {
  if (await fixesAbout(svc, change)) await sendFixEvent(SEO_FIX_LIVE, { workspaceId: change.workspaceId, changeId: change.id }, `seo-fix-live:${change.id}`)
}
