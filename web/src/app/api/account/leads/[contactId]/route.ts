import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { badRequest, forbidden, notFound, serverError } from '@/lib/api-errors'
import { createDeal, isUuid, updateDeal } from '@/lib/crm/deals'
import { requireLead } from '@/lib/leads/api'
import { leadChannel } from '@/lib/leads/channel'
import { dealsOfLeads } from '@/lib/leads/deal'
import { setLeadNumber } from '@/lib/leads/number'
import { readLead } from '@/lib/leads/read'

type Params = { params: Promise<{ contactId: string }> }

/** The lead on a contact's page: `{ lead: null }` for someone who never got in touch. */
export async function GET(_request: NextRequest, { params }: Params): Promise<Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { contactId } = await params
  if (!isUuid(contactId)) return notFound('Contact not found')
  try {
    return NextResponse.json({ lead: await readLead(auth.supabase, auth.workspaceId, contactId, auth.user.id) })
  } catch (err) {
    console.error('[leads] read failed:', err instanceof Error ? err.message : err)
    return serverError('Could not load the lead')
  }
}

/** Can text, the reply's words, or the deal's stage (which closes the lead at Won or Lost). */
export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { contactId } = await params
  const found = await requireLead(contactId)
  if (found instanceof Response) return found
  const { supabase, db, userId, workspaceId, lead } = found
  const body = (await request.json().catch(() => null)) as { can_text?: unknown; reply_text?: unknown; stage?: unknown; maybe_same_as?: unknown; phone?: unknown } | null
  if (!body) return badRequest('Invalid JSON body')

  if (body.phone !== undefined && lead.user_id !== userId) return forbidden('This lead is someone else’s to answer')

  const patch: Record<string, unknown> = {}
  if (body.can_text !== undefined) {
    if (body.can_text !== null && typeof body.can_text !== 'boolean') return badRequest('`can_text` must be true, false or null')
    Object.assign(patch, { can_text: body.can_text, can_text_note: null })
  }
  if (body.reply_text !== undefined) {
    if (typeof body.reply_text !== 'string' || !body.reply_text.trim() || body.reply_text.length > 4000) return badRequest('The reply must have 1 to 4000 characters')
    if (leadChannel(lead) === 'thread') return badRequest('This reply is an email draft')
    patch.reply_text = body.reply_text.trim()
  }
  // "No, keep them apart". A yes is the contacts' own merge.
  if (body.maybe_same_as !== undefined) {
    if (body.maybe_same_as !== null) return badRequest('`maybe_same_as` can only be cleared')
    patch.maybe_same_as = null
  }
  const stage = typeof body.stage === 'string' ? body.stage.trim() : null
  if (body.stage !== undefined && !stage) return badRequest('`stage` must name a stage')
  if (!Object.keys(patch).length && !stage && body.phone === undefined) return badRequest('Nothing to change')

  try {
    if (body.phone !== undefined) {
      const set = await setLeadNumber(db, lead, body.phone)
      if (!set.ok) return badRequest(set.error)
    }
    if (Object.keys(patch).length) {
      const { error } = await db.from('lead').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', lead.id)
      if (error) throw new Error(error.message)
    }
    if (stage) {
      // On the person's own client: the pipeline's rules decide, and the change is theirs in its history.
      const { deals, pipelines } = await dealsOfLeads(supabase, workspaceId, [lead])
      const deal = deals.get(contactId)
      const actor = { userId, source: 'person' as const }
      let written
      if (deal) written = await updateDeal(supabase, workspaceId, deal.id, { stage }, actor, { pipelines })
      else {
        const { data: contact } = await supabase.from('contact').select('full_name, company_id').eq('id', contactId).maybeSingle()
        const c = contact as { full_name: string; company_id: string | null } | null
        written = await createDeal(supabase, workspaceId, { name: c?.full_name ?? 'New deal', stage, contact_ids: [contactId], ...(c?.company_id ? { company_id: c.company_id } : {}) }, actor)
      }
      if (!written.ok) return badRequest(written.error)
    }
    return NextResponse.json({ lead: await readLead(supabase, workspaceId, contactId, userId) })
  } catch (err) {
    console.error('[leads] change failed:', err instanceof Error ? err.message : err)
    return serverError('Could not save the change')
  }
}
