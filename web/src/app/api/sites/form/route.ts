/**
 * POST /api/sites/form: a visitor's form, handed over by the websites' host
 * with its key (src/lib/sites/hosting/serve.ts). 2xx: we have it. 422: it can
 * never be used. Anything else: the host keeps it and asks again.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { apiError, rateLimited, serverError, unauthorized } from '@/lib/api-errors'
import { FormPostSchema, receiveSiteForm } from '@/lib/sites/form'
import { sitesKey } from '@/lib/sites/hosting'

export const maxDuration = 60

const digest = (s: string) => new Uint8Array(createHash('sha256').update(s).digest())

export async function POST(request: NextRequest): Promise<Response> {
  const key = sitesKey()
  if (!key || !timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${key}`))) return unauthorized()
  const parsed = FormPostSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError('That form can’t be read.', { status: 422 })
  try {
    const outcome = await receiveSiteForm(getServiceClient(), parsed.data)
    if (outcome === 'busy') return rateLimited('Ask again later.')
    return outcome === 'refused' ? apiError('That form can’t be used.', { status: 422 }) : NextResponse.json({ ok: true, outcome })
  } catch (err) {
    console.error('[sites] form failed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
