/** GET /api/account/prospecting/ready: can a search start, and what has the month used (src/lib/prospecting/ready.ts). */
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { readReady } from '@/lib/prospecting/ready'

export async function GET() {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  try {
    return NextResponse.json(await readReady(getServiceClient(), { workspaceId, userId: user.id, userEmail: user.email ?? null }))
  } catch (err) {
    // The spend and seat reads throw rather than guess: a page that can't tell
    // says so, it doesn't offer a button that spends.
    console.error('[prospecting] ready read failed:', err instanceof Error ? err.message : String(err))
    return serverError()
  }
}
