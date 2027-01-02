'use client'

/**
 * Team chat as a card (roadmap #7): the real TeamChatView, with its own
 * fetches and live updates. Nothing of the person's is kept with the card
 * but where it opened (`at`, migration 560): a channel, or one message (a
 * notification or a search hit), which the view opens in its channel or its
 * thread, scrolled to it. Opening it again elsewhere moves it there.
 *
 * It is the Team chat page's card: what it has goes to the page's sub-nav
 * beside the rail (Liam, 11-11: "make the team-chat one look like this";
 * ../team-chat-card-controls.ts), by this card's id, and the sub-nav puts
 * it full screen again when another card is in front.
 *
 * Opened on a channel or a message with a hub selected (home, Inbox: Liam,
 * 11-23, "nothing from the home page should open the full page"), it is that
 * one conversation alone (`single`), from `md` up.
 */
import * as React from 'react'
import { TeamChatView, type TeamChatFocus } from '@/app/account/(dashboard)/views/team-chat-view'
import { useHubSingle } from '@/app/account/(dashboard)/rail/selected-place'
import { useSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'
import { useWorkspaceId } from '@/app/account/workspace-switcher'
import { setSiteChatOnScreen } from '@/lib/site-chat/screen'
import { usePagePlace, type PageCardProps } from './page-card'

const SiteChatPage = React.lazy(() => import('@/components/site-chat/page'))

export default function TeamChatCard(props: PageCardProps) {
  const { onCount, fullScreen, toolCallId, store } = props
  const { at, go } = usePagePlace(props)
  const { openSettings } = useSettingsOverlay()
  const workspaceId = useWorkspaceId()
  // A chat from the business's website (766), or all of them, in the channels' place.
  const website = at?.type === 'website_chat' ? at.id : null
  React.useEffect(() => {
    if (!website) return
    const view = Symbol('website chat')
    setSiteChatOnScreen(view, { id: website, cardId: toolCallId })
    return () => setSiteChatOnScreen(view, null)
  }, [website, toolCallId])
  // The view acts on its type and id only (a fresh object each render moves nothing).
  const focus: TeamChatFocus | null =
    at?.type === 'team_chat_message' ? { type: 'message', id: at.id } : at?.type === 'team_chat_channel' ? { type: 'channel', id: at.id } : null
  // Opened from a hub (home's Recent, a chip, a notification; Inbox), full
  // screen from `md` up: that one conversation, no channel list and no Team
  // chat sub-nav (Liam, 11-23). The page itself (its rail button) is as it was.
  const hub = useHubSingle()
  const single = !!fullScreen && hub && focus !== null
  const showCard = React.useCallback(() => {
    if (store.fullScreen() !== toolCallId) store.enterFullScreen(toolCallId)
  }, [store, toolCallId])
  if (website) {
    return (
      <div className="h-full min-h-0">
        <React.Suspense fallback={null}>
          <SiteChatPage workspaceId={workspaceId} id={website} onOpen={(id) => go({ type: 'website_chat', id })} onSettings={openSettings} />
        </React.Suspense>
      </div>
    )
  }
  return (
    <div className="h-full min-h-0">
      <TeamChatView onCount={onCount} compact={!fullScreen} focus={focus} cardId={toolCallId} onShowCard={showCard} single={single} />
    </div>
  )
}
