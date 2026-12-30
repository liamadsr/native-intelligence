/** One page of the draft, or of a version, as HTML for the Website page's frame. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { getSite, getVersion } from '@/lib/sites/store'
import { previewPage } from '@/lib/sites/view'

export async function GET(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id' })
  if (auth instanceof Response) return auth
  const { searchParams } = request.nextUrl
  try {
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    const version = searchParams.get('version')
    if (version && !/^[0-9a-f-]{36}$/i.test(version)) return notFound()
    const content = site && (version ? (await getVersion(db, site.id, version))?.content : site.draft)
    const html = content && previewPage(content, searchParams.get('page') ?? '', (id) => `/api/account/my-website/photos/${id}`)
    if (!html) return notFound('That page is gone.')
    return NextResponse.json({ html, pages: content.pages.map((p) => ({ slug: p.slug, title: p.slug ? p.title : 'Home' })) }, { headers: { 'cache-control': 'private, no-store' } })
  } catch (err) {
    console.error('[sites] preview failed:', err instanceof Error ? err.message : err)
    return serverError('The page didn’t load.')
  }
}
