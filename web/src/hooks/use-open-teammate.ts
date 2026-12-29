'use client'

/**
 * `openTeammate` wired to the shell (src/lib/bots/open-teammate.ts): the
 * shared source (AgentWorkProvider) for what is new, the cards in the chat
 * and the workspace on screen for where it goes, and the bot's page
 * (src/lib/bots/bot-page.ts, showing its work) for `page`, `talk` (there's
 * no bubble any more: talking to it happens on its page) and an `open` with
 * nothing new. `useOpenWorkItem` is the one
 * way any work item opens (bots-v4.md "An item opens on its bot's page",
 * Phase 2): on its teammate's bot's page (lib/bots/bot-page.ts
 * openBotPageItem), else its panel on a card of its own, in its own workspace. What
 * the shared source doesn't hold is looked up first (lib/bots/item-lookup.ts).
 *
 * `OpenTeammateDevBridge` (development only, mounted in the dashboard shell)
 * puts the same call on `window.__niOpenTeammate(teammateIds, intent)`, so
 * a click can be tried from the console.
 */
import { useCallback, useEffect, useRef } from 'react'
import { toast } from '@/lib/toast'
import { useAgentWorkShared, useOptionalAgentWorkShared, type AgentWorkShared } from '@/components/work/agent-work-provider'
import { openTarget, type OpenTarget } from '@/lib/chat-cards/open-card'
import { useWorkspaces } from '@/app/account/workspace-switcher'
import { openBotPage, openBotPageItem } from '@/lib/bots/bot-page'
import { lookupWorkItem } from '@/lib/bots/item-lookup'
import { openCodingChat } from '@/app/account/(dashboard)/chat/current-chat-store'
import {
  openItem,
  openTeammate,
  type KnownRow,
  type OpenTeammateNav,
  type OpenTeammateOutcome,
  type OpenTeammateSource,
  type TeammateIntent,
} from '@/lib/bots/open-teammate'

/** The shared source and the workspace on screen as they are at click time. */
function useLatest(): () => { source: OpenTeammateSource; nav: Omit<OpenTeammateNav, 'talk'> } {
  const { work, attention, counts } = useAgentWorkShared()
  const { currentId } = useWorkspaces()
  // Read at click time, so the callbacks' identity doesn't follow every ledger push.
  const latest = useRef({ work, attention, counts, currentId })
  latest.current = { work, attention, counts, currentId }
  return useCallback(() => latestOf(latest.current), [])
}

function latestOf(s: { currentId: string | null } & Pick<AgentWorkShared, 'work' | 'attention' | 'counts'>): {
  source: OpenTeammateSource
  nav: Omit<OpenTeammateNav, 'talk'>
} {
  return {
    source: { rows: s.work.rows ?? [], cardRows: s.work.cardRows, cards: s.attention.items, counts: s.counts, roster: s.work.roster },
    nav: {
      currentWorkspaceId: s.currentId,
      open: (target, workspaceId) => void openTarget(target, { from: 'bot', workspaceId }),
      // Its work, in a narrow window: what opening a bot's page asks for.
      openPage: (teammateId: string) => openBotPage(teammateId, { focus: 'work' }),
      // An item, on its bot's page; and who an item nothing here holds is.
      openItemPage: openBotPageItem,
      // A coding chat's turn opens the chat itself, as Home's current chat (docs/plans/one-home.md).
      openCodingChat: (sessionId, workspaceId) => {
        openCodingChat(sessionId, { from: 'work-item', ...(workspaceId ? { workspaceId } : {}) })
        return true
      },
      lookup: lookupWorkItem,
      // A bot whose page can't open (deleted, or behind a private team) and nothing else to show.
      botNotFound: () => toast('Couldn’t find that agent'),
    },
  }
}

export function useOpenTeammate(): (teammateIds: readonly string[], intent?: TeammateIntent) => OpenTeammateOutcome {
  const latest = useLatest()
  return useCallback(
    (teammateIds: readonly string[], intent: TeammateIntent = 'open') => {
      const { source, nav } = latest()
      return openTeammate(teammateIds, intent, source, {
        ...nav,
        // Talking to it is on its page (its work, as opening its page asks).
        talk: ({ teammateId }) => {
          if (teammateId) openBotPage(teammateId, { focus: 'work' })
        },
      })
    },
    [latest],
  )
}

/**
 * Any work item, from anywhere (open-teammate.ts openItem): on its teammate's
 * bot's page, else on a card of its own. `teammateIds`: the bot it was asked of,
 * whose page opens when the item can't be placed at all (the bubble's Open on
 * a card whose run isn't known); none from a surface that isn't a bot's.
 * `known`: what the caller holds of a row the shared source may not (a settled
 * one), its teammate included when it knows it.
 */
export function useOpenWorkItem(
  /** Where an item with no bot's page to open on goes, instead of a new card (a surface that shows it in place). */
  openHere?: (target: OpenTarget, workspaceId: string | null) => void,
): (itemId: string, teammateIds: readonly string[], known?: KnownRow | null) => OpenTeammateOutcome {
  const latest = useLatest()
  const here = useRef(openHere)
  here.current = openHere
  return useCallback(
    (itemId: string, teammateIds: readonly string[], known?: KnownRow | null) => {
      const { source, nav } = latest()
      const open = here.current
      return openItem(itemId, teammateIds, source, open ? { ...nav, open } : nav, known)
    },
    [latest],
  )
}

/**
 * useOpenWorkItem for a surface that may be mounted outside the shell (the
 * chat panel rendered on its own, a test): the same opener inside
 * AgentWorkProvider, null outside it.
 */
export function useOptionalOpenWorkItem(): ((itemId: string, teammateIds: readonly string[], known?: KnownRow | null) => OpenTeammateOutcome | null) | null {
  const shared = useOptionalAgentWorkShared()
  const { currentId } = useWorkspaces()
  const latest = useRef({ shared, currentId })
  latest.current = { shared, currentId }
  const open = useCallback((itemId: string, teammateIds: readonly string[], known?: KnownRow | null): OpenTeammateOutcome | null => {
    const { shared: s, currentId: current } = latest.current
    // The shell went away between the render and the press: nothing to open on.
    if (!s) return null
    const { source, nav } = latestOf({ ...s, currentId: current })
    return openItem(itemId, teammateIds, source, nav, known)
  }, [])
  return shared ? open : null
}

type DevWindow = Window & { __niOpenTeammate?: (teammateIds: string[], intent?: TeammateIntent) => OpenTeammateOutcome }

/** Development only: `window.__niOpenTeammate(['<ai_team_member id>', …], 'talk' | 'open' | 'page')`. */
export function OpenTeammateDevBridge() {
  const open = useOpenTeammate()
  useEffect(() => {
    const w = window as DevWindow
    w.__niOpenTeammate = (teammateIds, intent) => open(teammateIds, intent)
    return () => {
      if (w.__niOpenTeammate) delete w.__niOpenTeammate
    }
  }, [open])
  return null
}
