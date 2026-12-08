import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { readEngines } from '@/lib/ai/jobs/engines'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'

/**
 * GET /api/account/ai-jobs/engines — Configured providers on Settings › Model providers
 * (src/lib/ai/jobs/engines.ts): our models' cost (and, for an admin, calls
 * our own key should have taken), the ChatGPT plan's connection, and each
 * computer's agents and local models. The person's own, across workspaces.
 */
export async function GET(request: Request) {
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await readEngines(getServiceClient(), auth.user))
  } catch (err) {
    return serverError('Could not read your engines', err instanceof Error ? err.message : String(err))
  }
}
