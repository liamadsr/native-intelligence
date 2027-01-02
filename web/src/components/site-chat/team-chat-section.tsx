'use client'

/**
 * "From your website", first in Team chat's list: whoever waits, whoever is
 * being answered, the latest ones and the way to all of them. Nothing where
 * the workspace has no website chat, or this person isn't on its list.
 */
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import type { ChatRow } from '@/lib/site-chat/people'
import { cn } from '@/lib/utils'
import { COUNT } from './parts'
import { useSiteChats } from './use-site-chats'

const ANSWERING = 5
const RECENT = 2

export function FromYourWebsite({ workspaceId, shown, litRow, lit, line, onPress }: {
  workspaceId: string | null
  /** The chat on screen, or `all`. */
  shown: string | null
  litRow: 'page' | 'true'
  /** The list's own lit tint. */
  lit: string
  line: () => Record<string, unknown>
  onPress: (id: string) => void
}) {
  const { list } = useSiteChats(workspaceId)
  if (!list?.on || (!list.set && !list.canSetUp)) return null
  const rows = [...list.waiting, ...list.answering.slice(0, ANSWERING), ...list.finished.slice(0, RECENT)]
  const row = (key: string, words: string, end?: React.ReactNode, strong = false) => (
    <li key={key} {...line()}>
      <button type="button" data-team-chat-panel-row={`website:${key}`} data-unread={strong || undefined} aria-current={shown === key ? litRow : undefined} title={words} onClick={() => onPress(key)} className={cn('flex h-8 w-full items-center gap-2.5 rounded-xl px-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none', shown === key ? lit : 'hover:bg-muted/60')}>
        <span aria-hidden className="w-4 shrink-0" />
        <span className={cn('min-w-0 flex-1 truncate text-[13px] text-foreground', strong && 'font-semibold')}>{words}</span>
        {end}
      </button>
    </li>
  )
  const end = (r: ChatRow) =>
    r.state === 'waiting' ? (
      <span className={COUNT}>
        <span aria-hidden>1</span>
        <span className="sr-only">Needs you</span>
      </span>
    ) : r.state === 'agent' && r.here ? (
      <span className="flex shrink-0 items-center">
        <AgentOrb state="working" size={18} />
        <span className="sr-only">{list.agent} is answering</span>
      </span>
    ) : null
  return (
    <section data-team-chat-section="website" aria-labelledby="team-chat-website">
      <h3 {...line()} id="team-chat-website" className="flex h-7 items-center px-2 text-[11px] font-medium text-muted-foreground">
        From your website
      </h3>
      <ul className="flex flex-col">
        {rows.map((r) => row(r.id, r.label, end(r), r.state === 'waiting'))}
        {row('all', list.set ? 'All website chats' : 'Set up the chat')}
      </ul>
    </section>
  )
}
