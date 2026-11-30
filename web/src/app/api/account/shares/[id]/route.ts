import { createClient } from '@/lib/supabase/server'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { NextResponse, type NextRequest } from 'next/server'
import { appUrl as appAddress } from '@/lib/app-url'
import { getServiceClient } from '@/lib/admin'
import { forgetShareRender } from '@/lib/studio/server/share-render'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  const { data: share, error } = await supabase
    .from('share')
    .select('id, shareable_type, shareable_id')
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .single()

  if (error || !share) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return NextResponse.json(share)
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  const body = await request.json()
  const allowedFields = [
    'access_level',
    'is_active',
    'expires_at',
    'show_transcript',
    'show_ai_summary',
    'show_decisions',
  ] as const

  const updates: Record<string, unknown> = {}
  for (const field of allowedFields) {
    if (field in body) {
      updates[field] = body[field]
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
  }

  // A Studio video's link is view only (comments have no Studio kind).
  if (updates.access_level !== undefined && updates.access_level !== 'view') {
    const { data: target } = await supabase
      .from('share')
      .select('shareable_type')
      .eq('id', id)
      .eq('workspace_id', workspaceId)
      .maybeSingle()
    if (target?.shareable_type === 'studio_video') {
      return NextResponse.json({ error: 'A Studio video can be shared to view only' }, { status: 400 })
    }
  }

  const { data: share, error } = await supabase
    .from('share')
    .update(updates)
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!share) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const appUrl = appAddress()
  return NextResponse.json({
    share: { ...share, share_url: `${appUrl}/s/${share.share_token}` },
  })
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  const { data: removed, error } = await supabase
    .from('share')
    .delete()
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, shareable_type')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // A video's link held its render past the 30 days exports are kept: let go,
  // it follows the usual rule (share-render.ts).
  if ((removed ?? []).some((r) => r.shareable_type === 'studio_video')) {
    await forgetShareRender({ supabase: getServiceClient(), workspaceId, userId: user.id }, id).catch(() => undefined)
  }

  return NextResponse.json({ ok: true })
}
