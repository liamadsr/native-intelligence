/** What the screens read about a website being brought in. Service role: the routes checked the person first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CustomerSite } from '../types'
import { SITES_BUCKET } from '../store'
import { isDead } from './bring'
import { currentOld, getOld, listPages, listProofs, listTitles, proofOf } from './store'
import type { OldFound, OldFoundView, OldView } from './types'
import { whereItWent, type Went } from './went'

const foundView = (f: OldFound): OldFoundView => ({
  ...f,
  items: f.items.map(({ id, kind, title, line, where, on }) => ({ id, kind, title, line, where, on })),
  photos: f.photos.map(({ id, width, height, note, on, why }) => ({ id, width, height, note, on, why })),
})

export async function readOldView(db: SupabaseClient, site: CustomerSite): Promise<OldView | null> {
  const old = await currentOld(db, site.id)
  if (!old || old.state === 'aside' || old.state === 'used') return null
  const [pages, proofs] = await Promise.all([listTitles(db, old.id), listProofs(db, site.id)])
  const words = pages.filter((p) => p.kind !== 'post')
  return {
    id: old.id,
    state: isDead(old) ? 'looked' : old.state,
    url: old.url,
    host: old.host,
    look: old.look,
    read: words.filter((p) => p.state !== 'waiting').length,
    total: words.length,
    pages: words.map((p) => ({ title: p.title, done: p.state !== 'waiting', line: p.line })),
    found: old.found && old.state === 'found' ? foundView(old.found) : null,
    retryAt: old.retryAt,
    proven: proofOf(proofs, old.host)?.kind ?? null,
  }
}

export async function readFrom(db: SupabaseClient, site: CustomerSite): Promise<{ host: string; url: string; frame: boolean; proven: boolean } | null> {
  const from = site.draft?.from
  if (!from) return null
  const [old, proofs] = await Promise.all([getOld(db, from.id), listProofs(db, site.id)])
  return { host: from.host, url: old?.url ?? `https://${from.host}/`, frame: !!old?.look.frame, proven: !!proofOf(proofs, from.host) }
}

export async function readWent(db: SupabaseClient, site: CustomerSite): Promise<Went | null> {
  const old = site.draft?.from ? await getOld(db, site.draft.from.id) : null
  return old && site.draft ? whereItWent(site.draft, await listPages(db, old.id), old.found) : null
}

/** One of the old website's photos, or null. */
export async function oldPhotoResponse(db: SupabaseClient, site: CustomerSite, id: string): Promise<Response | null> {
  const photo = (await currentOld(db, site.id))?.found?.photos.find((p) => p.id === id)
  if (!photo) return null
  const { data } = await db.storage.from(SITES_BUCKET).download(photo.path)
  return data ? new Response(await data.arrayBuffer(), { headers: { 'cache-control': 'private, max-age=3600', 'content-type': 'image/webp', 'x-content-type-options': 'nosniff' } }) : null
}
