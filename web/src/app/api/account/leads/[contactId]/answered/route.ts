import { NextResponse, type NextRequest } from 'next/server'
import { conflict, serverError } from '@/lib/api-errors'
import { requireLead } from '@/lib/leads/api'
import { readLead } from '@/lib/leads/read'
import { markLeadAnswered, readLeadSettings } from '@/lib/leads/store'

/** "I answered": the person called or texted from their own phone. The clock stops and the follow-up date is set. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const { contactId } = await params
  const found = await requireLead(contactId)
  if (found instanceof Response) return found
  try {
    const settings = await readLeadSettings(found.db, found.workspaceId)
    const done = await markLeadAnswered(found.db, found.lead, new Date(Math.max(Date.now(), Date.parse(found.lead.last_contact_at))).toISOString(), settings.followup_days)
    if (!done && found.lead.turn === 'yours') return conflict('They just got in touch again')
    return NextResponse.json({ lead: await readLead(found.supabase, found.workspaceId, contactId, found.userId) })
  } catch (err) {
    console.error('[leads] answered failed:', err instanceof Error ? err.message : err)
    return serverError('Could not save the change')
  }
}
