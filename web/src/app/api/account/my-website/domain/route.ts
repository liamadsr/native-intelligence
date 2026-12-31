/**
 * POST /api/account/my-website/domain: finding, buying and looking after an
 * address (src/lib/sites/buy). This is the only way in to `press`, the one
 * thing that buys: a button, pressed by the owner or an admin in their own
 * signed-in browser. A device's or a connected app's token is refused,
 * whatever it may do elsewhere, and so is anything that isn't a browser on one
 * of our own pages. (Our pages send the person's own session as a bearer too,
 * lib/workspace-fetch.ts, so a bearer alone says nothing.)
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, conflict, forbidden, notFound, serverError } from '@/lib/api-errors'
import { isDeviceToken } from '@/lib/device-tokens'
import { crossSiteRefusal } from '@/lib/security/same-origin'
import { actOnHeld, moveCode } from '@/lib/sites/buy/held'
import { DomainBody, whatIsMissing } from '@/lib/sites/buy/input'
import { press } from '@/lib/sites/buy/order'
import { getOrder, heldOf, updateOrder } from '@/lib/sites/buy/store'
import { findNames, quoteFor, readBuyView } from '@/lib/sites/buy/view'
import { getSite } from '@/lib/sites/store'

export const maxDuration = 120

export async function POST(request: NextRequest): Promise<Response> {
  const token = /^Bearer\s+(\S+)/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const browser = request.headers.has('origin') || request.headers.has('sec-fetch-site')
  if (!browser || (token && isDeviceToken(token))) return forbidden('Open the Website page in your browser for this.')
  const elsewhere = crossSiteRefusal(request)
  if (elsewhere) return elsewhere
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (auth.member.role !== 'owner' && auth.member.role !== 'admin') return forbidden('Only the owner or an admin can do this.')
  const parsed = DomainBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest(whatIsMissing(parsed.error))
  const body = parsed.data
  const { user, workspaceId } = auth
  const db = getServiceClient()
  try {
    const site = await getSite(db, workspaceId)
    if (!site) return notFound('There’s no website yet.')
    if (body.do === 'find' || body.do === 'quote') {
      const name = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : typeof user.user_metadata?.name === 'string' ? user.user_metadata.name : null
      const out = body.do === 'find' ? await findNames(db, workspaceId, body.text) : await quoteFor(db, site, { id: user.id, email: user.email ?? null, name }, body.name)
      return out.ok ? NextResponse.json(out.value) : conflict(out.error)
    }
    if (body.do === 'buy') {
      const out = await press(db, site, user.id, { key: body.key, name: body.name, first: body.first, renewCents: body.renewCents, owner: body.owner, renew: body.renew, agreed: body.agreed })
      if (!out.ok) return apiError(out.error, { status: 409, code: out.why, details: out.found })
    } else if (body.do === 'seen') {
      const order = await getOrder(db, body.id)
      if (order?.workspaceId === workspaceId && order.state === 'failed') await updateOrder(db, order, { seen_at: new Date().toISOString() })
    } else {
      const held = await heldOf(db, workspaceId)
      if (!held) return notFound('That address isn’t here any more. Load the page again.')
      if (body.do === 'code') {
        const code = await moveCode(held)
        return code ? NextResponse.json({ code }, { headers: { 'cache-control': 'no-store' } }) : conflict('Press “Move it” first.')
      }
      const out = await actOnHeld(db, held, user.id, body)
      if (!out.ok) return conflict(out.error)
    }
    return NextResponse.json(await readBuyView(db, (await getSite(db, workspaceId)) ?? site, true))
  } catch (err) {
    console.error(`[domains] ${body.do} failed:`, err instanceof Error ? err.message : err)
    return serverError(body.do === 'buy' ? 'name.com didn’t answer just now. Load the page again before you press Buy once more.' : 'That didn’t work. Try again in a minute.')
  }
}
