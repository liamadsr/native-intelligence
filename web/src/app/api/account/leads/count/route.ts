import { NextResponse } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { countWaiting } from '@/lib/leads/read'

/** How many people wait for an answer (the number beside Leads in the sidebar). */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json({ waiting: await countWaiting(auth.supabase, auth.workspaceId) })
  } catch (err) {
    console.error('[leads] count failed:', err instanceof Error ? err.message : err)
    return serverError('Could not count leads')
  }
}
