import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { isAdmin } from '@/lib/customer-calls/owner'
import { websiteBookingsOf } from '@/lib/website-booking/pickup'

/** ?contact_id=: a customer's bookings from the business's website. */
export async function GET(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  const contactId = request.nextUrl.searchParams.get('contact_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(contactId)) return badRequest('`contact_id` is required')
  // Their own client says whether they may see this customer.
  const { data } = await auth.supabase.from('contact').select('id').eq('id', contactId).eq('workspace_id', auth.workspaceId).maybeSingle()
  if (!data) return notFound('Contact not found')
  try {
    return NextResponse.json({ bookings: await websiteBookingsOf(getServiceClient(), { workspaceId: auth.workspaceId, contactId, canEdit: isAdmin(auth.member.role) }) })
  } catch (err) {
    console.error(`[website-booking] bookings failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Could not load their bookings')
  }
}
