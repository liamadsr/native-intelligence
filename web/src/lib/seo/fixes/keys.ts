/** What a finding is about, the same in every audit: its kind, its address, and its detail when one page can hold several. */
import { createHash } from 'node:crypto'
import type { FixKind } from './types'

/** The detail that tells two findings of a kind on one page apart (a dead link's address). */
export function findingDetail(kind: string, details: Record<string, unknown> | null | undefined): string {
  return kind === 'broken-internal-link' && typeof details?.targetUrl === 'string' ? details.targetUrl : ''
}

export function findingKey(kind: FixKind | string, url: string, detail = ''): string {
  return createHash('sha256').update([kind, url.replace(/\/$/, ''), detail].join('\u001f')).digest('hex').slice(0, 32)
}

/** A website's name for its rows: the host, without www. */
export function siteHost(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).host.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}
