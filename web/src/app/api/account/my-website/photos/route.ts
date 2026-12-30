/** The photos for the business's website: the list, and adding one. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, conflict, forbidden, serverError } from '@/lib/api-errors'
import { businessOwnerUserId } from '@/lib/customers/store'
import { addPhoto, readPhotoPost } from '@/lib/sites/photos'
import { businessOf, ensureSite, getSite, listPhotos } from '@/lib/sites/store'
import type { SitePhoto } from '@/lib/sites/types'

const view = (p: SitePhoto) => ({ id: p.id, width: p.width, height: p.height, note: p.note })

export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id' })
  if (auth instanceof Response) return auth
  try {
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    return NextResponse.json({ photos: site ? (await listPhotos(db, site.id)).map(view) : [] })
  } catch {
    return serverError('Your photos didn’t load.')
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (auth.member.role !== 'owner' && auth.member.role !== 'admin') return forbidden('Only the owner or an admin can change the website.')
  const post = await readPhotoPost(request)
  if (!post) return badRequest('Pick a photo of at most 12 MB.')
  try {
    const db = getServiceClient()
    const site = await ensureSite(db, { workspaceId: auth.workspaceId, ownerUserId: (await businessOwnerUserId(db, auth.workspaceId)) ?? auth.user.id, name: (await businessOf(db, auth.workspaceId, [])).name })
    const out = await addPhoto(db, site, post.bytes, post.note)
    return out.ok ? NextResponse.json({ photo: view(out.photo) }) : conflict(out.error)
  } catch (err) {
    console.error('[sites] photo failed:', err instanceof Error ? err.message : err)
    return serverError('The photo didn’t arrive. Try again.')
  }
}
