/** The owner's photos: read, turned upright, made small and written again, so nothing the camera added (a place, a device) is kept. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { readBody } from './hosting/serve'
import { photosOf } from './render'
import { listPhotos, listVersions, SITES_BUCKET } from './store'
import { SITE_LIMITS, type CustomerSite, type SitePhoto } from './types'

const EDGE = 1600
const PIXELS_MAX = 60_000_000
const FULL = `A website here holds ${SITE_LIMITS.photos} photos. Take one off first.`

export type PhotoResult = { ok: true; photo: SitePhoto } | { ok: false; error: string }

export async function cleanPhoto(bytes: Uint8Array): Promise<{ body: Buffer; width: number; height: number; color: string } | null> {
  const { default: sharp } = await import('sharp')
  try {
    const source = sharp(bytes, { limitInputPixels: PIXELS_MAX, failOn: 'error' })
    const { format } = await source.metadata()
    if (!format || !['jpeg', 'png', 'webp'].includes(format)) return null
    const { data, info } = await source.rotate().resize(EDGE, EDGE, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
    const { dominant } = await sharp(data).stats()
    const color = `#${[dominant.r, dominant.g, dominant.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
    return { body: data, width: info.width, height: info.height, color }
  } catch {
    return null
  }
}

/** Photos one site's link may send in an hour, the ones that don't work included. */
export const LINK_PHOTOS_PER_HOUR = 40
const linkPhotos = new Map<string, { since: number; count: number }>()
/** Whether a site's link has used its hour, counting this try. Kept in this process: the 30 photos a site may hold are counted by the database. */
export function photoTriesUsed(siteId: string, now: number): boolean {
  const seen = linkPhotos.get(siteId)
  if (!seen || now - seen.since >= 3_600_000) {
    for (const [id, s] of linkPhotos) if (now - s.since >= 3_600_000) linkPhotos.delete(id)
    linkPhotos.set(siteId, { since: now, count: 1 })
    return false
  }
  return ++seen.count > LINK_PHOTOS_PER_HOUR
}

export async function addPhoto(db: SupabaseClient, site: CustomerSite, bytes: Uint8Array, note: string | null): Promise<PhotoResult> {
  if (bytes.length > SITE_LIMITS.photoBytes) return { ok: false, error: 'That photo is over 12 MB. Try a smaller one.' }
  if ((await listPhotos(db, site.id)).length >= SITE_LIMITS.photos) return { ok: false, error: FULL }
  const clean = await cleanPhoto(bytes)
  if (!clean) return { ok: false, error: 'That file isn’t a photo we can read. JPEG, PNG and WebP work.' }
  const id = randomUUID()
  const path = `${site.id}/${id}.webp`
  const up = await db.storage.from(SITES_BUCKET).upload(path, clean.body, { contentType: 'image/webp', upsert: false })
  if (up.error) return { ok: false, error: 'The photo didn’t arrive. Try again.' }
  const row = { id, site_id: site.id, workspace_id: site.workspaceId, path, width: clean.width, height: clean.height, color: clean.color, note: note?.trim().slice(0, 160) || null }
  const { data, error } = await db.from('customer_site_photo').insert(row).select('created_at').single<{ created_at: string }>()
  if (error || !data) {
    await db.storage.from(SITES_BUCKET).remove([path])
    // Several at once can pass the count above; the database counts one by one (755).
    return { ok: false, error: error?.code === 'P0010' ? FULL : 'The photo didn’t arrive. Try again.' }
  }
  return { ok: true, photo: { id, siteId: site.id, path, width: row.width, height: row.height, color: row.color, note: row.note, createdAt: data.created_at } }
}

const NO_STORE = { 'cache-control': 'private, max-age=86400, immutable', 'content-type': 'image/webp', 'x-content-type-options': 'nosniff' }
/** One of this site's photos, or null. */
export async function photoResponse(db: SupabaseClient, siteId: string, id: string): Promise<Response | null> {
  const photo = (await listPhotos(db, siteId)).find((p) => p.id === id)
  if (!photo) return null
  const { data } = await db.storage.from(SITES_BUCKET).download(photo.path)
  return data ? new Response(await data.arrayBuffer(), { headers: NO_STORE }) : null
}

/** What the owner says is on a photo: a photo stands beside a thing for sale only when this names it. */
export async function notePhoto(db: SupabaseClient, siteId: string, id: string, note: string): Promise<boolean> {
  const { data, error } = await db.from('customer_site_photo').update({ note: note.replace(/\s+/g, ' ').trim().slice(0, 160) || null }).eq('id', id).eq('site_id', siteId).select('id')
  if (error) throw new Error(`photo not saved: ${error.message}`)
  return !!(data as unknown[] | null)?.length
}

/** Takes a photo off, unless a page or a kept version still shows it. */
export async function removePhoto(db: SupabaseClient, site: CustomerSite, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [photo, versions] = [(await listPhotos(db, site.id)).find((p) => p.id === id), await listVersions(db, site.id, 1000)]
  if (!photo) return { ok: true }
  if ([site.draft, ...versions.map((v) => v.content)].some((c) => c && photosOf(c).includes(id))) return { ok: false, error: 'That photo is on your website, or on a version you can go back to.' }
  const { error } = await db.from('customer_site_photo').delete().eq('id', id).eq('site_id', site.id)
  if (error) throw new Error(`photo not removed: ${error.message}`)
  await db.storage.from(SITES_BUCKET).remove([photo.path])
  return { ok: true }
}

/** Every photo of a site that was deleted. */
export async function removeAllPhotos(db: SupabaseClient, siteId: string): Promise<void> {
  const { data, error } = await db.storage.from(SITES_BUCKET).list(siteId, { limit: 1000 })
  if (error) throw new Error(`photos not listed: ${error.message}`)
  if (!data?.length) return
  const gone = await db.storage.from(SITES_BUCKET).remove(data.map((f) => `${siteId}/${f.name}`))
  if (gone.error) throw new Error(`photos not removed: ${gone.error.message}`)
}

/** The photo of a multipart post, and its note; null when there is none or it is too large. */
export async function readPhotoPost(request: Request): Promise<{ bytes: Uint8Array; note: string | null } | null> {
  // Counted as it comes in: a sender need not say how much it is.
  const body = await readBody(request, SITE_LIMITS.photoBytes + 64_000)
  if (!body) return null
  const form = await new Response(body as BodyInit, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof Blob) || file.size > SITE_LIMITS.photoBytes) return null
  const note = form?.get('note')
  return { bytes: new Uint8Array(await file.arrayBuffer()), note: typeof note === 'string' ? note : null }
}
