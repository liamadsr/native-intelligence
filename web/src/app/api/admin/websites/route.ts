/**
 * /api/admin/websites: customers' websites (migration 755), for the
 * deployment's admins. POST { siteId, action }: take_down (our switch: closed
 * at once, and its owner can't put it back), allow (the switch the other way)
 * or settle (its open reports are read). Always this deployment's own database.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getServiceClient, requireAdmin } from '@/lib/admin'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { allowAgain, takeDown } from '@/lib/sites/publish'
import { settleReports } from '@/lib/sites/reports'
import { getSiteById } from '@/lib/sites/store'

const Body = z.object({ siteId: z.string().uuid(), action: z.enum(['take_down', 'allow', 'settle']), reason: z.string().max(500).optional() })

export async function POST(request: NextRequest): Promise<Response> {
  let user: Awaited<ReturnType<typeof requireAdmin>>
  try {
    user = await requireAdmin()
  } catch (res) {
    return res instanceof Response ? res : NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('Invalid request')
  const { siteId, action, reason } = parsed.data
  try {
    const db = getServiceClient()
    const site = await getSiteById(db, siteId)
    if (!site) return notFound('No such website')
    const closed = action !== 'take_down' || (await takeDown(db, site, { userId: user.id, reason: reason ?? '' }))
    if (action === 'allow') await allowAgain(db, site)
    if (action !== 'allow') await settleReports(db, siteId)
    if (!closed) return apiError('It’s taken off here, but its host didn’t answer, so visitors may still see it. We ask again every few minutes until it is closed.', { status: 502 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[sites] admin action failed:', err instanceof Error ? err.message : err)
    return serverError('That didn’t work. The website may still be online: try again.')
  }
}
