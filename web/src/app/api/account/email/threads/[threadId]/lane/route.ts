import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { BUILTIN_LANES, ruledLane } from '@/lib/email/lanes'
import { alwaysInLane, isPre751Error, readLaneRows, writeThreadLane } from '@/lib/email/lane-store'

/**
 * POST /api/account/email/threads/[threadId]/lane
 *   { lane, account? }          this email in that lane → { before }
 *   { lane, account?, always }  and everything from its sender from now on
 *   { undo: before, account? }  as it was
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const { threadId } = await params
  const body = (await request.json().catch(() => null)) as { lane?: unknown; account?: unknown; always?: unknown; undo?: unknown } | null
  if (body?.account != null && typeof body.account !== 'string') return badRequest('account must be a mailbox id')
  const undo = body?.undo as { lane?: unknown; by?: unknown; rule?: unknown } | undefined
  const lane = undo ? (typeof undo.lane === 'string' ? undo.lane : null) : body?.lane
  if (!undo && typeof lane !== 'string') return badRequest('lane is required')

  const db = getServiceClient()
  try {
    const rows = await readLaneRows(db, user.id)
    const known = (id: unknown) => typeof id === 'string' && ((BUILTIN_LANES as readonly string[]).includes(id) || rows.some((r) => r.kind === 'own' && r.id === id))
    if (lane !== null && !known(lane)) return badRequest('No such lane')

    let query = db
      .from('email_thread_index')
      .select('account_id, from_email, lane, lane_by')
      .eq('user_id', user.id)
      .eq('workspace_id', workspaceId)
      .eq('provider_thread_id', threadId)
    if (typeof body?.account === 'string') query = query.eq('account_id', body.account)
    const { data, error } = await query.limit(1)
    if (error) throw Object.assign(new Error(error.message), { code: error.code })
    const row = (data as Array<{ account_id: string | null; from_email: string | null; lane: string | null; lane_by: string | null }> | null)?.[0]
    if (!row) return notFound('Email not found')
    const ref = { userId: user.id, accountId: row.account_id, threadId }

    if (undo) {
      await writeThreadLane(db, ref, null)
      if (lane) await writeThreadLane(db, ref, { lane: lane as string, by: undo.by === 'person' ? 'person' : 'app' })
      if (undo.rule !== undefined && row.from_email) await alwaysInLane(db, user.id, row.from_email, known(undo.rule) ? (undo.rule as string) : null)
      return NextResponse.json({ ok: true })
    }
    const before: { lane: string | null; by: string | null; rule?: string | null } = { lane: row.lane, by: row.lane_by }
    await writeThreadLane(db, ref, { lane: lane as string, by: 'person' })
    if (body?.always === true && row.from_email) {
      const address = row.from_email.trim().toLowerCase()
      before.rule = rows.some((r) => r.people.includes(address)) ? ruledLane(address, rows) : null
      await alwaysInLane(db, user.id, address, lane as string)
    }
    return NextResponse.json({ before })
  } catch (err) {
    if (isPre751Error(err as { code?: string; message?: string })) return serverError('Email can’t be moved between lanes yet')
    console.error('[mail-lanes] email not moved:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
