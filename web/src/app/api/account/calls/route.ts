import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, forbidden, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { locateAddress } from '@/lib/customer-calls/geo'
import { isAdmin } from '@/lib/customer-calls/owner'
import { readCallsPage } from '@/lib/customer-calls/page'
import { readCallSettings, writeCallSettings, writeJobsPerDay } from '@/lib/customer-calls/store'
import { DEFAULT_CALL_HOURS, parseCallHoursPatch, parseCallSettingsPatch } from '@/lib/customer-calls/types'
import { activeBusinessNumber, rewireBusinessNumber } from '@/lib/customers/numbers'
import { businessName, businessOwnerUserId, getBusinessProfile, upsertBusinessProfile } from '@/lib/customers/store'

/** How long the answering number listens for the phone company's code. */
const CODE_WINDOW_MS = 10 * 60_000

/** Settings › Calls (src/lib/customer-calls/page.ts). */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await readCallsPage(getServiceClient(), { workspaceId: auth.workspaceId, userId: auth.user.id, canEdit: isAdmin(auth.member.role) }))
  } catch (err) {
    console.error('[calls-settings] read failed:', err instanceof Error ? err.message : err)
    return serverError('Could not load the calls settings')
  }
}

/**
 * PATCH: any of the answering settings, plus
 *   hours: { days, start, end, slot_minutes, lead_hours, horizon_days }: the
 *     booking hours, which the business's booking page shares;
 *   base_address: where distances are measured from (placed on the map here);
 *   listen_for_code: true: the next call is the phone company's.
 * Answers the whole page again.
 */
export async function PATCH(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden('Only workspace admins can change the calls settings')
  const { workspaceId } = auth
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const db = getServiceClient()
  try {
    const current = await readCallSettings(db, workspaceId)
    const parsed = parseCallSettingsPatch(body, current)
    if (!parsed.ok) return badRequest(parsed.error)
    const next = parsed.next
    const hours = body?.hours === undefined ? null : parseCallHoursPatch(body.hours)
    if (hours && !hours.ok) return badRequest(hours.error)
    if (typeof body?.base_address === 'string' && body.base_address.trim()) {
      const address = body.base_address.trim().slice(0, 200)
      const place = await locateAddress(address)
      if (!place) return badRequest("We couldn't find that address. Add the town and the ZIP code.")
      next.base = { address, lat: place.lat, lng: place.lng }
    }
    if (body?.listen_for_code === true) next.code_until = new Date(Date.now() + CODE_WINDOW_MS).toISOString()
    const number = next.on || next.forwarding || next.code_until ? await activeBusinessNumber(db, workspaceId) : null
    if (next.on && !current.on && !number) return badRequest('Get an answering number first')

    const owner = await businessOwnerUserId(db, workspaceId)
    if (!owner) return badRequest('This workspace has no owner to book for')
    const profile = await getBusinessProfile(db, workspaceId)
    if (hours?.ok || (!profile && (next.on || next.steps.rules))) {
      const start = profile ? {} : { businessName: await businessName(db, workspaceId), ...DEFAULT_CALL_HOURS, bookingDays: [...DEFAULT_CALL_HOURS.bookingDays] }
      const saved = await upsertBusinessProfile(db, { workspaceId, ownerUserId: owner }, { ...start, ...(hours?.ok ? hours.patch : {}) })
      if (!saved.ok) return badRequest(saved.error)
    }
    // A number got before calls were ours still sends them elsewhere: it never says "on" while callers reach nothing.
    if (number && ((next.on && !current.on) || body?.listen_for_code === true) && !(await rewireBusinessNumber(number))) {
      return serverError("Your answering number couldn't be connected. Try again in a minute.")
    }
    // Their own client: the workspace's row rules have the last word.
    if (!(await writeCallSettings(auth.supabase, workspaceId, next))) return forbidden('Only workspace admins can change the calls settings')
    if (body?.per_day !== undefined || (next.on && !current.on)) await writeJobsPerDay(db, workspaceId, next.per_day)
    return NextResponse.json(await readCallsPage(db, { workspaceId, userId: auth.user.id, canEdit: true }))
  } catch (err) {
    console.error('[calls-settings] save failed:', err instanceof Error ? err.message : err)
    return serverError('Could not save the calls settings')
  }
}
