/**
 * The Website page (src/lib/sites): the website we make and host for the
 * business. Everyone in the workspace reads it; its owner or an admin changes
 * it. What a press here does is the person's own yes, for the exact version
 * they were looking at (`hash`).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, conflict, forbidden, notFound, serverError } from '@/lib/api-errors'
import { businessOwnerUserId } from '@/lib/customers/store'
import { dropChange } from '@/lib/sites/approval'
import { actOnBooking, BookingActionBody } from '@/lib/sites/booking/view'
import { nextLook } from '@/lib/sites/looks'
import { changeLook, restoreAsDraft, startWork, stopWork } from '@/lib/sites/make'
import { actOnOld, OldActionBody } from '@/lib/sites/old/act'
import { actOnOwn, DomainActionBody } from '@/lib/sites/own/act'
import { changeAddress, goBack, putDraftOnline, takeOffline } from '@/lib/sites/publish'
import { getSite, getVersion } from '@/lib/sites/store'
import { readSiteView, readVersions } from '@/lib/sites/view'

export const maxDuration = 60

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('make'), again: z.boolean().optional() }),
  z.object({ action: z.enum(['stop', 'drop', 'offline', 'mistake', 'look']) }),
  z.object({ action: z.literal('online'), hash: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ action: z.literal('back'), versionId: z.string().uuid(), only: z.literal('front').optional() }),
  z.object({ action: z.literal('address'), address: z.string().min(1).max(60) }),
  z.object({ action: z.literal('old'), old: OldActionBody }),
  z.object({ action: z.literal('domain'), domain: DomainActionBody }),
  z.object({ action: z.literal('booking'), booking: BookingActionBody }),
])

export async function GET(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  try {
    const db = getServiceClient()
    if (request.nextUrl.searchParams.get('versions')) {
      const site = await getSite(db, auth.workspaceId)
      return NextResponse.json({ versions: site ? await readVersions(db, site) : [] })
    }
    return NextResponse.json(await readSiteView(db, { workspaceId: auth.workspaceId, userId: auth.user.id, role: auth.member.role ?? null }))
  } catch (err) {
    console.error('[sites] page read failed:', err instanceof Error ? err.message : err)
    return serverError('Your website didn’t load.')
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (auth.member.role !== 'owner' && auth.member.role !== 'admin') return forbidden('Only the owner or an admin can change the website.')
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('That didn’t work. Load the page again.')
  const body = parsed.data
  const db = getServiceClient()
  const who = { workspaceId: auth.workspaceId, userId: auth.user.id }
  try {
    if (body.action === 'make') {
      const out = await startWork(db, { ...who, ownerUserId: (await businessOwnerUserId(db, auth.workspaceId)) ?? auth.user.id, again: true })
      if (!out.ok) return conflict(out.error)
    } else if (body.action === 'old') {
      const out = await actOnOld(db, { ...who, ownerUserId: (await businessOwnerUserId(db, auth.workspaceId)) ?? auth.user.id, how: 'app' }, body.old)
      if (!out.ok) return conflict(out.error)
    } else {
      const site = await getSite(db, auth.workspaceId)
      if (!site) return notFound('There’s no website yet.')
      switch (body.action) {
        case 'stop':
          await stopWork(db, site)
          break
        case 'drop':
          await dropChange(db, site)
          break
        case 'offline':
          if (!(await takeOffline(db, site, auth.user.id)).closed) return conflict('It closes in a few minutes: the website’s host didn’t answer just now. You don’t need to do anything.')
          break
        case 'look':
          if (!(site.draft && (await changeLook(db, site, nextLook(site.draft.look))))) return conflict('Your website changed just now. Try again.')
          break
        case 'mistake': {
          if (!site.stop) return conflict('Nothing is stopping it.')
          const { error } = await db.from('customer_site_report').insert({ site_id: site.id, from_who: 'owner', reason: site.stop.reason, words: site.stop.text.slice(0, 1000) })
          if (error) throw new Error(error.message)
          break
        }
        case 'address': {
          const out = await changeAddress(db, site, body.address)
          if (!out.ok) return conflict(out.error)
          break
        }
        case 'domain': {
          const out = await actOnOwn(db, site, auth.user.id, body.domain)
          if (!out.ok) return conflict(out.error)
          break
        }
        case 'booking': {
          const out = await actOnBooking(db, site, auth.user.id, body.booking)
          if (!out.ok) return conflict(out.error)
          break
        }
        case 'online': {
          const out = await putDraftOnline(db, site, { contentHash: body.hash, userId: auth.user.id, saidYes: 'app' })
          // A failed upload is a state of the page (it is tried again), not an error to show over it.
          if (!out.ok && out.code !== 'HOST_FAILED') return apiError(out.error, { status: 409, code: out.code })
          break
        }
        case 'back': {
          if (body.only) {
            const version = await getVersion(db, site.id, body.versionId)
            const out = version ? await restoreAsDraft(db, auth.workspaceId, { number: version.number, frontOnly: true }, { raise: async () => null }) : null
            if (!out?.ok) return conflict(out?.error ?? 'That version is gone.')
            break
          }
          const out = await goBack(db, site, { versionId: body.versionId, userId: auth.user.id, saidYes: 'app' })
          if (!out.ok && out.code !== 'HOST_FAILED') return apiError(out.error, { status: 409, code: out.code })
          break
        }
      }
    }
    return NextResponse.json(await readSiteView(db, { ...who, role: auth.member.role ?? null }))
  } catch (err) {
    console.error(`[sites] ${body.action} failed:`, err instanceof Error ? err.message : err)
    return serverError('That didn’t work. Nothing changed online. Try again.')
  }
}
