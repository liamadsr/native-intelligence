/**
 * A visitor's photo: checked by what the file is (never by what it says it
 * is), made smaller, and written again from its pixels alone, so a place, a
 * camera or anything hidden in the file is gone. Server only.
 */
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { PHOTO_BUCKET, type Db } from './store'
import { LIMITS, type Photo, type Thread } from './types'

const TYPES = new Set(['jpeg', 'png', 'webp', 'gif', 'heif'])
const SIDE = 1600

export type PhotoResult = { ok: true; photo: Photo } | { ok: false; why: 'size' | 'type' }

export async function readPhoto(bytes: Buffer): Promise<{ ok: true; data: Buffer; width: number; height: number } | { ok: false; why: 'size' | 'type' }> {
  if (bytes.length > LIMITS.photoBytes) return { ok: false, why: 'size' }
  try {
    const image = sharp(bytes, { limitInputPixels: 50_000_000, failOn: 'error' })
    const meta = await image.metadata()
    if (!meta.format || !TYPES.has(meta.format)) return { ok: false, why: 'type' }
    // Turned upright first, since the note that says how it was held goes too. sharp keeps no metadata unless asked.
    const out = await image.rotate().resize({ width: SIDE, height: SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
    return { ok: true, data: out.data, width: out.info.width, height: out.info.height }
  } catch {
    return { ok: false, why: 'type' }
  }
}

export async function keepPhoto(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, bytes: Buffer): Promise<PhotoResult> {
  const read = await readPhoto(bytes)
  if (!read.ok) return read
  const path = `${t.workspaceId}/${t.id}/${randomUUID()}.webp`
  const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, read.data, { contentType: 'image/webp' })
  if (error) throw new Error(`photo upload failed: ${error.message}`)
  return { ok: true, photo: { path, width: read.width, height: read.height } }
}

/** Links that open each photo for an hour. */
export async function photoUrls(db: Db, paths: readonly string[]): Promise<Map<string, string>> {
  if (!paths.length) return new Map()
  const { data, error } = await db.storage.from(PHOTO_BUCKET).createSignedUrls([...paths], 3600)
  if (error) throw new Error(`photo link failed: ${error.message}`)
  return new Map((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl] as const] : [])))
}
/** Only a path this conversation's own upload made. */
export const ownPhoto = (t: Pick<Thread, 'id' | 'workspaceId'>, path: unknown): path is string => typeof path === 'string' && path.startsWith(`${t.workspaceId}/${t.id}/`) && /\/[0-9a-f-]{36}\.webp$/.test(path)
