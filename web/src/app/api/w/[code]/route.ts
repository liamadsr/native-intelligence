/** /w/<code> without signing in: the draft's pages to look at, and adding a photo (src/lib/sites/links.ts). It can't change a word or put anything online. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest, conflict, notFound, rateLimited, serverError } from '@/lib/api-errors'
import { siteOfCode } from '@/lib/sites/links'
import { addPhoto, photoTriesUsed, readPhotoPost } from '@/lib/sites/photos'
import { previewPage } from '@/lib/sites/view'

type Ctx = { params: Promise<{ code: string }> }
const GONE = 'This link has ended. Ask your agent for a new one.'

export async function GET(request: NextRequest, { params }: Ctx): Promise<Response> {
  const { code } = await params
  try {
    const site = await siteOfCode(getServiceClient(), code)
    if (!site) return notFound(GONE)
    const html = site.draft && previewPage(site.draft, request.nextUrl.searchParams.get('page') ?? '', (id) => `/api/w/${code}/photos/${id}`)
    if (!html || !site.draft) return notFound('That page is gone.')
    return NextResponse.json({ html, pages: site.draft.pages.map((p) => ({ slug: p.slug, title: p.slug ? p.title : 'Home' })) }, { headers: { 'cache-control': 'private, no-store' } })
  } catch {
    return serverError('The page didn’t load.')
  }
}

export async function POST(request: NextRequest, { params }: Ctx): Promise<Response> {
  const { code } = await params
  try {
    const db = getServiceClient()
    const site = await siteOfCode(db, code)
    if (!site) return notFound(GONE)
    // Counted before the photo is read: reading one is the costly part.
    if (photoTriesUsed(site.id, Date.now())) return rateLimited('That’s a lot of photos for one hour. Try again later.')
    const post = await readPhotoPost(request)
    if (!post) return badRequest('Pick a photo of at most 12 MB.')
    const out = await addPhoto(db, site, post.bytes, post.note)
    return out.ok ? NextResponse.json({ photo: { id: out.photo.id } }) : conflict(out.error)
  } catch (err) {
    console.error('[sites] photo by link failed:', err instanceof Error ? err.message : err)
    return serverError('The photo didn’t arrive. Try again.')
  }
}
