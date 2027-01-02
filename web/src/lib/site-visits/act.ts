/** What the Visitors page's buttons do. An owner or admin of the workspace; the website's own code changes only with their yes. Server only. */
import { z } from 'zod'
import { lineBackRequest } from '@/lib/site-chat/code'
import type { SetupOutcome } from '@/lib/site-chat/setup'
import { siteOf, updateSite, type Db } from '@/lib/site-chat/store'
import { siteVisitsOn } from '@/lib/site-chat/switch'
import { MANAGES_SITE, roleOf, startEdit, type StartDeps } from '@/lib/website/start'
import { getLiveSite } from '@/lib/website/store'
import { flushVisits, forgetDeleted, state } from './queue'
import { KEEP_DAYS } from './types'
import { privacyRequest } from './words'

export const VisitsAction = z.discriminatedUnion('do', [
  z.object({ do: z.literal('start') }),
  z.object({ do: z.literal('not_now') }),
  z.object({ do: z.literal('stop') }),
  /** All that was counted, for good. */
  z.object({ do: z.literal('erase') }),
  z.object({ do: z.literal('keep'), days: z.union(KEEP_DAYS.map((d) => z.literal(d)) as [z.ZodLiteral<30>, z.ZodLiteral<90>, z.ZodLiteral<180>, z.ZodLiteral<365>]) }),
  /** The sentence on their privacy page, where the website's code is on GitHub. */
  z.object({ do: z.literal('privacy') }),
  /** The line, back on a website that lost it. */
  z.object({ do: z.literal('put_back') }),
])
export type VisitsAction = z.infer<typeof VisitsAction>

const no = (status: number, words: string): SetupOutcome => ({ ok: false, status, words })

export async function visitsAct(db: Db, who: { userId: string; workspaceId: string }, action: VisitsAction, deps: { start?: StartDeps; now?: () => number } = {}): Promise<SetupOutcome> {
  if (!siteVisitsOn(who.workspaceId)) return no(404, 'Visitors isn’t on for this workspace.')
  if (!MANAGES_SITE.has((await roleOf(db, who)) ?? '')) return no(403, 'Only an owner or admin of the workspace can change this.')
  const site = await siteOf(db, who.workspaceId)
  if (!site) return no(409, 'Put your chat’s line on your website first.')
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  // This server stops, or starts, at once; the others within seconds.
  state().sites.delete(site.key)
  switch (action.do) {
    case 'start':
      await updateSite(db, who.workspaceId, { counting: true, counting_since: site.countingSince ?? at, counting_stopped_at: null })
      return { ok: true }
    case 'not_now':
      await updateSite(db, who.workspaceId, { counting_asked_at: at })
      return { ok: true }
    case 'stop':
      await updateSite(db, who.workspaceId, { counting: false, counting_stopped_at: at })
      return { ok: true }
    case 'erase': {
      if (site.counting) return no(409, 'Stop counting first.')
      // What was heard just before the stop goes too, not in a moment later.
      await flushVisits(db)
      for (const table of ['site_visit', 'site_day']) {
        const { error } = await db.from(table).delete().eq('workspace_id', who.workspaceId).eq('site_id', site.id)
        if (error) throw new Error(`${table} delete failed: ${error.message}`)
      }
      forgetDeleted(site.id)
      await updateSite(db, who.workspaceId, { counting_since: null, counting_stopped_at: null, counting_asked_at: at })
      return { ok: true }
    }
    case 'keep':
      await updateSite(db, who.workspaceId, { visit_keep_days: action.days })
      return { ok: true }
    case 'privacy': {
      const code = await getLiveSite(db, who.workspaceId)
      if (!code || (code.provider && code.provider !== 'github')) return no(409, 'Your website’s code isn’t connected, so copy the sentence and add it yourself.')
      const out = await startEdit(db, who, { request: privacyRequest(site.look.privacyUrl) }, deps.start)
      return out.success ? { ok: true } : { ok: false, outcome: out }
    }
    case 'put_back': {
      const code = await getLiveSite(db, who.workspaceId)
      if (!code || (code.provider && code.provider !== 'github')) return no(409, 'Your website’s code isn’t connected, so put the line back yourself.')
      const out = await startEdit(db, who, { request: lineBackRequest(site.key, site.state === 'on') }, deps.start)
      return out.success ? { ok: true } : { ok: false, outcome: out }
    }
  }
}
