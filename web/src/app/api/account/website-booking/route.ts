import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, forbidden, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { appUrl } from '@/lib/app-url'
import { normalizeEmail } from '@/lib/crm/import/record'
import { isAdmin } from '@/lib/customer-calls/owner'
import { requireConnection } from '@/lib/website-booking/api'
import { readWebsitePage } from '@/lib/website-booking/page'
import { connectWebsite, setupSteps, turnOff } from '@/lib/website-booking/setup'
import { patchConnection } from '@/lib/website-booking/store'

const failed = (what: string, err: unknown) => {
  console.error(`[website-booking] ${what} failed: ${err instanceof Error ? err.message : String(err)}`)
  return serverError('Something went wrong. Try again in a minute')
}

/** Settings › Availability › Your website. */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await readWebsitePage(getServiceClient(), { workspaceId: auth.workspaceId, canEdit: isAdmin(auth.member.role), viewer: auth.supabase }))
  } catch (err) {
    return failed('page', err)
  }
}

/** { host, book_without_asking }: connects a website. Its key and signing secret are in this answer only. */
export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden('Only the workspace owner or an admin can change this')
  const body = (await request.json().catch(() => null)) as { host?: unknown; book_without_asking?: unknown } | null
  if (typeof body?.host !== 'string') return badRequest('Type your website’s address')
  try {
    const db = getServiceClient()
    const made = await connectWebsite(db, { workspaceId: auth.workspaceId, host: body.host, bookWithoutAsking: body.book_without_asking !== false })
    if (!made.ok) return apiError(made.error, { status: made.status })
    const page = await readWebsitePage(db, { workspaceId: auth.workspaceId, canEdit: true, viewer: auth.supabase })
    return NextResponse.json({ key: made.key, secret: made.secret, steps: setupSteps(page.connection!.host, appUrl()), page }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return failed('connect', err)
  }
}

/** { book_without_asking?, email_owner?, owner_email? (null: the address they sign in with) } */
export async function PATCH(request: NextRequest): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const patch: Parameters<typeof patchConnection>[2] = {}
  if (typeof body?.book_without_asking === 'boolean') patch.book_without_asking = body.book_without_asking
  if (typeof body?.email_owner === 'boolean') patch.email_owner = body.email_owner
  if (body?.owner_email === null) patch.owner_email = null
  else if (body?.owner_email !== undefined) {
    const email = normalizeEmail(body.owner_email)
    if (!email) return badRequest('That isn’t an email address')
    patch.owner_email = email
  }
  if (!Object.keys(patch).length) return badRequest('Nothing to change')
  try {
    await patchConnection(found.db, found.connection.id, patch)
    return NextResponse.json(await readWebsitePage(found.db, { workspaceId: found.workspaceId, canEdit: true, viewer: found.viewer }))
  } catch (err) {
    return failed('settings', err)
  }
}

/** Disconnects it. Its bookings stay. */
export async function DELETE(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    await turnOff(found.db, found.connection, true)
    return NextResponse.json(await readWebsitePage(found.db, { workspaceId: found.workspaceId, canEdit: true, viewer: found.viewer }))
  } catch (err) {
    return failed('disconnect', err)
  }
}
