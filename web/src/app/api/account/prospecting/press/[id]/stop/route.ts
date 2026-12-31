/** POST /api/account/prospecting/press/[id]/stop: stop a search between or inside its steps. What it found stays. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { stopPress } from '@/lib/prospecting/press'

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { id } = await params
  try {
    const result = await stopPress(getServiceClient(), { workspaceId: auth.workspaceId, pressId: id })
    if (!result.ok) return notFound('Search not found')
    return NextResponse.json({ status: result.status })
  } catch (err) {
    console.error('[prospecting] stop failed:', err instanceof Error ? err.message : String(err))
    return serverError()
  }
}
