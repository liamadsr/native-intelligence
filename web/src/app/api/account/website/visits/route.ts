import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { VisitsAction, visitsAct } from '@/lib/site-visits/act'
import { contactVisits, deleteContactVisits, nowView, sourceView, visitList, visitorsView, visitView } from '@/lib/site-visits/read'
import { RANGES, type Range } from '@/lib/site-visits/types'
import { outcomeError } from '@/lib/website/http'

/**
 * Who comes to the workspace's website (src/lib/site-visits/read.ts says who sees what).
 *
 *   GET                       the page; `range` is week, month or year.
 *   GET    ?now=1             who is on it this minute, and who was today.
 *   GET    ?list=all|touched  visits, newest first; `before` for the next hundred.
 *   GET    ?visit=<id>        one visit and that person's others; `?chat=<id>`: of the one who wrote there.
 *   GET    ?from=<source>     the ones from one source.
 *   GET    ?contact=<id>      a contact's visits as text; `count=1`: how many, and the latest.
 *   DELETE ?contact=<id>      deletes them; an owner or admin.
 *   POST                      one action, answered with the page as it now is.
 */
export const maxDuration = 60

const isId = (v: string | null): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)
const rangeOf = (v: string | null): Range => ((RANGES as readonly string[]).includes(v ?? '') ? (v as Range) : 'month')

export async function GET(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  const q = new URL(request.url).searchParams
  const range = rangeOf(q.get('range'))
  const answer = (v: unknown) => (v ? NextResponse.json(v) : notFound('Not found'))
  try {
    const db = getServiceClient()
    if (q.has('now')) return answer(await nowView(db, who))
    if (q.has('list')) return answer(await visitList(db, who, { range, touched: q.get('list') === 'touched', before: Number.isNaN(Date.parse(q.get('before') ?? '')) ? null : q.get('before') }))
    if (q.has('visit') || q.has('chat')) {
      const id = q.get('visit') ?? q.get('chat')
      return isId(id) ? answer(await visitView(db, who, q.has('visit') ? { id } : { thread: id })) : notFound('Not found')
    }
    if (q.has('from')) return answer(await sourceView(db, who, (q.get('from') ?? '').slice(0, 120), range))
    if (q.has('contact')) {
      const id = q.get('contact')
      const got = isId(id) ? await contactVisits(db, who, id) : null
      if (!got) return notFound('Not found')
      if (q.has('count')) return NextResponse.json({ count: got.count, latest: got.latest, canDelete: got.canDelete })
      return new Response(got.text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="website-visits.txt"', 'Cache-Control': 'private, no-store' } })
    }
    return NextResponse.json(await visitorsView(db, who, range))
  } catch (err) {
    console.error('[site-visits] the page was not read:', err instanceof Error ? err.message : err)
    return serverError('Your visitors didn’t load just now.')
  }
}

export async function DELETE(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const id = new URL(request.url).searchParams.get('contact')
  if (!isId(id)) return notFound('Not found')
  try {
    const count = await deleteContactVisits(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId }, id)
    return count === null ? notFound('Not found') : NextResponse.json({ count })
  } catch (err) {
    console.error('[site-visits] a contact’s visits were not deleted:', err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}

export async function POST(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const body = (await request.json().catch(() => null)) as { range?: string } | null
  const parsed = VisitsAction.safeParse(body)
  if (!parsed.success) return badRequest('That can’t be done here.')
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  try {
    const db = getServiceClient()
    const out = await visitsAct(db, who, parsed.data)
    if (!out.ok) return 'outcome' in out ? outcomeError(out.outcome) : apiError(out.words, { status: out.status, code: 'NOT_DONE' })
    return NextResponse.json(await visitorsView(db, who, rangeOf(body?.range ?? null)))
  } catch (err) {
    console.error(`[site-visits] ${parsed.data.do} failed:`, err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}
