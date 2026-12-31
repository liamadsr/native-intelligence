'use client'

/**
 * Availability as a card (Liam, 11-11: "Availability (Right now it's in the
 * settings but it needs to be it's own page under Calendar)"): the real
 * Availability view (working hours, the calendars that count, sharing busy
 * times, booking links and their dialogs), with its own reads and saves. It
 * is not a views-system list, so there is nothing of the person's to keep
 * with the card, and no rows for the agent's note.
 */
import * as React from 'react'
import { AvailabilitySettingsView } from '@/app/account/settings/availability/availability-settings-view'
import { WebsitePage } from '@/components/website-booking/website-page'
import { pageTab } from '@/lib/chat-cards/pages'
import { usePagePlace, type PageCardProps } from './page-card'

export default function AvailabilityCard(props: PageCardProps) {
  // "Your website" is a place inside it: the card's Back returns, as its name in the header does.
  const { tab, setTab } = usePagePlace(props)
  return (
    <div className="h-full min-h-0" data-availability-card="">
      {pageTab('availability', tab) === 'website' ? <WebsitePage onBack={() => setTab('setup')} /> : <AvailabilitySettingsView onWebsite={() => setTab('website')} />}
    </div>
  )
}
