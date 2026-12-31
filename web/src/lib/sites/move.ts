/**
 * Moving customers' websites to another host, or back (deploy/sites/README.md,
 * "Moving"). Nothing is read from the host they are on: our database has every
 * version, photo and address, so a host that is gone can be filled again too.
 *
 * Only what visitors get is put there: each site's version that is online, or
 * a line that says it is closed. Earlier versions stay in the database and go
 * up when somebody goes back to one, as always (./publish.ts).
 *
 * Safe while people work: a site is filled in its own turn (./publish.ts
 * `claim`), so it never overwrites a change going online, and closing a site
 * still wins. Running it twice does no harm.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SiteHosting } from './hosting/types'
import { nameLines } from './own/address'
import { getDomainOf } from './own/store'
import { checked, claim, closeNow, versionFiles, willCheck, type PublishDeps } from './publish'
import { getSiteById, getVersion, updateSite } from './store'

const PAGE = 50

export interface Filled {
  online: number
  closed: number
  /** Sites that were changing just then, or that the host didn't take: ask again. */
  again: string[]
  /** Where to go on, or null when every site was seen. */
  next: string | null
}

type Outcome = 'online' | 'closed' | 'again' | 'none'

/** The names it is found at, besides its free address. */
async function fillNames(db: SupabaseClient, id: string, host: SiteHosting): Promise<void> {
  const [site, domain] = await Promise.all([getSiteById(db, id), getDomainOf(db, id)])
  if (site && domain?.toldHost) for (const n of await nameLines(db, site, domain)) await host.setName(n)
}

async function fillOne(db: SupabaseClient, id: string, host: SiteHosting, deps: PublishDeps): Promise<Outcome> {
  const now = deps.now ?? Date.now
  const seen = await getSiteById(db, id)
  if (!seen?.liveVersionId) return 'none'
  // Taken down by us: nothing can put it online, so it needs no turn.
  if (seen.status === 'taken_down') {
    await host.keepClosed({ address: seen.address, siteId: id, versionId: seen.liveVersionId })
    return 'closed'
  }
  const turn = await claim(db, id, now())
  if (!turn) return 'again'
  const mine = { publishingAt: turn }
  try {
    const site = await getSiteById(db, id)
    if (!site?.liveVersionId) return 'none'
    const line = { address: site.address, siteId: id }
    if (site.status !== 'online') {
      await host.keepClosed({ ...line, versionId: site.liveVersionId })
      return 'closed'
    }
    const version = await getVersion(db, id, site.liveVersionId)
    if (!version) return 'again'
    await host.putVersion({ siteId: id, versionId: version.id, files: await versionFiles(db, site, version.content, deps) })
    await willCheck(db, line, now())
    await host.setOnline({ ...line, versionId: version.id })
    if (await updateSite(db, id, { publishing_at: null }, mine)) {
      await checked(db, line)
      return 'online'
    }
    // Closed, or deleted, while it went up: that wins, here too.
    await closeNow(db, line, { ...deps, hosting: () => host })
    return 'again'
  } finally {
    await updateSite(db, id, { publishing_at: null }, mine)
  }
}

/** Fills one host, a stretch at a time: `after` is the last answer's `next`. */
export async function fillHost(db: SupabaseClient, host: SiteHosting, args: { after?: string | null; until?: number } = {}, deps: PublishDeps = {}): Promise<Filled> {
  const out: Filled = { online: 0, closed: 0, again: [], next: args.after ?? null }
  for (;;) {
    let q = db.from('customer_site').select('id').not('live_version_id', 'is', null).order('id').limit(PAGE)
    if (out.next) q = q.gt('id', out.next)
    const { data, error } = await q
    if (error) throw new Error(`websites not read: ${error.message}`)
    const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
    for (const id of ids) {
      const done = await fillOne(db, id, host, deps).then(async (d) => (d === 'none' ? d : (await fillNames(db, id, host), d))).catch((err: unknown): Outcome => {
        console.error(`[sites] ${id} not put on the host:`, err instanceof Error ? err.message : err)
        return 'again'
      })
      if (done === 'again') out.again.push(id)
      else if (done !== 'none') out[done]++
      out.next = id
      // Checked after a site, never before one, so every stretch gets somewhere.
      if (args.until !== undefined && (deps.now ?? Date.now)() >= args.until) return out
    }
    if (ids.length < PAGE) return { ...out, next: null }
  }
}
