'use client'

/**
 * Team chat's conversations for its list in the wide layout's column, which
 * is there whichever page is on screen. While a Team chat card is mounted it
 * says them, live (chat-cards/team-chat-card-controls.ts). Without one they
 * are read here and kept where the card's last ones are, so the list and the
 * next card both start from them: once, again when a message or a channel
 * comes or goes, and as the window comes back. No timer.
 */
import { useEffect } from 'react'
import { useTeams } from '@/app/account/teams-context'
import { keepTeamChat, lastTeamChat } from '@/components/chat-cards/team-chat-card-controls'
import { useTeamCalls } from '@/components/team-calls/team-calls-provider'
import { cachedJson } from '@/lib/cached-fetch'
import { createClient } from '@/lib/supabase/client'
import { panelConversations, withThreadUnread } from '@/lib/team-chat/conversation-list'
import type { TeamChatChannel, TeamChatThreadUnread } from '@/lib/team-chat/types'

type Member = { id: string; display_name: string | null; avatar_url?: string | null }
type Answer = { channels?: TeamChatChannel[]; threads?: TeamChatThreadUnread[]; memberId?: string; support?: { staff?: boolean } | null }

const SETTLE_MS = 600

export function useTeamChatList(read: boolean, workspaceId: string | null): void {
  const { teams } = useTeams()
  const meetings = useTeamCalls().available
  useEffect(() => {
    if (!read || !workspaceId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let staff = false
    let asked = 0
    const load = async () => {
      const mine = ++asked
      try {
        const [res, people] = await Promise.all([
          fetch('/api/account/team-chat/channels'),
          cachedJson<{ members?: Member[] }>('/api/account/workspace/members', { scope: workspaceId }),
        ])
        if (!res.ok) return
        const json = (await res.json()) as Answer
        // An older answer never replaces a newer one.
        if (!alive || mine !== asked) return
        if (json.support?.staff && !staff) {
          staff = true
          listenToCustomers()
        }
        const members = new Map((Array.isArray(people?.members) ? people.members : []).map((m) => [m.id, m]))
        const channels = withThreadUnread(json.channels ?? [], json.threads ?? [])
        keepTeamChat(workspaceId, {
          conversations: panelConversations(channels, { meId: json.memberId ?? null, members, teams: new Map(teams.map((t) => [t.id, t])), meetings }),
          meetings,
        })
      } catch {
        // Offline: the last ones stay.
      }
    }
    const soon = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void load(), SETTLE_MS)
    }
    void load()
    window.addEventListener('focus', soon)
    const supabase = createClient()
    const topic = () => `team-chat-list:${workspaceId}:${Math.random().toString(36).slice(2, 10)}`
    const here = { schema: 'public', filter: `workspace_id=eq.${workspaceId}` } as const
    const heard = [
      supabase
        .channel(topic())
        .on('postgres_changes', { ...here, event: 'INSERT', table: 'team_chat_message' }, soon)
        .on('postgres_changes', { ...here, event: '*', table: 'team_chat_channel' }, soon)
        // Realtime can't filter a DELETE (its old row is the id alone): only one in the list counts.
        .on('postgres_changes', { schema: 'public', event: 'DELETE', table: 'team_chat_channel' }, ({ old }) => {
          if (lastTeamChat(workspaceId)?.conversations.some((c) => c.channel.id === (old as { id?: string }).id)) soon()
        })
        .subscribe(),
    ]
    // Our support staff also have every customer's conversation, which is in the customer's workspace.
    const listenToCustomers = () =>
      heard.push(supabase.channel(topic()).on('postgres_changes', { schema: 'public', event: 'INSERT', table: 'team_chat_message' }, soon).subscribe())
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      window.removeEventListener('focus', soon)
      for (const channel of heard) void supabase.removeChannel(channel)
    }
  }, [read, workspaceId, teams, meetings])
}
