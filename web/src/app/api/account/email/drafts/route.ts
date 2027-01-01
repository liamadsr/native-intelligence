import { createClient } from '@/lib/supabase/server'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { listEmailDrafts } from '@/lib/email/draft-list'
import { NextResponse, type NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  const { searchParams } = request.nextUrl
  const status = searchParams.get('status') || 'pending_review'
  const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10), 100)

  const { data, error } = await listEmailDrafts(supabase, {
    workspaceId,
    userId: user.id,
    status,
    limit,
    columns: '*, email_thread:email_thread_id(from_email, provider_thread_id)',
  })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ drafts: data || [] })
}
