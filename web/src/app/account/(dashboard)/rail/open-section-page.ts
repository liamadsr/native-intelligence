'use client'

/**
 * Open a section's page from the wide layout's column: once the list that
 * opens with it has set off, in a transition, a step a frame
 * (lib/chat-cards/page-steps.ts), so the page never holds up its motion.
 */
import { startTransition } from 'react'
import { frontCard } from '@/components/chat-cards/front-card'
import { openTarget, type OpenTarget } from '@/lib/chat-cards/open-card'
import { afterPaint, beginPageSteps } from '@/lib/chat-cards/page-steps'
import { ownPageOfCard } from './rail-pages'
import { restoreSelectedPlace } from './selected-place'

/** The page asked for and not opened yet: the last one asked for is the one that opens. */
let waiting: (() => void) | null = null

export function openSectionPage(section: string, slug: string, target: OpenTarget = { type: 'page', slug }): void {
  // Its card may be in front already, opened from Home on one item: the card in front doesn't change, the place does.
  const front = frontCard()
  if (front && ownPageOfCard(front.spec)?.slug === slug) restoreSelectedPlace(section, front.id)
  waiting?.()
  beginPageSteps(front !== null)
  waiting = afterPaint(() => {
    waiting = null
    startTransition(() => {
      openTarget(target, { from: 'rail' })
    })
  })
}
