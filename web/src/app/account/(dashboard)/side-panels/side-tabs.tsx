'use client'

/**
 * The tabs at the top of the wide layout's right column (Liam, 12-28: "we
 * could just have two tabs like this for recent and incoming and another one
 * that shows on other pages called chat"): Recent and Incoming on Home and
 * with the chat at full size, where the chat is the main column; Chat before
 * them beside a page or a live capture; Studio last, beside Studio while
 * something is picked there. In words, the chosen one in full ink
 * over a short line. The properties over them: none is chosen, and
 * a press brings the tabs back (side-panel-store.ts selectSideTab).
 *
 * After Incoming, how many For you items wait in it, in a pill (Liam, 12-28:
 * the count was a button of its own); with none, a blue dot while something in
 * it is unread. One mark at a time. A blue dot after Chat for a
 * reply that came while it was out of sight, and Recent's orange one while a
 * coding chat needs the person (page-panel/coding-attention.ts).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/app/account/notification-context'
import { useInboxUnread } from '@/components/inbox/inbox-store'
import { codeJobWorking } from '@/lib/local-agent/code-tab'
import { useHomeSide } from '../page-panel/home-side'
import { useCodingNeedsYou } from '../page-panel/coding-attention'
import { useCurrentChat } from '../page-panel/home-recents'
import { uniqueColumnEntries } from '@/lib/bots/for-you-column'
import { useForYouDoubles, useForYouEntries } from '../chat/for-you-column'
import { useCodeView } from '../chat/use-code-view'
import { useChatFeed } from './chat-feed'
import { columnAway, coverShown, selectSideTab, type SidePanelState, type SideTab } from './side-panel-store'
import { SIDE_TAB_PANEL_ID, STUDIO_TAB_PANEL_ID } from './side-panels'

const LABEL: Record<SideTab, string> = { chat: 'Chat', recent: 'Recent', inbox: 'Incoming', studio: 'Studio' }
/** What each tab shows, for aria-controls. */
const PANEL: Record<SideTab, string> = { chat: 'ni-chat-strip-slot', recent: SIDE_TAB_PANEL_ID, inbox: SIDE_TAB_PANEL_ID, studio: STUDIO_TAB_PANEL_ID }

/** The tab under whatever the column shows, and whether it is the one on screen. */
export function useSideTab(state: SidePanelState): { tab: SideTab; shown: boolean } {
  const home = useHomeSide()
  return { tab: state.mainFilled ? state.pageTab : home, shown: !columnAway(state) && coverShown(state) === null }
}

/**
 * A reply that ended, or arrived, while the chat was out of sight. What is on
 * screen counts as read; one still running then does not, so leaving it
 * halfway through still brings the dot.
 */
export function useUnseenReply(visible: boolean): boolean {
  const feed = useChatFeed()
  const chat = useCurrentChat()
  const { live } = useCodeView()
  const session = chat.kind === 'code' && live && live.session.id === chat.sessionId ? live.session : null
  const key = chat.kind === 'agent' ? `agent:${feed.conversationId}` : chat.kind === 'code' ? `code:${chat.sessionId}` : 'new'
  const busy = session ? codeJobWorking(session.status) : chat.kind === 'agent' && feed.busy
  const reply = chat.kind === 'agent' ? feed.reply : null
  const [unseen, setUnseen] = useState(false)
  const read = useRef<{ key: string; reply: string | null; busy: boolean }>({ key, reply, busy })
  useEffect(() => {
    const was = read.current
    if (visible || was.key !== key) {
      // The reply being written is not read yet.
      read.current = { key, reply: busy && was.key === key ? was.reply : reply, busy }
      setUnseen(false)
      return
    }
    if (busy) {
      was.busy = true
      return
    }
    if (was.busy || (was.reply !== null && reply !== was.reply)) setUnseen(true)
    read.current = { key, reply, busy: false }
  }, [key, busy, reply, visible])
  return unseen && !visible
}

/** What waits in Incoming: how many For you items, whether anything is unread, and both in words (null with neither). */
export interface IncomingMark {
  forYou: number
  unread: boolean
  words: string | null
}

export function useIncomingMark(): IncomingMark {
  const { notifications } = useNotifications()
  const unread = !!useInboxUnread(notifications[0]?.id ?? null, useForYouDoubles(true))
  const forYou = uniqueColumnEntries(useForYouEntries()).length
  const words = [forYou > 0 ? `${forYou} for you` : null, unread ? 'unread messages' : null].filter(Boolean).join(', ')
  return { forYou, unread, words: words || null }
}

export function SideTabs({ state, incoming, tabsRef }: { state: SidePanelState; incoming: IncomingMark; tabsRef?: Ref<HTMLDivElement> }) {
  const { tab, shown } = useSideTab(state)
  const coding = useCodingNeedsYou()
  const unseen = useUnseenReply(!state.mainFilled || (shown && tab === 'chat'))
  const tabs: SideTab[] = state.mainFilled ? ['chat', 'recent', 'inbox', ...(state.studioTab ? (['studio'] as const) : [])] : ['recent', 'inbox']
  const dots: Record<SideTab, { tone: 'blue' | 'orange'; words: string; count?: number } | null> = {
    chat: unseen ? { tone: 'blue', words: 'new reply' } : null,
    recent: coding && !(shown && tab === 'recent') ? { tone: 'orange', words: 'a coding chat needs you' } : null,
    inbox: incoming.words ? { tone: 'blue', words: incoming.words, count: incoming.forYou } : null,
    studio: null,
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf((e.target as HTMLElement).dataset.sideTab as SideTab)
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null
    if (at < 0 || to === null || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    const next = tabs[(to + tabs.length) % tabs.length]
    selectSideTab(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-side-tab="${next}"]`)?.focus()
  }
  return (
    <div ref={tabsRef} role="tablist" aria-label="Side column" data-side-tabs="" onKeyDown={onKeyDown} className="flex shrink-0 items-center">
      {tabs.map((t) => {
        const on = shown && t === tab
        const dot = dots[t]
        return (
          <button
            key={t}
            type="button"
            role="tab"
            data-side-tab={t}
            aria-selected={on}
            aria-controls={PANEL[t]}
            aria-label={dot ? `${LABEL[t]}, ${dot.words}` : undefined}
            tabIndex={t === tab ? 0 : -1}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => selectSideTab(t)}
            className="relative flex items-center whitespace-nowrap text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <span data-side-tab-word="">{LABEL[t]}</span>
            {!!dot?.count && (
              <span aria-hidden data-side-tab-count="">
                {dot.count > 9 ? '9+' : dot.count}
              </span>
            )}
            {dot && !dot.count && <span aria-hidden data-side-tab-dot={dot.tone} className={cn('absolute -right-[9px] top-1/2 size-1.5 -translate-y-1/2 rounded-full', dot.tone === 'orange' && 'bg-orange-500')} />}
          </button>
        )
      })}
    </div>
  )
}
