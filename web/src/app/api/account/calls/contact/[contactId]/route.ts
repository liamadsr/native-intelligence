import { NextResponse } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { callsOfContact, isAdmin } from '@/lib/customer-calls/owner'
import { isUuid } from '@/lib/presence/presence'

/** GET → { calls }: a contact's calls to the business, the newest first. */
export async function GET(_request: Request, { params }: { params: Promise<{ contactId: string }> }): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  const { contactId } = await params
  if (!isUuid(contactId)) return notFound('Contact not found')
  try {
    return NextResponse.json({ calls: await callsOfContact(auth.supabase, { workspaceId: auth.workspaceId, contactId, canEdit: isAdmin(auth.member.role) }) })
  } catch (err) {
    return serverError(err instanceof Error ? err.message : undefined)
  }
}
