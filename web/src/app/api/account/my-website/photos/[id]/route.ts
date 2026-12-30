/** One photo of the business's website: the picture, what is on it, and taking it off. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { conflict, forbidden, notFound, serverError } from '@/lib/api-errors'
import { notePhoto, photoResponse, removePhoto } from '@/lib/sites/photos'
import { getSite } from '@/lib/sites/store'

type Ctx = { params: Promise<{ id: string }> }

async function open({ params }: Ctx, change: boolean) {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (change && auth.member.role !== 'owner' && auth.member.role !== 'admin') return forbidden('Only the owner or an admin can change the website.')
  const { id } = await params
  const db = getServiceClient()
  const site = /^[0-9a-f-]{36}$/i.test(id) ? await getSite(db, auth.workspaceId) : null
  return site ? { db, site, id } : notFound()
}

export async function GET(_: NextRequest, ctx: Ctx): Promise<Response> {
  try {
    const at = await open(ctx, false)
    return at instanceof Response ? at : ((await photoResponse(at.db, at.site.id, at.id)) ?? notFound())
  } catch {
    return serverError()
  }
}
export async function PATCH(request: NextRequest, ctx: Ctx): Promise<Response> {
  try {
    const at = await open(ctx, true)
    if (at instanceof Response) return at
    const note = ((await request.json().catch(() => null)) as { note?: unknown } | null)?.note
    return typeof note === 'string' && (await notePhoto(at.db, at.site.id, at.id, note)) ? NextResponse.json({ ok: true }) : notFound()
  } catch {
    return serverError('That didn’t save. Try again.')
  }
}
export async function DELETE(_: NextRequest, ctx: Ctx): Promise<Response> {
  try {
    const at = await open(ctx, true)
    if (at instanceof Response) return at
    const out = await removePhoto(at.db, at.site, at.id)
    return out.ok ? NextResponse.json({ ok: true }) : conflict(out.error)
  } catch {
    return serverError('The photo is still there. Try again.')
  }
}
