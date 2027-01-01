/**
 * The main agent among a workspace's teammates (docs/plans/always-on-agent.md
 * §2c, decision 11): one agent with one name everywhere. The area faces
 * (Captures, Mail, Prospecting, Evals, CRM; migration 318) are attribution
 * only: work still records its area and its area face (the `ai_team_member`
 * rows stay), and it shows with the agent.
 *
 *   - The agent's name is the person's saved assistant name (Settings →
 *     Preferences, device-only: lib/voice/assistant-name.ts), else
 *     "Assistant". The server can't see a device-only name, so the client
 *     names it (agentName).
 *   - An area face is never drawn or listed (isAreaFaceTeammate): the For you
 *     column and the voices leave it out (drawnBots), and anything that names
 *     one (a deep link, an old notice) opens the agent instead
 *     (agentTeammateIdFor). Who a row shows with is the owner rule's
 *     (lib/work/bot-owner.ts).
 *
 * How an agent looks is not here: every one is the orb (components/agent-orb).
 *
 * Pure (no React, no server imports), so the client, the server and the tests
 * share it.
 */
import { ASSISTANT_SYSTEM_KEY } from '@/lib/work/bot-owner'
import { isAreaFaceKey, type AreaFaceKey } from '@/lib/work/work-area'

/** The agent's name when the person hasn't saved one of their own. */
export const AGENT_DEFAULT_NAME = 'Assistant'

/** What the rules here read of a teammate. */
export interface TeammateFacts {
  id?: string
  workspace_id?: string
  is_system?: boolean | null
  system_key?: string | null
  name?: string | null
}

/** The workspace's Assistant system teammate: the agent's own row (the anchor for attribution, counts and notices). */
export function isAgentTeammate(t: Pick<TeammateFacts, 'is_system' | 'system_key'> | null | undefined): boolean {
  return t?.is_system === true && t.system_key === ASSISTANT_SYSTEM_KEY
}

/** An area face (migration 318): attribution only, never drawn, its work the agent's. */
export function isAreaFaceTeammate(t: Pick<TeammateFacts, 'is_system' | 'system_key'> | null | undefined): boolean {
  return t?.is_system === true && isAreaFaceKey(t.system_key)
}

/** The area an area face stands for, or null for any other teammate. */
export function areaFaceKeyOf(t: Pick<TeammateFacts, 'is_system' | 'system_key'> | null | undefined): AreaFaceKey | null {
  return t && isAreaFaceTeammate(t) ? (t.system_key as AreaFaceKey) : null
}

/** The agent's name: the person's saved assistant name, else "Assistant". */
export function agentName(saved: string | null | undefined): string {
  const name = typeof saved === 'string' ? saved.trim() : ''
  return name || AGENT_DEFAULT_NAME
}

/**
 * A roster with every workspace's Assistant under the agent's name; anyone
 * else as they are. The area faces are kept, so an id that names one still
 * resolves (agentTeammateIdFor) and the owner rule can read them. The same
 * array, and the same entries, when nothing changes.
 */
export function withAgentName<T extends TeammateFacts>(roster: readonly T[], name: string): T[] {
  if (!roster.some((t) => isAgentTeammate(t) && t.name !== name)) return roster as T[]
  return roster.map((t) => (isAgentTeammate(t) && t.name !== name ? { ...t, name } : t))
}

/**
 * The teammates there are to show: every one but the area faces whose
 * workspace's Assistant is in the roster (their work shows with it:
 * bot-owner.ts). An area face whose Assistant isn't held keeps its work (the
 * owner rule moves nothing without one), so it stays rather than its work
 * showing nowhere.
 */
export function withoutAreaFaces<T extends TeammateFacts>(roster: readonly T[]): T[] {
  const agents = new Set<string>()
  for (const t of roster) if (isAgentTeammate(t) && t.workspace_id) agents.add(t.workspace_id)
  return roster.filter((t) => !(isAreaFaceTeammate(t) && !!t.workspace_id && agents.has(t.workspace_id)))
}

/**
 * The agents this person sees (the For you column, the voices): the reachable
 * ones, and the ones the reach read couldn't say of (`null`: it failed). One
 * they may not talk to (`false`, a private team's an owner or admin sees) or a
 * roster read without a user (absent) isn't among them. Showing an unknown one
 * is the soft side of a failed read: its chat is refused at the mint, rather
 * than every custom and work agent vanishing until the next read (review of
 * #650). No area face, while its workspace's Assistant is there.
 */
export function drawnBots<T extends TeammateFacts & { reachable?: boolean | null }>(roster: readonly T[]): T[] {
  return withoutAreaFaces(roster).filter((t) => t.reachable === true || t.reachable === null)
}

/** Who stands for a teammate's notices and counts: the teammate itself, or for an area face its workspace's Assistant. */
export type TeammateOwnerOf = (teammateId: string) => string

/** Every teammate stands for itself (no roster, or a test). */
export const SELF_OWNER: TeammateOwnerOf = (teammateId) => teammateId

/**
 * Who stands for each teammate, off a roster: an area face's notices and
 * counts are its workspace's Assistant's, when the roster holds it; anyone
 * else stands for itself. One pass over the roster, then a map read per id
 * (agentTeammateIdFor, for many ids at once).
 */
export function teammateOwnerOf(
  roster: ReadonlyArray<Pick<TeammateFacts, 'id' | 'workspace_id' | 'is_system' | 'system_key'>>,
): TeammateOwnerOf {
  const agents = new Map<string, string>()
  const areaFaces = new Map<string, string>()
  for (const t of roster) {
    if (!t.id || !t.workspace_id) continue
    if (isAgentTeammate(t) && !agents.has(t.workspace_id)) agents.set(t.workspace_id, t.id)
    else if (isAreaFaceTeammate(t)) areaFaces.set(t.id, t.workspace_id)
  }
  if (areaFaces.size === 0) return SELF_OWNER
  return (teammateId) => {
    const ws = areaFaces.get(teammateId)
    return (ws && agents.get(ws)) || teammateId
  }
}

/**
 * The teammate a page or a notice for `teammateId` opens: the workspace's
 * Assistant when `teammateId` is an area face it holds (its work is the
 * agent's now, and so is its page), else `teammateId` itself. An area face
 * whose workspace has no Assistant in the roster stays itself.
 */
export function agentTeammateIdFor(
  roster: ReadonlyArray<Pick<TeammateFacts, 'id' | 'workspace_id' | 'is_system' | 'system_key'>>,
  teammateId: string,
): string {
  const mate = roster.find((t) => t.id === teammateId)
  if (!mate || !isAreaFaceTeammate(mate)) return teammateId
  return roster.find((t) => t.workspace_id === mate.workspace_id && isAgentTeammate(t))?.id ?? teammateId
}
