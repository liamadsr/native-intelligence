import { NextResponse, type NextRequest } from 'next/server'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { requireLead } from '@/lib/leads/api'
import { readLead } from '@/lib/leads/read'
import { sendLeadReply } from '@/lib/leads/send'

export const maxDuration = 60

/** The person's yes: send this reply, these words, now. The only way a lead is written to. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const { contactId } = await params
  const body = (await request.json().catch(() => null)) as { draft_id?: unknown; text?: unknown; again?: unknown } | null
  // `draft_id` is null for a reply that isn't on a mail thread: a new email, or a text.
  if (!body || (typeof body.draft_id !== 'string' && body.draft_id !== null) || typeof body.text !== 'string') return badRequest('`draft_id` and `text` are required')
  const found = await requireLead(contactId)
  if (found instanceof Response) return found
  try {
    const sent = await sendLeadReply(found.db, found.lead, found.userId, { draftId: body.draft_id, text: body.text, again: body.again === true })
    if (!sent.ok) return apiError(sent.error, { status: sent.status })
  } catch (err) {
    console.error('[leads] send failed:', err instanceof Error ? err.message : err)
    return serverError("That didn't send. Your reply is saved")
  }
  const lead = await readLead(found.supabase, found.workspaceId, contactId, found.userId).catch(() => undefined)
  return NextResponse.json({ sent: true, ...(lead !== undefined ? { lead } : {}) })
}
