/**
 * One press of Find clients (src/lib/prospecting/press.ts).
 *
 *   POST  makes the list and starts its search in one request. `key` is made
 *         by the browser once per press: the same key again answers with the
 *         same list, so a double press is one search.
 *   GET   ?list_id= or ?id= : the newest press of a list (or one press), its
 *         runs, and what is left to do with its price.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { healPress, isPressKey, latestPress, loadPress, nextForList, runsOf, startPress } from '@/lib/prospecting/press'

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return badRequest('Invalid JSON body')
  }
  if (!body || typeof body !== 'object' || !isPressKey(body.key)) return badRequest('key is required')

  try {
    // Bought data: refused before there is a list or a run.
    if (await lacksPaidSeat(user.id)) return apiError(NEEDS_SEAT_MESSAGE, { status: 403, code: NEEDS_SEAT_CODE })
    const ownPlan = await chatgptPlanFor(user.id)
    if (!process.env.EXA_API_KEY?.trim() && !ownPlan) {
      return apiError('Client search isn’t set up yet', { status: 503, code: 'NOT_SET_UP' })
    }

    const result = await startPress(supabase, getServiceClient(), {
      workspaceId,
      userId: user.id,
      userEmail: user.email ?? null,
      key: body.key,
      ownPlan,
      request: body.request,
      listId: typeof body.list_id === 'string' && body.list_id ? body.list_id : null,
      mode: body.mode === 'continue' ? 'continue' : 'search',
      findPeople: body.find_people !== false,
    })
    if (!result.ok) {
      switch (result.code) {
        case 'NOT_FOUND':
          return notFound(result.error)
        case 'RUN_ALREADY_LIVE':
          return apiError(result.error, { status: 409, code: result.code, details: { list_id: result.listId ?? null } })
        case 'MONTH_LIMIT':
          return apiError(result.error, { status: 402, code: result.code })
        case 'DB_ERROR':
          return serverError(result.error)
        default:
          return apiError(result.error, { status: 400, code: result.code })
      }
    }
    return NextResponse.json({ press: result.press, list_id: result.listId, list_name: result.listName }, { status: result.again ? 200 : 201 })
  } catch (err) {
    console.error('[prospecting] press failed:', err instanceof Error ? err.message : String(err))
    return serverError()
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { workspaceId } = auth
  const listId = request.nextUrl.searchParams.get('list_id')
  const pressId = request.nextUrl.searchParams.get('id')
  if (!listId && !pressId) return badRequest('list_id or id is required')

  const service = getServiceClient()
  try {
    const found = pressId ? await loadPress(service, { workspaceId, pressId }) : await latestPress(service, { workspaceId, listId: listId! })
    if (!found) return NextResponse.json({ press: null, runs: [], next: null })
    const press = await healPress(service, found)
    const [runs, next] = await Promise.all([runsOf(service, press), press.list_id ? nextForList(service, { workspaceId, listId: press.list_id }) : null])
    return NextResponse.json({ press, runs, next })
  } catch (err) {
    console.error('[prospecting] press read failed:', err instanceof Error ? err.message : String(err))
    return serverError()
  }
}
