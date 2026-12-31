'use client'

/**
 * A press in a page's sub-nav before its card has said where it is (Liam,
 * 11-11: "it's only on first load that's it's a bit laggy"): the sub-nav
 * shows its rows at once, before the card has loaded (page-panel.tsx), so a
 * row can be pressed before there is a card to move. The move waits for the
 * card: the latest one asked for runs once the card says where it is, read
 * against that card (so "already there, nothing more" still holds). One at
 * most; the page left before then, it is dropped.
 *
 * In the wide layout's column a list may be open while its page isn't: a row
 * pressed then opens the page first (`openPage`), and the move waits for that
 * page's own card to be the one in front, a while at most.
 *
 * Flat cost: two refs and one effect; no timer.
 */
import { useCallback, useEffect, useRef } from 'react'

/** A page that took longer than this to come was not what the press asked for any more. */
const OPENING_MAX_MS = 15_000

/** `run(move)`: the move on the card now, or on the card when it comes. */
export function usePendingMove<C extends { cardId: string }>(
  card: C | null,
  active: boolean,
  /** The card in front. */
  frontId: string | null = null,
  /** While the page isn't the one on screen: how to open it. Null: it is, or its list is only ever there with it. */
  openPage: (() => void) | null = null,
): (move: (card: C) => void) => void {
  const pending = useRef<{ move: (card: C) => void; opening?: number; came?: boolean } | null>(null)
  const latest = useRef({ card, active, openPage })
  latest.current = { card, active, openPage }
  useEffect(() => {
    const waiting = pending.current
    if (!waiting) return
    if (!active) {
      // Still on its way to the page it asked for; left again before its card said anything, it is over.
      if (waiting.opening === undefined || waiting.came) pending.current = null
      return
    }
    waiting.came = true
    if (waiting.opening !== undefined && Date.now() - waiting.opening > OPENING_MAX_MS) {
      pending.current = null
      return
    }
    // The page just opened: its own card, never another one still kept from before.
    if (!card || (waiting.opening !== undefined && card.cardId !== frontId)) return
    pending.current = null
    waiting.move(card)
  }, [card, active, frontId])
  return useCallback((move: (card: C) => void) => {
    const now = latest.current
    if (!now.active && now.openPage) {
      pending.current = { move, opening: Date.now() }
      now.openPage()
    } else if (now.card) move(now.card)
    else pending.current = { move }
  }, [])
}
