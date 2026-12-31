/** Who may use the website connection's routes. Server only. */
import { requireWorkspaceMember } from '@/lib/api-auth'
import { forbidden, notFound } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { isAdmin } from '@/lib/customer-calls/owner'
import { siteBookingById } from './pickup'
import { liveConnection } from './setup'

const ONLY = 'Only the workspace owner or an admin can change this'

/** The live connection, for someone who may change it. */
export async function requireConnection() {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden(ONLY)
  const db = getServiceClient()
  const connection = await liveConnection(db, auth.workspaceId)
  if (!connection) return notFound('No website is connected')
  return { db, viewer: auth.supabase, connection, workspaceId: auth.workspaceId, userId: auth.user.id }
}

/** One website booking, for someone who may change it: the person's own client says whether they see its customer. */
export async function requireSiteBooking(id: string) {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound('Booking not found')
  const db = getServiceClient()
  const row = await siteBookingById(db, auth.workspaceId, id)
  if (!row) return notFound('Booking not found')
  if (row.contact_id) {
    const { data } = await auth.supabase.from('contact').select('id').eq('id', row.contact_id).eq('workspace_id', auth.workspaceId).maybeSingle()
    if (!data) return notFound('Booking not found')
  }
  if (!isAdmin(auth.member.role)) return forbidden(ONLY)
  return { db, row, workspaceId: auth.workspaceId, userId: auth.user.id }
}
