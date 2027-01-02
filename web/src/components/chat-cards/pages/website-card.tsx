'use client'

/** The business's website as a card: the one it has and keeps (components/keep-website). */
import { useSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'
import { KeepWebsitePage } from '@/components/keep-website/page'
import { openTarget } from '@/lib/chat-cards/open-card'
import { PageCardSurface, usePageCardSurface, usePagePlace, type PageCardProps } from './page-card'

export default function WebsiteCard(props: PageCardProps) {
  const surface = usePageCardSurface(props)
  const { at, tab, setTab, go } = usePagePlace(props)
  const { openSettings } = useSettingsOverlay()
  const page = (slug: 'leads' | 'calendar') => () => openTarget({ type: 'page', slug }, { from: 'website' })
  return (
    <PageCardSurface surface={surface}>
      <KeepWebsitePage inFront={!!props.fullScreen} at={tab} onAt={(step) => (at ? go(null, step) : setTab(step))} visit={at?.type === 'website_visit' ? at.id : null} onVisit={(id) => go(id ? { type: 'website_visit', id } : null, tab && tab !== 'home' ? tab : 'visitors')} onLeads={page('leads')} onCalendar={page('calendar')} onSettings={openSettings} />
    </PageCardSurface>
  )
}
