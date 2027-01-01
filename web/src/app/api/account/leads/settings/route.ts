import { getServiceClient } from '@/lib/admin'
import { NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, forbidden, serverError } from '@/lib/api-errors'
import { readLeadWays } from '@/lib/leads/ways'
import { leadSettingsFrom, parseLeadSettingsPatch } from '@/lib/leads/types'

const isAdmin = (role: unknown) => role === 'owner' || role === 'admin'

/** Settings › Leads: who counts as a lead, and when the person is told (workspace.settings.leads). */
export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  const { data, error } = await auth.supabase.from('workspace').select('settings').eq('id', auth.workspaceId).maybeSingle()
  if (error) return serverError(error.message)
  const ways = await readLeadWays(auth.supabase, getServiceClient(), auth.workspaceId, auth.user.id).catch(() => null)
  return NextResponse.json({ settings: leadSettingsFrom(data?.settings), can_edit: isAdmin(auth.member.role), ways })
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden('Only workspace admins can change the Leads settings')
  const body = await request.json().catch(() => null)
  const { data: current, error: readError } = await auth.supabase.from('workspace').select('settings').eq('id', auth.workspaceId).maybeSingle()
  if (readError) return serverError(readError.message)
  const settings = (current?.settings ?? {}) as Record<string, unknown>
  const parsed = parseLeadSettingsPatch(body, leadSettingsFrom(settings))
  if (!parsed.ok) return badRequest(parsed.error)
  // Only this key changes: the workspace's other settings stay as they are.
  const { data: saved, error } = await auth.supabase.from('workspace').update({ settings: { ...settings, leads: parsed.next } }).eq('id', auth.workspaceId).select('id')
  if (error) return serverError(error.message)
  if (!saved?.length) return forbidden('Only workspace admins can change the Leads settings')
  return NextResponse.json({ settings: parsed.next, can_edit: true })
}
