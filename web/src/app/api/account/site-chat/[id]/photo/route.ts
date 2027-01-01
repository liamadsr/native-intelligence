import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { chatPhoto } from '@/lib/site-chat/people'
import { siteChatOn } from '@/lib/site-chat/switch'
import { LIMITS } from '@/lib/site-chat/types'

/** A photo for the next message in a website chat: checked and written again like a visitor's (src/lib/site-chat/photos.ts). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id) || !siteChatOn(auth.workspaceId)) return notFound('That chat isn’t here any more.')
  const tooBig = () => apiError('That photo is over 10 MB. Try a smaller one.', { status: 413, code: 'PHOTO_SIZE' })
  if (Number(request.headers.get('content-length') ?? 0) > LIMITS.photoBytes + 100_000) return tooBig()
  const file = (await request.formData().catch(() => null))?.get('photo')
  if (!(file instanceof Blob)) return badRequest('Pick a photo first.')
  if (file.size > LIMITS.photoBytes) return tooBig()
  try {
    const out = await chatPhoto(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId }, id, Buffer.from(await file.arrayBuffer()))
    return out.ok ? NextResponse.json({ photo: out.photo }) : apiError(out.words, { status: out.status, code: out.code })
  } catch (err) {
    console.error(`[site-chat] thread=${id} a photo was not kept:`, err instanceof Error ? err.message : err)
    return serverError('That photo didn’t upload. Try again in a moment.')
  }
}
