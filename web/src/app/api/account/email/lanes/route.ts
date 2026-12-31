import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { badRequest, serverError } from '@/lib/api-errors'
import { listedEmailAccountIds } from '@/lib/email/listed-accounts'
import { isPre751Error, readLaneRows, readMailSettings, readSortedMail, writeThreadLane } from '@/lib/email/lane-store'
import { LANES_OWN_MAX, parseLane } from '@/lib/email/lanes'

/**
 * GET /api/account/email/lanes?readable=1&accountIds=…
 *   → { lanes, threads, more, unread_asks, settings }
 * The person's inbox in this workspace, each email in its lane. The lines come
 * without subjects, which the page asks for live (threads/headers).
 */
export async function GET(request: NextRequest) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth
  const db = getServiceClient()
  try {
    const accountIds = await listedEmailAccountIds(supabase, user.id, workspaceId, new URL(request.url).searchParams)
    // The mailboxes named in the request are read as the person's own rows only (readSortedMail's user fence).
    const [mail, settings] = await Promise.all([readSortedMail(db, { userId: user.id, workspaceId, accountIds }, Date.now(), supabase), readMailSettings(db, user.id)])
    return NextResponse.json({ ...mail, settings }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    console.error('[mail-lanes] not read:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

/**
 * POST { name, rule, threads? } adds a lane → { id }. `threads`: the emails
 * the person was shown as fitting (lanes/fit), put in it now.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { user } = auth
  const body = (await request.json().catch(() => null)) as { threads?: unknown } | null
  const lane = parseLane(body)
  if (!lane) return badRequest('A lane needs a name, and a line saying what goes in it')
  const threads = (Array.isArray(body?.threads) ? body.threads : [])
    .map((t) => t as { id?: unknown; account?: unknown })
    .filter((t): t is { id: string; account?: string } => typeof t?.id === 'string' && (t.account == null || typeof t.account === 'string'))
    .slice(0, 60)

  const db = getServiceClient()
  try {
    const rows = await readLaneRows(db, user.id)
    const own = rows.filter((r) => r.kind === 'own')
    if (own.length >= LANES_OWN_MAX) return badRequest(`You can add up to ${LANES_OWN_MAX} lanes`)
    if (own.some((r) => r.name?.toLowerCase() === lane.name.toLowerCase())) return badRequest('You already have a lane with that name')
    const { data, error } = await db
      .from('mail_lane')
      .insert({ user_id: user.id, kind: 'own', name: lane.name, rule: lane.rule, position: Math.max(0, ...own.map((r) => r.position)) + 1 })
      .select('id')
      .single()
    if (error) throw Object.assign(new Error(error.message), { code: error.code })
    const id = (data as { id: string }).id
    for (const t of threads) await writeThreadLane(db, { userId: user.id, accountId: t.account ?? null, threadId: t.id }, { lane: id, by: 'app' })
    return NextResponse.json({ id })
  } catch (err) {
    if (isPre751Error(err as { code?: string; message?: string })) return serverError('Lanes can’t be added yet')
    console.error('[mail-lanes] lane not added:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
