/** Whether a call comes from the websites' host: it has the host's key, which is never in a page. */
import { createHash, timingSafeEqual } from 'node:crypto'
import { sitesKey } from './hosting'

const digest = (s: string) => new Uint8Array(createHash('sha256').update(s).digest())

export function fromSitesHost(request: Request): boolean {
  const key = sitesKey()
  return !!key && timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${key}`))
}
