/** /w/<code> without signing in: the draft's pages to look at, adding a photo, and choosing what comes over from an old website (src/lib/sites/links.ts). It can't put anything online. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest, conflict, notFound, rateLimited, serverError } from '@/lib/api-errors'
import { businessOwnerUserId } from '@/lib/customers/store'
import { siteOfCode } from '@/lib/sites/links'
import { actOnOld, OldActionBody } from '@/lib/sites/old/act'
import { readOldView } from '@/lib/sites/old/view'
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

/** A tick, an answer, or "Make it": the owner has the link and nobody else. What is made waits for its own yes. */
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<Response> {
  const { code } = await params
  try {
    const parsed = OldActionBody.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return badRequest('That didn’t work. Load the page again.')
    const db = getServiceClient()
    const site = await siteOfCode(db, code)
    if (!site) return notFound(GONE)
    const ownerUserId = site.ownerUserId || (await businessOwnerUserId(db, site.workspaceId))
    if (!ownerUserId) return notFound(GONE)
    const out = await actOnOld(db, { workspaceId: site.workspaceId, userId: ownerUserId, ownerUserId, how: 'link' }, parsed.data)
    if (!out.ok) return conflict(out.error)
    return NextResponse.json({ found: (await readOldView(db, site))?.found ?? null }, { headers: { 'cache-control': 'private, no-store' } })
  } catch (err) {
    console.error('[sites] choice by link failed:', err instanceof Error ? err.message : err)
    return serverError('That didn’t work. Try again.')
  }
}
