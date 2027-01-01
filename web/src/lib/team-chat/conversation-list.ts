/**
 * Team chat's conversations as a list draws them, from what the channels
 * route answers: the page's own (views/team-chat-view.tsx) and the list in
 * the wide layout's column while no page is open
 * (page-panel/team-chat-list.ts). Pure and client-safe.
 */
import type { TeamChatPanelConversation } from '@/components/chat-cards/team-chat-card-controls'
import type { TeamChatChannel, TeamChatThreadUnread } from './types'

interface Person {
  id: string
  display_name: string | null
  avatar_url?: string | null
}
interface Team {
  id: string
  name: string
  is_private?: boolean | null
}

export const personName = (m: Pick<Person, 'display_name'> | undefined): string => m?.display_name?.trim() || 'Teammate'

/** Each channel with its unread thread replies and mentions. A muted one counts its mentions only (the server's unread is 0 already). */
export function withThreadUnread(channels: readonly TeamChatChannel[], threads: readonly TeamChatThreadUnread[]): TeamChatChannel[] {
  return channels.map((c) => {
    const inThreads = threads.filter((t) => t.channel_id === c.id)
    return {
      ...c,
      thread_unread: c.notify === 'muted' ? 0 : inThreads.reduce((n, t) => n + t.unread, 0),
      thread_mentions: inThreads.reduce((n, t) => n + t.mentions, 0),
    }
  })
}

export function conversationTitle(c: TeamChatChannel, meId: string | null, members: ReadonlyMap<string, Person>): string {
  if (c.kind === 'channel') return c.name ?? 'channel'
  if (c.kind === 'meeting') return c.name ?? 'Meeting'
  if (c.kind === 'support') return c.support ? c.support.customer_name : (c.name ?? 'Support')
  if (c.dm_member_id && c.dm_member_id === meId) return `${personName(members.get(c.dm_member_id))} (you)`
  return personName(c.dm_member_id ? members.get(c.dm_member_id) : undefined)
}

export function panelConversations(
  channels: readonly TeamChatChannel[],
  { meId, members, teams, meetings }: { meId: string | null; members: ReadonlyMap<string, Person>; teams: ReadonlyMap<string, Team>; meetings: boolean },
): TeamChatPanelConversation[] {
  return channels
    .filter((c) => c.kind !== 'meeting' || meetings)
    .map((c) => {
      const person = c.kind === 'dm' && c.dm_member_id ? members.get(c.dm_member_id) : undefined
      const team = c.team_id ? teams.get(c.team_id) : undefined
      return {
        channel: c,
        title: conversationTitle(c, meId, members),
        teamName: team?.name ?? null,
        privateTeam: !!team?.is_private,
        person: c.kind === 'dm' ? { name: personName(person), url: person?.avatar_url ?? null } : null,
      }
    })
}
