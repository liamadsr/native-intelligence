'use client'

/**
 * Open a section's page from the wide layout's column, in a transition: the
 * list that opens with it has already been drawn, and the page never holds up
 * its motion.
 */
import { startTransition } from 'react'
import { frontCard } from '@/components/chat-cards/front-card'
import { openTarget, type OpenTarget } from '@/lib/chat-cards/open-card'
import { ownPageOfCard } from './rail-pages'
import { restoreSelectedPlace } from './selected-place'

export function openSectionPage(section: string, slug: string, target: OpenTarget = { type: 'page', slug }): void {
  startTransition(() => {
    openTarget(target, { from: 'rail' })
  })
  // Its card may be in front already, opened from Home on one item: the card in front doesn't change, the place does.
  const front = frontCard()
  if (front && ownPageOfCard(front.spec)?.slug === slug) restoreSelectedPlace(section, front.id)
}
