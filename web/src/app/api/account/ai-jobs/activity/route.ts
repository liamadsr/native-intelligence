import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import type { AiJobActivityResponse } from '@/lib/ai/jobs/activity-types'
import { readAiJobActivity } from '@/lib/ai/jobs/activity'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'

/**
 * GET /api/account/ai-jobs/activity — what is running now and what ran in
 * the last 7 days, by job, for the Models page (AiJobActivityResponse,
 * src/lib/ai/jobs/activity-types.ts; how rows are grouped:
 * src/lib/ai/jobs/activity.ts).
 *
 * The person's own work across their workspaces, so a signed-in user, not a
 * workspace; a device token is refused. Read with the service client, every
 * query keyed on the verified user. Before migration 730 it still answers
 * (Recent from the raw rows).
 */
export async function GET(request: Request) {
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  try {
    const body: AiJobActivityResponse = await readAiJobActivity(getServiceClient(), auth.user.id)
    return NextResponse.json(body)
  } catch (err) {
    return serverError('Could not read your AI activity', err instanceof Error ? err.message : String(err))
  }
}
