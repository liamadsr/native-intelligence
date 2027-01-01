'use client'

/**
 * The inbox as a card (docs/plans/channels-inbox.md, phase 2): the real
 * InboxView, on the inbox's one store (components/inbox/inbox-store.ts). A
 * record opened from it draws over it, in the card (RecordOverlay), as any
 * page card opens one; For you's count is the side panel's own
 * (useForYouEntries).
 *
 * The Inbox page's card. Full screen from `md` up with Home's panel beside
 * the rail (its Inbox side since 11-24; the Inbox panel before) (Liam, 11-23, Inbox "Like Home"; docs/plans/hub-panels.md), the
 * panel holds the filter and the list, and the card shows just the item open
 * (`covered`), or a quiet note when none is. A record the panel opens comes
 * here too (the store's `record`), this card brought in front for it.
 */
import * as React from 'react'
import { InboxView } from '@/components/inbox/inbox-view'
import { inboxState, restoreInboxItem, takeInboxRecord, useInbox } from '@/components/inbox/inbox-store'
import { useForYouDoubles, useForYouEntries } from '@/app/account/(dashboard)/chat/for-you-column'
import { useOwnSubnavShown } from '@/app/account/(dashboard)/page-panel/subnav-on-screen'
import { useRailShown } from '@/app/account/(dashboard)/rail/rail-media'
import { CardCovered } from '../card-covered'
import { useCardNav } from '../card-history'
import type { PageCardProps } from './page-card'
import { RecordOverlay, usePageRecords } from './record-overlay'
import { useNavColumn } from '@/app/account/(dashboard)/page-panel/nav-slots'
import { shownView } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { useSidePanelState } from '@/app/account/(dashboard)/side-panels/side-panels'

export default function InboxCard(props: PageCardProps) {
  const { fullScreen, store, toolCallId } = props
  const records = usePageRecords(toolCallId, store)
  const forYou = useForYouEntries()
  const openRecord = React.useCallback((record: Parameters<typeof records.open>[0]) => records.open(record), [records])
  // The Inbox panel beside the rail is its filter and list (subnav-on-screen.ts): only while it is really there.
  const railShown = useRailShown()
  // Home's (Liam, 11-24): the Inbox is Home's Inbox side, so Home's panel beside it covers the list.
  const panelShown = useOwnSubnavShown('home')
  // In the wide layout that is a view of the right panel; turned off, the card shows its own list.
  const column = useNavColumn()
  const recentShown = shownView(useSidePanelState()) === 'recent'
  const covered = !!fullScreen && railShown && (column ? recentShown : panelShown)
  // What the column's list leaves out for being in For you, while that list is the one on screen.
  const doubles = useForYouDoubles(column && covered)
  const show = React.useCallback(() => {
    if (store.fullScreen() !== toolCallId) store.enterFullScreen(toolCallId)
  }, [store, toolCallId])
  // A record the panel opened: over this card, which comes in front for it.
  const { record, openKey } = useInbox(false)
  // The item open beside the list is the inbox store's; each is a step of the card's history too.
  const { get: openStep, set: setOpenStep } = useCardNav<string | null>('inbox_item', () => inboxState().openKey, restoreInboxItem, () => null)
  React.useLayoutEffect(() => {
    if (openStep() !== openKey) setOpenStep(openKey, { persist: false })
  }, [openKey, openStep, setOpenStep])
  React.useEffect(() => {
    if (!record) return
    takeInboxRecord()
    records.open({ type: record.type, id: record.id, label: record.label })
    show()
  }, [record, records, show])
  // An item open while a record is over the card (a step from the panel): the item, the record put away.
  const recordShown = !!records.current
  const lastOpenKey = React.useRef(openKey)
  React.useEffect(() => {
    if (openKey && openKey !== lastOpenKey.current && recordShown) records.close()
    lastOpenKey.current = openKey
  }, [openKey, recordShown, records])
  return (
    <div className="relative h-full min-h-0">
      <CardCovered covered={recordShown}>
        <InboxView forYouCount={column ? 0 : forYou.length} doubles={doubles} onOpenRecord={openRecord} covered={covered} onBeside={show} />
      </CardCovered>
      <RecordOverlay records={records} page={props} />
    </div>
  )
}
