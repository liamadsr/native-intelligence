/**
 * /api/account/seo/audits/[id]/fixes: the audit's fix list, and every press on it.
 *
 *   GET    the list (src/lib/seo/fixes/list.ts). The page polls it while work
 *          is going on.
 *   POST   { action, ... }, one press:
 *            start        { kinds, let_training? }   prepare these fixes
 *            stop | dont_use | prepare_again | try_again | drop | undo | look  { change_id }
 *            leave_out    { change_id, fix_ids } | { change_id, fix_id, key }
 *            words        { change_id, fix_id, key, words }
 *            put_online   { change_id, head_sha }     the yes, for that version
 *            look_mine    { kind }                    "I did it, look again"
 *            ignore | unignore  { kind, keys } | { keys }
 *
 * Any member reads, ignores and looks again. Changing the website is its
 * connector's alone, checked again in src/lib/seo/fixes/work.ts.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { getSiteAudit } from '@/lib/seo/audit/queries'
import { fixList } from '@/lib/seo/fixes/list'
import { findingsOf } from '@/lib/seo/fixes/findings'
import { findingKey, siteHost } from '@/lib/seo/fixes/keys'
import { ignoreFindings, readersOf, unignore } from '@/lib/seo/fixes/store'
import { changeWords, dontUse, dropFailed, leaveOut, leaveOutPlace, lookAtMine, lookNow, prepareAgain, putOnline, startFixes, stopPreparing, tryAgain, undoFixes } from '@/lib/seo/fixes/work'

export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const texts = (v: unknown, max: number): string[] | null => (Array.isArray(v) && v.length > 0 && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= 100) ? (v as string[]) : null)

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!UUID.test(id)) return notFound('Check not found')
  try {
    const svc = getServiceClient()
    const audit = await getSiteAudit(svc, auth.workspaceId, id)
    if (!audit) return notFound('Check not found')
    return NextResponse.json({ audit, list: await fixList(svc, { userId: auth.user.id, workspaceId: auth.workspaceId }, audit) })
  } catch (err) {
    console.error('[seo-fix] list failed', err)
    return serverError('Could not load the list just now.')
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!UUID.test(id)) return notFound('Check not found')
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  const change = typeof body?.change_id === 'string' && UUID.test(body.change_id) ? body.change_id : null
  const needs = badRequest('That press was missing something. Load the page again.')
  try {
    const svc = getServiceClient()
    const audit = await getSiteAudit(svc, who.workspaceId, id)
    if (!audit) return notFound('Check not found')
    const host = siteHost(audit.start_url) ?? audit.host
    const reply = (out: { ok: true } | { ok: false; code: string; error: string }) => (out.ok ? NextResponse.json(out) : apiError(out.error, { status: out.code === 'NOT_FOUND' ? 404 : 409, code: out.code }))
    switch (body?.action) {
      case 'start': {
        const kinds = texts(body.kinds, 40)
        if (!kinds) return needs
        return reply(await startFixes(svc, who, { auditId: id, kinds, ...(typeof body.let_training === 'boolean' ? { letTraining: body.let_training } : {}) }))
      }
      case 'look_mine':
        return typeof body.kind === 'string' ? reply(await lookAtMine(svc, who, id, body.kind)) : needs
      case 'ignore': {
        const keys = texts(body.keys, 500)
        if (!keys || typeof body.kind !== 'string') return needs
        const kind = body.kind
        const robots = new URL('/robots.txt', audit.start_url).href
        const known = kind === 'readers' || kind === 'readers_host' ? (await readersOf(svc, who.workspaceId, id)).map((c) => ({ key: findingKey(kind, robots, c.bot), url: robots })) : await findingsOf(svc, who.workspaceId, id, [kind])
        await ignoreFindings(svc, { ...who, host, findings: known.filter((f) => keys.includes(f.key)).map((f) => ({ key: f.key, kind, url: f.url })) })
        return NextResponse.json({ ok: true })
      }
      case 'unignore': {
        const keys = texts(body.keys, 500)
        if (!keys) return needs
        await unignore(svc, who.workspaceId, host, keys)
        return NextResponse.json({ ok: true })
      }
    }
    if (!change) return needs
    switch (body?.action) {
      case 'stop':
        return reply(await stopPreparing(svc, who, change))
      case 'dont_use':
        return reply(await dontUse(svc, who, change))
      case 'prepare_again':
        return reply(await prepareAgain(svc, who, change))
      case 'try_again':
        return reply(await tryAgain(svc, who, change))
      case 'drop':
        return reply(await dropFailed(svc, who, change))
      case 'undo':
        return reply(await undoFixes(svc, who, change))
      case 'look':
        return reply(await lookNow(svc, who, change))
      case 'leave_out': {
        if (typeof body.fix_id === 'string' && typeof body.key === 'string') return reply(await leaveOutPlace(svc, who, change, { fixId: body.fix_id, key: body.key }))
        const ids = texts(body.fix_ids, 40)
        return ids ? reply(await leaveOut(svc, who, change, ids)) : needs
      }
      case 'words':
        return typeof body.fix_id === 'string' && typeof body.key === 'string' && typeof body.words === 'string' ? reply(await changeWords(svc, who, change, { fixId: body.fix_id, key: body.key, words: body.words.slice(0, 5_000) })) : needs
      case 'put_online':
        return typeof body.head_sha === 'string' ? reply(await putOnline(svc, who, change, body.head_sha)) : needs
    }
    return needs
  } catch (err) {
    console.error('[seo-fix] press failed', body?.action, err)
    return serverError('I couldn’t do that just now. Try again in a moment.')
  }
}
