/**
 * The owner's yes when they aren't on the Website page: one card in their
 * home thread, texted when they are away, answered with a plain yes or no
 * (src/lib/sms/approvals.ts; a site hosted elsewhere keeps its code). Raised
 * by the server when a version is ready, never by a model, and bound to that
 * exact version: a draft that changed since is refused at accept.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createToolApproval } from '@/lib/safety/approvals'
import { isAgentPaused } from '@/lib/work/agent-paused'
import { closeSiteCard } from './card'
import { siteHostName } from './hosting'
import { siteLink } from './links'
import { putDraftOnline, type PublishDeps } from './publish'
import { getSite, getSiteById, getVersion, updateSite, withOwner } from './store'
import { PUT_SITE_ONLINE_TOOL, type CustomerSite, type CustomerSiteApprovalContext } from './types'

/** Asks for the draft's yes. Null when it could not be asked (they still have the page). */
export async function raiseSiteCard(db: SupabaseClient, seen: CustomerSite): Promise<string | null> {
  if (!seen.draftHash || !seen.draft) return null
  const site = { ...(await withOwner(db, seen)), draftHash: seen.draftHash, draft: seen.draft }
  if (site.approvalId) await closeSiteCard(db, site.approvalId)
  const first = !site.liveVersionId
  const host = siteHostName(site.address)
  const link = await siteLink(db, site, site.ownerUserId).catch(() => null)
  const line = first
    ? `Your website’s ready. Only you can see it so far${link ? `: ${link}` : '.'} Want it online?`
    : `${site.change?.explain || 'Your website has a change waiting.'} Nothing has changed online yet${link ? `: ${link}` : '.'} Want it online?`
  const context: CustomerSiteApprovalContext = { siteId: site.id, contentHash: site.draftHash, line }
  const held = await createToolApproval(db, {
    door: 'chat',
    userId: site.ownerUserId,
    workspaceId: site.workspaceId,
    toolName: PUT_SITE_ONLINE_TOOL,
    sideEffect: 'external-write',
    input: { Address: host, ...(first ? { Pages: site.draft.pages.map((p) => p.title).join(', ') } : { Now: site.change?.now ?? '', New: site.change?.next ?? '' }) },
    context: { customerSite: context },
    reason: 'customer_site',
    card: first
      ? { title: 'Put your website online?', why: 'Only you can see it now. You can change it any time.' }
      : { title: `Put this change online? ${site.change?.title ?? ''}`.trim(), why: site.change?.next || site.change?.explain || 'Nothing has changed online yet.' },
  })
  if (!held.ok) {
    console.warn('[sites] card not raised:', held.code)
    return null
  }
  const saved = await updateSite(db, site.id, { approval_id: held.approvalId }, { draftHash: site.draftHash })
  if (!saved) await closeSiteCard(db, held.approvalId)
  return saved ? held.approvalId : null
}

type Row = { id?: string; workspace_id: string; user_id: string; tool: string; context?: { customerSite?: Partial<CustomerSiteApprovalContext> } | null }

/** The re-check at accept: this site, this version, this card, its own owner. */
export async function customerSitePermits(db: SupabaseClient, row: Row): Promise<boolean> {
  const ctx = row.context?.customerSite
  if (row.tool !== PUT_SITE_ONLINE_TOOL || typeof ctx?.siteId !== 'string' || typeof ctx.contentHash !== 'string') return false
  const found = await getSiteById(db, ctx.siteId)
  const site = found && found.workspaceId === row.workspace_id ? await withOwner(db, found) : null
  return !!site && site.workspaceId === row.workspace_id && site.ownerUserId === row.user_id && site.draftHash === ctx.contentHash && (!row.id || site.approvalId === row.id)
}

const TRIES = 4
const WAIT_MS = 1500

/**
 * The yes. What comes back is read by the agent, in words for the owner. While
 * something else is going online it waits a moment, and a yes that still
 * can't be used gets a new question: this one is answered and gone.
 */
export async function customerSiteYes(db: SupabaseClient, row: Row & { saidYes: 'text' | 'chat' }, deps: PublishDeps & { wait?: (ms: number) => Promise<unknown>; raise?: typeof raiseSiteCard } = {}): Promise<Record<string, unknown>> {
  const site = await getSite(db, row.workspace_id)
  const hash = row.context?.customerSite?.contentHash
  if (!site || typeof hash !== 'string') return { success: false, error: 'That website is gone. Nothing went online.' }
  if (await isAgentPaused(db, row.workspace_id)) return { success: false, code: 'AGENT_PAUSED', error: 'Your Native Intelligence agent is paused, so nothing went online. Turn it back on, or press Put it online on the Website page.' }
  const wait = deps.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let done = await putDraftOnline(db, site, { contentHash: hash, userId: row.user_id, saidYes: row.saidYes }, deps)
  for (let i = 1; i < TRIES && !done.ok && done.code === 'BUSY'; i++) {
    await wait(WAIT_MS)
    const now = await getSite(db, row.workspace_id)
    if (!now) break
    done = await putDraftOnline(db, now, { contentHash: hash, userId: row.user_id, saidYes: row.saidYes }, deps)
  }
  if (!done.ok && (done.code === 'BUSY' || done.code === 'TOO_OFTEN')) {
    const now = await getSite(db, row.workspace_id)
    if (now?.draftHash === hash) await (deps.raise ?? raiseSiteCard)(db, now).catch((err: unknown) => console.warn('[sites] not asked again:', err instanceof Error ? err.message : err))
  }
  return done.ok ? { success: true, url: done.url, message: `It’s online: ${done.url}` } : { success: false, code: done.code, error: done.error }
}

/** The no: a change is dropped and the page people see stays; a first version is kept, waiting on the page. Never throws. */
export async function customerSiteNo(db: SupabaseClient, row: { id: string; workspace_id: string; context?: Row['context'] }, outcome: 'denied' | 'expired'): Promise<void> {
  try {
    const site = await getSite(db, row.workspace_id)
    if (!site || site.approvalId !== row.id) return
    if (outcome === 'denied') await dropChange(db, site)
    else await updateSite(db, site.id, { approval_id: null })
  } catch (err) {
    console.warn('[sites] no not settled:', err instanceof Error ? err.message : err)
  }
}

/** Puts the draft back to what is online. A site that never was keeps its draft. */
export async function dropChange(db: SupabaseClient, site: CustomerSite): Promise<CustomerSite> {
  if (site.approvalId) await closeSiteCard(db, site.approvalId, 'dropped')
  const live = site.liveVersionId ? await getVersion(db, site.id, site.liveVersionId) : null
  return (await updateSite(db, site.id, live ? { draft: live.content, change: null, stop: null, retry: null, approval_id: null } : { approval_id: null }, { draftHash: site.draftHash })) ?? site
}
