import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, conflict, forbidden, serverError } from '@/lib/api-errors'
import { isProductionEnvironment } from '@/lib/app-env'
import { NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { isAdmin } from '@/lib/customer-calls/owner'
import { buyBusinessNumber } from '@/lib/customers/numbers'
import { businessName, businessOwnerUserId } from '@/lib/customers/store'
import { getServiceClient } from '@/lib/supabase/service'

/**
 * POST { area_code }: the business's answering number, bought in Native
 * Intelligence's account (one a workspace, a paid seat, owners and admins).
 * Production only: another environment's database can't see production's numbers.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden('Only the workspace owner or an admin can get a number')
  const body = (await request.json().catch(() => null)) as { area_code?: unknown } | null
  if (typeof body?.area_code !== 'string') return badRequest('An area code is three digits, like 929.')
  if (!isProductionEnvironment()) return apiError('Numbers can only be got in the live app.', { status: 503, code: 'NOT_CONFIGURED' })
  if (await lacksPaidSeat(auth.user.id)) return apiError(NEEDS_SEAT_MESSAGE, { status: 403, code: NEEDS_SEAT_CODE })
  const db = getServiceClient()
  try {
    const ownerUserId = await businessOwnerUserId(db, auth.workspaceId)
    if (!ownerUserId) return badRequest('This workspace has no owner to answer for')
    const got = await buyBusinessNumber(db, { workspaceId: auth.workspaceId, ownerUserId, areaCode: body.area_code.trim(), businessName: await businessName(db, auth.workspaceId) })
    if (got.ok) return Response.json({ number: got.number.phone }, { status: 201 })
    if (got.reason === 'has_number') return conflict('You already have an answering number.', undefined, 'HAS_NUMBER')
    if (got.reason === 'none_available') return apiError('No number is free in that area code. Try a nearby one.', { status: 404, code: 'NONE_AVAILABLE' })
    if (got.reason === 'bad_input') return badRequest(got.error ?? 'An area code is three digits, like 929.')
    if (got.reason === 'not_configured') return apiError("Calls aren't set up here yet.", { status: 503, code: 'NOT_CONFIGURED' })
    console.error(`[calls-number] ws=${auth.workspaceId} ${got.reason}: ${got.error ?? ''}`)
  } catch (err) {
    console.error('[calls-number] failed:', err instanceof Error ? err.message : err)
  }
  return serverError("We couldn't get a number just now. Try again in a minute.")
}
