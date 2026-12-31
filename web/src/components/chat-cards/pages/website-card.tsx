'use client'

/** The website we make and host for the business, as a card (components/my-website). */
import { useSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'
import { MyWebsitePage } from '@/components/my-website/page'
import { openTarget } from '@/lib/chat-cards/open-card'
import { PageCardSurface, usePageCardSurface, usePagePlace, type PageCardProps } from './page-card'

export default function WebsiteCard(props: PageCardProps) {
  const surface = usePageCardSurface(props)
  const { tab, setTab } = usePagePlace(props)
  const { openSettings } = useSettingsOverlay()
  return (
    <PageCardSurface surface={surface}>
      <MyWebsitePage inFront={!!props.fullScreen} tab={tab} onTab={setTab} onLeads={() => openTarget({ type: 'page', slug: 'leads' }, { from: 'website' })} onPlans={() => openSettings('billing')} onCalendar={() => openTarget({ type: 'page', slug: 'calendar' }, { from: 'website' })} onConnect={() => openSettings('connectors')} />
    </PageCardSurface>
  )
}
