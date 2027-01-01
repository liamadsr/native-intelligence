'use client'

/**
 * Who a notice speaks as, when that isn't the teammate it names
 * (docs/plans/always-on-agent.md §2c): a notice an area face wrote (Captures,
 * Mail, …: attribution only now) speaks as the agent, its workspace's
 * Assistant, under its name (the person's assistant name, which the roster
 * carries on the client: AgentWorkProvider). The server writes the area face's
 * name on the row, and can't see a device-only name, so the client re-titles
 * it here.
 *
 * The notifications sit outside the shell's shared source
 * (NotificationProvider wraps AgentWorkProvider), so the shell's agent host
 * (agent-infra-host.tsx) publishes the speakers here off the roster, and the
 * notices read them.
 *
 * Module state: one roster per page. Until it's published every notice speaks
 * as the teammate it names.
 */
import type { RosterTeammate } from '@/lib/work/agent-roster'
import { agentTeammateIdFor, isAreaFaceTeammate } from './agent-teammate'

export interface NoticeSpeaker {
  teammateId: string
  name: string
}

/** By the area face's id: the agent's id and name. */
let speakers: ReadonlyMap<string, NoticeSpeaker> = new Map()

type NoticeRosterEntry = Pick<RosterTeammate, 'id'> & Partial<Pick<RosterTeammate, 'workspace_id' | 'is_system' | 'system_key' | 'name'>>

/** Who the area faces' notices speak as, off the roster. */
export function publishNoticeSpeakers(roster: ReadonlyArray<NoticeRosterEntry>): void {
  const next = new Map<string, NoticeSpeaker>()
  const byId = new Map(roster.map((t) => [t.id, t]))
  for (const teammate of roster) {
    if (!isAreaFaceTeammate(teammate)) continue
    const agentId = agentTeammateIdFor(roster, teammate.id)
    const agent = agentId !== teammate.id ? byId.get(agentId) : undefined
    if (agent) next.set(teammate.id, { teammateId: agent.id, name: agent.name?.trim() || 'Assistant' })
  }
  speakers = next
}

/**
 * Who a notice naming `teammateId` speaks as, when that isn't the teammate
 * itself: an area face's notice speaks as its workspace's Assistant, by its id
 * (whose stack its banner joins) and name (the banner's and the toast's
 * title). Null for any other teammate, or nothing published yet.
 */
export function noticeSpeakerOf(teammateId: string | null | undefined): NoticeSpeaker | null {
  return teammateId ? (speakers.get(teammateId) ?? null) : null
}

/** Tests only: nobody published. */
export function __resetNoticeSpeakersForTests(): void {
  speakers = new Map()
}
