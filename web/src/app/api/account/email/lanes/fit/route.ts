import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { draftingBlocked } from '@/lib/email/arrival-drafts'
import { parseLane } from '@/lib/email/lanes'
import { askSort } from '@/lib/email/sort-mail'
import { listedEmailAccountIds } from '@/lib/email/listed-accounts'
import { HEADER_ROW_COLUMNS, withLiveHeaders, type HeaderRow } from '@/lib/email/thread-headers'

export const maxDuration = 60

const DAYS = 30
const EMAILS_MAX = 60
const PER_CALL = 20

/**
 * POST { name, rule } → { fits: [{ id, account }], who, of }: which of the last
 * month's emails would go in a lane described like this, before it is added.
 * Reads who sent each, its subject and its preview. Keeps nothing.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth
  const lane = parseLane(await request.json().catch(() => null))
  if (!lane) return badRequest('Say what goes in the lane')
  const db = getServiceClient()
  if (await draftingBlocked(db, user.id, workspaceId)) return apiError('Your plan’s AI use is up for now', { status: 429, code: 'USAGE' })
  try {
    const accountIds = await listedEmailAccountIds(supabase, user.id, workspaceId, new URLSearchParams({ readable: '1' }))
    if (!accountIds.length) return NextResponse.json({ fits: [], of: 0 })
    const { data, error } = await db
      .from('email_thread_index')
      .select(`${HEADER_ROW_COLUMNS}, from_email`)
      .eq('user_id', user.id)
      .eq('workspace_id', workspaceId)
      .in('account_id', accountIds)
      .in('folder', ['inbox', 'archive'])
      .gt('last_message_at', new Date(Date.now() - DAYS * 86_400_000).toISOString())
      .order('last_message_at', { ascending: false })
      .limit(EMAILS_MAX)
    if (error) return serverError(error.message)
    type Row = HeaderRow & { from_email: string | null }
    const all = (data ?? []) as unknown as Row[]
    const read = await Promise.all(
      Array.from({ length: Math.ceil(all.length / PER_CALL) }, async (_, i) => {
        const rows = await withLiveHeaders(db, { userId: user.id, workspaceId, rows: all.slice(i * PER_CALL, (i + 1) * PER_CALL) })
        const emails = rows.map((r, n) => ({ n: n + 1, from: [r.from_name, r.from_email].filter(Boolean).join(' '), subject: r.subject ?? '', text: r.snippet ?? '' }))
        const answers = await askSort(db, { userId: user.id, workspaceId, emails, lanes: [{ id: 'new', name: lane.name, rule: lane.rule }] })
        return rows.filter((_r, n) => answers.get(n + 1)?.lane === 'new')
      }),
    )
    const who = [...new Set(read.flat().map((r) => r.from_name?.trim() || r.from_email).filter(Boolean))].slice(0, 3)
    return NextResponse.json({ who, fits: read.flat().map((r) => ({ id: r.provider_thread_id, account: r.account_id })), of: all.length })
  } catch (err) {
    console.error('[mail-lanes] fit not counted:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
