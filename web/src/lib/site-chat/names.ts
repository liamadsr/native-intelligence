/** Who is who, for the words on both sides. Server only. */
import { businessName, getBusinessProfile } from '@/lib/customers/store'
import { agentNameFor } from '@/lib/team-chat/agent-turn'
import type { Db } from './store'
import { firstName, type SiteChat } from './types'

/** Members' names by user id. Only this workspace's. */
export async function peopleNames(db: Db, workspaceId: string, userIds?: readonly string[]): Promise<Map<string, string>> {
  let q = db.from('member').select('user_id, display_name').eq('workspace_id', workspaceId)
  if (userIds) q = q.in('user_id', [...userIds])
  const { data, error } = await q.limit(500)
  if (error) throw new Error(`member read failed: ${error.message}`)
  return new Map(((data ?? []) as Array<{ user_id: string | null; display_name: string | null }>).flatMap((m) => (m.user_id ? [[m.user_id, m.display_name?.trim() || 'Someone'] as const] : [])))
}

export interface Cast {
  /** The business, as visitors read it. */
  business: string
  /** The first name of who runs it. */
  owner: string
  ownerFull: string
  agent: string
  facts: string | null
}
export async function castOf(db: Db, s: Pick<SiteChat, 'workspaceId' | 'createdBy' | 'look'>): Promise<Cast> {
  const [profile, names, agent] = await Promise.all([getBusinessProfile(db, s.workspaceId), peopleNames(db, s.workspaceId, [s.createdBy]), agentNameFor(db, s.createdBy)])
  const full = names.get(s.createdBy)
  return {
    business: s.look.name || profile?.businessName || (await businessName(db, s.workspaceId)),
    owner: firstName(full && full !== 'Someone' ? full : null) || 'the team',
    ownerFull: full ?? '',
    agent,
    facts: profile?.customerFacts?.trim() || null,
  }
}
