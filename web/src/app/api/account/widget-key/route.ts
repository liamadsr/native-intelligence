import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, rateLimited, unauthorized } from '@/lib/api-errors'
import { isDeviceToken } from '@/lib/device-tokens'
import { isUuid } from '@/lib/team-chat/types'
import { getServiceClient } from '@/lib/supabase/service'
import { issueWidgetKey } from '@/lib/widget/key'
import { widgetFailure, withinLimit } from '@/lib/widget/request'

const ISSUED_PER_HOUR = 30

/**
 * POST /api/account/widget-key: the signed-in person's app asks for the key
 * its Home Screen widget reads with (src/lib/widget/key.ts), for the workspace
 * the request names (x-workspace-id). `{ install_id, bundle_id, environment }`
 * → `{ key, expires_at }`. Asking again replaces the install's key.
 */
export async function POST(request: Request) {
  // A headless device's token is not a person signed in on a phone, and a key would outlive its being revoked.
  const bearer = (await headers()).get('authorization')?.replace(/^Bearer +/i, '') ?? ''
  if (isDeviceToken(bearer)) return unauthorized()
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth

  const body = (await request.json().catch(() => null)) as { install_id?: unknown; bundle_id?: unknown; environment?: unknown } | null
  const installId = body?.install_id
  const bundleId = body?.bundle_id
  const environment = body?.environment
  if (!isUuid(installId)) return badRequest('install_id must be a uuid')
  if (typeof bundleId !== 'string' || !/^[A-Za-z0-9.-]{1,200}$/.test(bundleId)) return badRequest('bundle_id is missing or not a bundle id')
  if (environment !== 'sandbox' && environment !== 'production') return badRequest('environment must be sandbox or production')
  if (!withinLimit(`issue:${auth.user.id}`, ISSUED_PER_HOUR, 60 * 60_000)) return rateLimited()

  try {
    const { key, expiresAt } = await issueWidgetKey(getServiceClient(), { installId, userId: auth.user.id, workspaceId: auth.workspaceId, bundleId, environment })
    return NextResponse.json({ key, expires_at: expiresAt }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return widgetFailure('issue', err)
  }
}
