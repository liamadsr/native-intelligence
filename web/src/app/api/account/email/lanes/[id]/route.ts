import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { isPre751Error, readLaneRows } from '@/lib/email/lane-store'
import { BUILTIN_LANES, parseLaneChange } from '@/lib/email/lanes'

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isBuiltin = (id: string) => (BUILTIN_LANES as readonly string[]).includes(id)

/** GET → { lane }: what the person set for it (its words, and who always goes there). */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!isBuiltin(id) && !UUID.test(id)) return notFound('No such lane')
  try {
    const row = (await readLaneRows(getServiceClient(), auth.user.id)).find((r) => (r.kind === 'own' ? r.id : r.kind) === id)
    if (!row && !isBuiltin(id)) return notFound('No such lane')
    return NextResponse.json({ lane: { id, name: row?.name ?? null, rule: row?.rule ?? null, always: [...(row?.people ?? []), ...(row?.domains ?? [])] } })
  } catch (err) {
    console.error('[mail-lanes] lane not read:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

/** PATCH { name?, rule?, always? }: `always` is every address and domain that always goes there. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { user } = auth
  const { id } = await params
  if (!isBuiltin(id) && !UUID.test(id)) return notFound('No such lane')
  const change = parseLaneChange(await request.json().catch(() => null), { own: !isBuiltin(id) })
  if (!change) return badRequest('Use a name, a line, and addresses such as name@company.com or company.com')
  const db = getServiceClient()
  const now = new Date().toISOString()
  try {
    const rows = await readLaneRows(db, user.id)
    const row = rows.find((r) => (r.kind === 'own' ? r.id : r.kind) === id)
    if (!row && !isBuiltin(id)) return notFound('No such lane')
    // Someone is always in one lane only: naming them here takes them out of the others.
    for (const other of rows.filter((r) => r !== row)) {
      const people = other.people.filter((p) => !change.people?.includes(p))
      const domains = other.domains.filter((d) => !change.domains?.includes(d))
      if (people.length === other.people.length && domains.length === other.domains.length) continue
      const { error } = await db.from('mail_lane').update({ people, domains, updated_at: now }).eq('id', other.id).eq('user_id', user.id)
      if (error) throw Object.assign(new Error(error.message), { code: error.code })
    }
    const { error } = row
      ? await db.from('mail_lane').update({ ...change, updated_at: now }).eq('id', row.id).eq('user_id', user.id)
      : await db.from('mail_lane').insert({ user_id: user.id, kind: id, ...change })
    if (error) throw Object.assign(new Error(error.message), { code: error.code })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (isPre751Error(err as { code?: string; message?: string })) return serverError('Lanes can’t be changed yet')
    console.error('[mail-lanes] lane not changed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}

/** DELETE: a lane the person added. Its email goes back to where its senders belong; none is deleted. */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!UUID.test(id)) return notFound('No such lane')
  const { data, error } = await getServiceClient().from('mail_lane').delete().eq('id', id).eq('user_id', auth.user.id).eq('kind', 'own').select('id')
  if (error) {
    console.error('[mail-lanes] lane not removed:', error.message)
    return serverError()
  }
  return data?.length ? NextResponse.json({ ok: true }) : notFound('No such lane')
}
