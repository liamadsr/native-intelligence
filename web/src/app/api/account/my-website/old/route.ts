/** The website a business had, beside its new one: where its pages went (GET), and files to read instead of an address (POST). The presses go through ../route.ts. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, conflict, forbidden, notFound, serverError } from '@/lib/api-errors'
import { readBody } from '@/lib/sites/hosting/serve'
import { addFiles } from '@/lib/sites/old/bring'
import { currentOld } from '@/lib/sites/old/store'
import { OLD_LIMITS } from '@/lib/sites/old/types'
import { readWent } from '@/lib/sites/old/view'
import { getSite } from '@/lib/sites/store'
import { readSiteView } from '@/lib/sites/view'

export const maxDuration = 60

export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  try {
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    const went = site && (await readWent(db, site))
    return went ? NextResponse.json(went) : notFound('There’s no old website beside this one.')
  } catch (err) {
    console.error('[sites] old website read failed:', err instanceof Error ? err.message : err)
    return serverError('That didn’t load.')
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (auth.member.role !== 'owner' && auth.member.role !== 'admin') return forbidden('Only the owner or an admin can change the website.')
  try {
    const body = await readBody(request, OLD_LIMITS.fileBytes + 64_000)
    const form = body && (await new Response(body as BodyInit, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null))
    const sent = form ? form.getAll('file').filter((f): f is File => f instanceof File) : []
    if (!sent.length) return badRequest('Pick up to 10 files, 25 MB together.')
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    const old = site && (await currentOld(db, site.id))
    if (!site || !old) return notFound('Type your website’s address first.')
    const out = await addFiles(db, site, old, await Promise.all(sent.slice(0, OLD_LIMITS.files).map(async (f) => ({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }))), auth.user.id)
    return out.ok ? NextResponse.json(await readSiteView(db, { workspaceId: auth.workspaceId, userId: auth.user.id, role: auth.member.role ?? null })) : conflict(out.error)
  } catch (err) {
    console.error('[sites] files not read:', err instanceof Error ? err.message : err)
    return serverError('The files didn’t arrive. Try again.')
  }
}
