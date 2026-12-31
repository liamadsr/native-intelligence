import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, serverError } from '@/lib/api-errors'
import { leadsArrived, takeArrival } from '@/lib/leads/door'

const TEST_MARK = 'lead_test'

/**
 * A pretend lead from the person themselves, to watch one arrive: it goes the
 * whole way a website's does (the page, the notice, the reply, the text), and
 * a reply to it goes to their own address. One per person, made again on each
 * press. A test booking leaves the pipeline alone.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, display_name' })
  if (auth instanceof Response) return auth
  const body = (await request.json().catch(() => null)) as { kind?: unknown } | null
  if (body?.kind !== 'lead' && body?.kind !== 'booking') return badRequest('`kind` must be lead or booking')
  const { user, workspaceId, member } = auth
  const db = getServiceClient()
  try {
    const { data: have, error } = await db.from('contact').select('id').eq('workspace_id', workspaceId).eq('created_by_member_id', member.id).eq('metadata->>from', TEST_MARK).is('merged_into_contact_id', null).limit(1)
    if (error) throw new Error(error.message)
    let contactId = (have as Array<{ id: string }> | null)?.[0]?.id ?? null
    if (contactId) {
      const { error: cleared } = await db.from('lead').delete().eq('contact_id', contactId)
      if (cleared) throw new Error(cleared.message)
    } else {
      const { data, error: failed } = await db
        .from('contact')
        .insert({ workspace_id: workspaceId, created_by_member_id: member.id, visibility: 'private', full_name: 'Test Lead', first_name: 'Test', last_name: 'Lead', relationship_type: 'lead', source: 'manual', metadata: { from: TEST_MARK } })
        .select('id')
        .single()
      if (failed) throw new Error(failed.message)
      contactId = (data as { id: string }).id
    }
    const booking = body.kind === 'booking'
    const now = new Date()
    const visit = new Date(now.getTime() + 3 * 86_400_000)
    visit.setUTCMinutes(0, 0, 0)
    const taken = await takeArrival(db, {
      workspaceId,
      userId: user.id,
      source: booking ? 'booking' : 'form',
      at: now.toISOString(),
      person: { contactId, name: null, email: null, phone: null },
      request: booking ? null : 'This is a test from Settings. Are you free next week, and what would it cost?',
      reach: { email: user.email ?? null, subject: 'Test lead' },
      booked: booking ? { for: visit.toISOString(), what: 'A test booking from Settings', noDeal: true } : null,
    })
    if (!taken) throw new Error('nothing was made')
    await leadsArrived([taken.lead.id])
    return NextResponse.json({ contact_id: contactId }, { status: 201 })
  } catch (err) {
    console.error('[leads] test failed:', err instanceof Error ? err.message : err)
    return serverError('Could not make the test lead')
  }
}
