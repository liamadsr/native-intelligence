import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { forbidden, notFound } from '@/lib/api-errors'
import { isUuid } from '@/lib/crm/deals'
import { canEditContact, leadOfContact } from './store'
import type { LeadRow } from './types'

export interface LeadRequest {
  /** The person's own client. */
  supabase: SupabaseClient
  /** The service client, for the lead's row, which only the server writes. */
  db: SupabaseClient
  userId: string
  workspaceId: string
  lead: LeadRow
}

/** The lead a route changes: in this workspace, on a contact the person may change. Else the refusal. */
export async function requireLead(contactId: string): Promise<LeadRequest | Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  if (!isUuid(contactId)) return notFound('Lead not found')
  const { data } = await auth.supabase.from('lead').select('id').eq('workspace_id', auth.workspaceId).eq('contact_id', contactId).maybeSingle()
  if (!data) return notFound('Lead not found')
  if (!(await canEditContact(auth.supabase, auth.workspaceId, contactId))) return forbidden('You can’t change this contact')
  const db = getServiceClient()
  const lead = await leadOfContact(db, contactId)
  if (!lead) return notFound('Lead not found')
  return { supabase: auth.supabase, db, userId: auth.user.id, workspaceId: auth.workspaceId, lead }
}
