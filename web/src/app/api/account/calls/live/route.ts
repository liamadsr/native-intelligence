import { NextResponse } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { liveCalls } from '@/lib/customer-calls/page'

/** GET → { calls }: customers on the phone with the agent now, for the strip on Leads. */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json({ calls: await liveCalls(auth.supabase, auth.workspaceId) })
  } catch (err) {
    return serverError(err instanceof Error ? err.message : undefined)
  }
}
