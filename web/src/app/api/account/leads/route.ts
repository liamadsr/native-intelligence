import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace, requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, forbidden, serverError } from '@/lib/api-errors'
import { normalizeEmail, normalizePhone } from '@/lib/crm/import/record'
import { contactByEmail, contactByPhone } from '@/lib/leads/people'
import { dealsOfLeads, leadGroupOf } from '@/lib/leads/deal'
import { listLeads } from '@/lib/leads/read'
import { noWaysIn } from '@/lib/leads/types'
import { readLeadWays } from '@/lib/leads/ways'
import { canEditContact, leadOfContact, readLeadSettings, recordLeadContact } from '@/lib/leads/store'

/** The Leads page: everyone who got in touch, by whose turn it is. */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  try {
    const [leads, settings] = await Promise.all([listLeads(auth.supabase, auth.workspaceId), readLeadSettings(auth.supabase, auth.workspaceId)])
    // An empty page says how to be reached, when nothing is set up yet.
    const notSetUp = leads.length === 0 && noWaysIn(await readLeadWays(auth.supabase, getServiceClient(), auth.workspaceId, auth.user.id))
    return NextResponse.json({ leads, nudge_minutes: settings.nudge_minutes, ...(notSetUp ? { not_set_up: true } : {}) })
  } catch (err) {
    console.error('[leads] list failed:', err instanceof Error ? err.message : err)
    return serverError('Could not load leads')
  }
}

const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Add a lead by hand: someone who walked in, or called a number no service answers. */
export async function POST(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId, member } = auth
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const name = line(body?.name, 120)
  if (!name) return badRequest('A name is required')
  const email = body?.email ? normalizeEmail(body.email) : null
  const phone = body?.phone ? normalizePhone(body.phone) : null
  if (body?.email && !email) return badRequest('That email address is not complete')
  if (body?.phone && !phone) return badRequest('That phone number is not complete')

  try {
    const db = getServiceClient()
    // Someone already in the CRM keeps their one contact: only one the person can see and change.
    const have = (email ? await contactByEmail(db, workspaceId, email, user.id) : null) ?? (phone ? await contactByPhone(db, workspaceId, phone, user.id) : null)
    let contactId = have?.id ?? null
    if (contactId) {
      if (!(await canEditContact(supabase, workspaceId, contactId))) return forbidden('Someone with this address or number is already in your contacts, and you can’t change them')
    } else {
      const [first, ...rest] = name.split(' ')
      const { data, error } = await supabase
        .from('contact')
        .insert({
          workspace_id: workspaceId,
          created_by_member_id: member.id,
          full_name: name,
          first_name: first,
          last_name: rest.join(' ') || null,
          email,
          phone,
          relationship_type: 'lead',
          source: 'manual',
          visibility: 'workspace',
        })
        .select('id')
        .single()
      if (error) return serverError('Could not add the lead')
      contactId = (data as { id: string }).id
    }
    // Someone whose last deal is Won or Lost is back: a new lead, not a line under Closed.
    const before = await leadOfContact(db, contactId)
    const last = before ? ((await dealsOfLeads(db, workspaceId, [before], { viewer: user.id })).deals.get(contactId) ?? null) : null
    await recordLeadContact(db, {
      workspaceId,
      contactId,
      userId: user.id,
      source: 'manual',
      request: line(body?.request, 200) || null,
      at: new Date().toISOString(),
      offMail: true,
      reopen: !!before && leadGroupOf(before.turn, last, before.booked_for) === 'closed',
    })
    // The person added them: there is nothing to tell them.
    const told = new Date().toISOString()
    await db.from('lead').update({ texted_at: told }).eq('contact_id', contactId)
    await db.from('lead').update({ notified_at: told }).eq('contact_id', contactId).is('notified_at', null)
    return NextResponse.json({ contact_id: contactId }, { status: 201 })
  } catch (err) {
    console.error('[leads] add failed:', err instanceof Error ? err.message : err)
    return serverError('Could not add the lead')
  }
}
