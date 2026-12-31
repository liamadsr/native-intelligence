/** A photo of the website a business had, while its owner chooses what comes over. */
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { oldPhotoResponse } from '@/lib/sites/old/view'
import { getSite } from '@/lib/sites/store'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id' })
  if (auth instanceof Response) return auth
  try {
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    return (site && (await oldPhotoResponse(db, site, (await params).id))) ?? notFound('That photo is gone.')
  } catch {
    return serverError('The photo didn’t load.')
  }
}
