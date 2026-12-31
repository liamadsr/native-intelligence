'use client'

/**
 * Leads as a card (migration 743): everyone who got in touch, in one list,
 * grouped by whose turn it is to answer. The shared list (LocalViewList) over
 * the view kind `lead`, with the page's own tabs, Open, Booked and Closed; a
 * booking has nothing to answer, so it stands apart by when it is. A row opens
 * the contact's own page over the list, where the reply waits (lead-reply.tsx).
 *
 * A lead is closed by its deal's stage, Won or Lost; nothing here closes one.
 */
import * as React from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { LocalViewList } from '@/components/views/local-view-list'
import { setLocalEnumOptions } from '@/lib/views/local-enum-options'
import { LEAD_GROUPS, LEAD_GROUP_LABELS, LEAD_SOURCE_LABELS, bookedWeek, bookingIsNew, leadClock, type LeadListItem } from '@/lib/leads/types'
import { useSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'
import { useLeads, useMinute } from '@/components/leads/use-leads'
import { LeadsNotSetUp } from '@/components/leads/not-set-up'
import { AddLeadDialog } from '@/components/leads/add-lead-dialog'
import { LiveCallStrip } from '@/components/calls/live-call-strip'
import { CardCovered } from '../card-covered'
import { CARD_HEADER_ICON_BUTTON } from '../card-header-button'
import { PageCardSurface, usePageCardSurface, type PageCardProps } from './page-card'
import { RecordOverlay, usePageRecords } from './record-overlay'

const DATE_FIELDS: ReadonlySet<string> = new Set(['waiting_since', 'next_followup_at', 'booked_for', 'last_contact_at'])
const SEARCH_FIELDS = ['full_name', 'request'] as const
// On the screen, Booked is two groups: this week, and later.
const GROUP_LABELS = { group: { ...LEAD_GROUP_LABELS, week: 'This week', later: 'Later' }, source: LEAD_SOURCE_LABELS }
const GROUP_ORDER = { group: LEAD_GROUPS.flatMap((g) => (g === 'booked' ? ['week', 'later'] : [g])) }
const isBooked = (r: { group: string }) => r.group === 'week' || r.group === 'later'

type Row = Omit<LeadListItem, 'group'> & { group: string }

export default function LeadsCard(props: PageCardProps) {
  const surface = usePageCardSurface(props)
  const records = usePageRecords(props.toolCallId, props.store)
  const { leads, nudgeMinutes, notSetUp, loading, failed, reload } = useLeads()
  const { openSettings } = useSettingsOverlay()
  const [adding, setAdding] = React.useState(false)
  const now = useMinute()

  const rows = React.useMemo(() => leads.map((l) => ({ ...l, group: (l.group === 'booked' ? bookedWeek(l.booked_for, now) : l.group) as string, clock: leadClock(l, now, nudgeMinutes), is_new: l.group === 'booked' && bookingIsNew(l.booked_at, now) })), [leads, now, nudgeMinutes])
  React.useEffect(() => setLocalEnumOptions('lead.stage', leads.flatMap((l) => (l.stage ? [l.stage] : []))), [leads])

  // Back in front (a deal moved on the Deals page has no event of its own): read again.
  const inFront = React.useRef(props.fullScreen)
  React.useEffect(() => {
    if (props.fullScreen && !inFront.current) void reload()
    inFront.current = props.fullScreen
  }, [props.fullScreen, reload])

  const { onCount } = props
  const open = leads.filter((l) => l.group === 'yours' || l.group === 'theirs').length
  React.useEffect(() => onCount?.(loading ? null : open), [onCount, loading, open])

  const openLead = React.useCallback((row: { id: string; full_name: string }) => records.open({ type: 'contact', id: row.id, label: row.full_name }), [records])

  const tabs = React.useMemo(
    () => [
      {
        id: 'open',
        label: 'Open',
        counted: true,
        shows: (r: Row) => r.group !== 'closed' && !isBooked(r),
        empty: failed ? (
          <Empty title="Leads didn’t load">
            <Button size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </Empty>
        ) : notSetUp ? (
          <LeadsNotSetUp />
        ) : (
          <Empty title="No one is waiting" line="New calls, emails, texts and website enquiries show up here.">
            <Button size="sm" variant="outline" onClick={() => openSettings('leads')}>
              Choose where they come from
            </Button>
          </Empty>
        ),
      },
      {
        id: 'booked',
        label: 'Booked',
        counted: true,
        shows: isBooked,
        empty: <Empty title="No bookings ahead" line="Someone who books with you shows up here, with nothing to answer." />,
      },
      {
        id: 'closed',
        label: 'Closed',
        shows: (r: Row) => r.group === 'closed',
        empty: <Empty title="Nothing closed yet" line="A lead closes when its deal is Won or Lost." />,
      },
    ],
    [failed, notSetUp, openSettings, reload],
  )

  return (
    <PageCardSurface surface={surface}>
      <div data-leads-page="" className="relative h-full min-h-0">
        <CardCovered covered={!!records.current}>
          <LocalViewList
            entityType="lead"
            rows={rows}
            loading={loading}
            dateFields={DATE_FIELDS}
            searchFields={SEARCH_FIELDS}
            groupLabels={GROUP_LABELS}
            groupOrder={GROUP_ORDER}
            pageTabs={tabs}
            onOpen={openLead}
            above={<LiveCallStrip inFront={props.fullScreen} />}
            headerExtra={
              <button type="button" aria-label="Add a lead" title="Add a lead" onClick={() => setAdding(true)} className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)}>
                <Plus className="size-3.5" strokeWidth={1.75} />
              </button>
            }
          />
        </CardCovered>
        <RecordOverlay records={records} page={props} />
        <AddLeadDialog
          open={adding}
          onOpenChange={setAdding}
          onAdded={(id, name) => {
            void reload()
            openLead({ id, full_name: name })
          }}
        />
      </div>
    </PageCardSurface>
  )
}

function Empty({ title, line, children }: { title: string; line?: string; children?: React.ReactNode }) {
  return (
    <div data-leads-empty="" className="flex h-full flex-col items-center justify-center gap-1 px-6 pb-16 text-center">
      <p className="text-sm font-medium">{title}</p>
      {line && <p className="text-sm text-muted-foreground">{line}</p>}
      {children && <div className="pt-3">{children}</div>}
    </div>
  )
}
