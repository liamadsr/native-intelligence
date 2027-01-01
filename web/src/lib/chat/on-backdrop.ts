'use client'

/**
 * Whether the chat messages here sit straight on the app's background (plain,
 * Glass or the person's own photo): the main chat (ChatPanel) says yes; a host
 * that draws messages in cards of its own (a bot's TeammateChat) says no again
 * for its subtree. ChatMessage marks the controls it draws with no bubble
 * behind them with `data-on-backdrop` only when yes, so they take the ink that
 * reads on every background (`--chat-ink`, tailwind.css) and a card's never do.
 */

import { createContext, useContext } from 'react'

export const OnBackdropContext = createContext(false)

/** `data-on-backdrop` for an element that sits straight on the background, here; nothing elsewhere. */
export function useOnBackdropAttr(): { 'data-on-backdrop'?: '' } {
  return useContext(OnBackdropContext) ? { 'data-on-backdrop': '' } : {}
}
