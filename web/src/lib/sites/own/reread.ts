/** Just before a move: the old website is read once more, and what it says that it didn't then is shown. Nothing is changed by it. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseRobotsTxt } from '@/lib/seo/audit/discovery'
import { createRobotsGate } from '@/lib/seo/audit/robots'
import { isSameOrigin } from '@/lib/seo/audit/url-utils'
import { getPage, type OldDeps } from '../old/fetch'
import { parsePage } from '../old/page'
import { getOld, listPages, robotsOf } from '../old/store'
import { getSiteById, getVersion } from '../store'
import { nameOf, pathOf, targets } from './address'
import { pointsHere, readLines, type DnsDeps } from './dns'
import { getDomainOf, updateDomain } from './store'

const PAGES = 25
const BUDGET_MS = 45_000
const flat = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}$]+/gu, ' ').trim()

export async function rereadOld(db: SupabaseClient, siteId: string, deps: OldDeps & DnsDeps = {}): Promise<number> {
  const [site, domain] = await Promise.all([getSiteById(db, siteId), getDomainOf(db, siteId)])
  const content = site?.liveVersionId ? (await getVersion(db, site.id, site.liveVersionId))?.content : null
  const old = content?.from ? await getOld(db, content.from.id) : null
  if (!domain || !old || domain.state === 'on') return 0
  const { origin } = new URL(old.url)
  const gate = createRobotsGate(parseRobotsTxt(origin, await robotsOf(db, old.id)))
  const may = async (url: string) => isSameOrigin(url, origin) && (await gate(url))
  const before = await listPages(db, old.id)
  const known = new Set(before.flatMap((p) => p.data?.lines ?? []).map(flat))
  const until = (deps.now ?? Date.now)() + BUDGET_MS
  const changed: Array<{ title: string; lines: string[] }> = []
  for (const page of before.filter((p) => p.kind === 'page' && p.data).slice(0, PAGES)) {
    if ((deps.now ?? Date.now)() > until) break
    const got = await getPage(page.url, deps, may)
    if (!got.ok) {
      if (got.why === 'gone') continue
      break
    }
    // It leads to another page now, so its words say nothing about this one.
    if (pathOf(got.url) !== pathOf(page.url)) continue
    const lines = parsePage(got.html, got.url).lines.filter((l) => l.length > 5 && !known.has(flat(l)))
    if (lines.length) changed.push({ title: page.title, lines: lines.slice(0, 4).map((l) => l.replace(/^#+ /, '').slice(0, 140)) })
    await (deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))))(400)
  }
  // They changed the lines meanwhile: what was read may be the new website already.
  const to = targets()
  if (pointsHere(await readLines(nameOf(domain), to, deps), to)) return 0
  await updateDomain(db, domain, { changed: changed.slice(0, 12) })
  return changed.length
}
