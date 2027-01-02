'use client'

/** "From your website", in Team chat: every chat (`all`), or one of them. */
import { SiteChat } from './chat'
import { ChatsList } from './chats-list'

export default function SiteChatPage({ workspaceId, id, onOpen, onSettings }: { workspaceId: string | null; id: string; onOpen: (id: string) => void; onSettings: (path?: string) => void }) {
  return id === 'all' ? <ChatsList workspaceId={workspaceId} onOpen={onOpen} onSettings={onSettings} /> : <SiteChat key={id} id={id} onAll={() => onOpen('all')} onSettings={onSettings} />
}
