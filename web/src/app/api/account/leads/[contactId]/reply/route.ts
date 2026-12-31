import { NextResponse, type NextRequest } from 'next/server'
import { checkUsageLimits } from '@/lib/ai/auth'
import { apiError, forbidden, serverError } from '@/lib/api-errors'
import { requireLead } from '@/lib/leads/api'
import { readLead } from '@/lib/leads/read'
import { stopLeadReply, writeLeadReply } from '@/lib/leads/reply'

export const maxDuration = 120

/** Write a reply: a draft for the person to read. Nothing is sent. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const { contactId } = await params
  const found = await requireLead(contactId)
  if (found instanceof Response) return found
  if (found.lead.user_id !== found.userId) return forbidden('This lead came to someone else’s mailbox')
  try {
    await checkUsageLimits(found.userId, undefined, { chatgptPlan: true, workspaceId: found.workspaceId, ownAgent: 'drafts' })
  } catch (err) {
    if (err instanceof Response) return err
    throw err
  }
  try {
    const wrote = await writeLeadReply(found.db, found.lead, { asked: true })
    if (wrote === 'none') return apiError('No reply could be written. Write one yourself, or try again', { status: 422 })
    return NextResponse.json({ lead: await readLead(found.supabase, found.workspaceId, contactId, found.userId) })
  } catch (err) {
    console.error('[leads] write reply failed:', err instanceof Error ? err.message : err)
    return serverError('The reply was not written. Try again')
  }
}

/** Stop: the reply being written is thrown away. Nothing is sent, and it is still the person's turn. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const { contactId } = await params
  const found = await requireLead(contactId)
  if (found instanceof Response) return found
  if (found.lead.user_id !== found.userId) return forbidden('This lead came to someone else’s mailbox')
  try {
    await stopLeadReply(found.db, found.lead)
    return NextResponse.json({ lead: await readLead(found.supabase, found.workspaceId, contactId, found.userId) })
  } catch (err) {
    console.error('[leads] stop failed:', err instanceof Error ? err.message : err)
    return serverError('It was not stopped. Try again')
  }
}
