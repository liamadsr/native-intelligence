import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/admin'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { NextResponse, type NextRequest } from 'next/server'
import { studioShareContext } from '@/lib/studio/server/share-video'
import { ensureShareRender, settleShareRender } from '@/lib/studio/server/share-render'
import { StudioError } from '@/lib/studio/server/errors'

/**
 * POST /api/account/shares/[id]/render {job_id?}: "Update to the current cut"
 * in a Studio video's Share dialog. Takes a finished export of the video as it
 * is now, or `job_id`, the person's Mac export uploading for sharing (the
 * desktop app's dialog starts it); never queues one (Liam, 11-30: no export on
 * our server). Neither: 409 NEEDS_RENDER. The link keeps playing the render it
 * has until the new one is ready (docs/plans/studio-share-link.md §1).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  // The member's own view of the share (RLS, migration 447/728).
  const { data: share } = await supabase
    .from('share')
    .select('id, shareable_type, shareable_id, is_active')
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (!share || share.shareable_type !== 'studio_video' || !share.is_active) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const studio = await studioShareContext(getServiceClient(), user.id, workspaceId, share.shareable_id)
  if ('error' in studio) return NextResponse.json({ error: studio.error }, { status: studio.status })

  try {
    const body = (await request.json().catch(() => ({}))) as { job_id?: unknown }
    await ensureShareRender(studio.ctx, share.id, share.shareable_id, { refresh: true, jobId: body?.job_id })
    const { key: _key, ...render } = await settleShareRender(studio.ctx, share.id, studio.digest)
    return NextResponse.json({ render })
  } catch (err) {
    if (err instanceof StudioError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    console.error('[shares] updating a video render failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: "The video couldn't be prepared." }, { status: 500 })
  }
}
