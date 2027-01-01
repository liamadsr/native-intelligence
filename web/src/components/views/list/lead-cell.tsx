'use client'

/**
 * A lead's cells in the shared list (the Leads page): where they came from,
 * and the clock, the one thing the page is for. The clock is worked out by the
 * page (pages/leads-card.tsx), which ticks it; it is drawn here in the list's
 * own chip (`chipClass`, passed in by entity-row so the two never drift).
 */
import * as React from 'react'
import { cn } from '@/lib/utils'
import { leadWaysIn, type LeadSource, type leadClock } from '@/lib/leads/types'

type Clock = NonNullable<ReturnType<typeof leadClock>>

const DOT: Readonly<Record<Clock['tone'], string>> = { late: 'bg-amber-500', waiting: 'bg-gray-400', followup: 'bg-blue-500', booked: 'bg-emerald-500' }

/** The clock's chip: amber once someone has waited too long. Also on the lead's page. */
export function LeadClockChip({ clock, chipClass }: { clock: Clock; chipClass: string }) {
  return (
    <span data-lead-clock={clock.tone} className={cn(chipClass, 'tabular-nums')}>
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[clock.tone])} />
      {clock.label}
    </span>
  )
}

/** A cell for `property`, or undefined to let the shared cells draw it. */
export function leadCell(property: string, item: Record<string, unknown>, chipClass: string): React.ReactNode | undefined {
  switch (property) {
    case 'source':
      // A phone shows the name, the request and the clock.
      return (
        <>
          {/* Someone who booked since yesterday: nothing to answer, only something to know. */}
          {item.is_new === true && <span data-lead-new="" className={cn(chipClass, 'border-transparent bg-blue-500/15 text-blue-700 dark:text-blue-300')}>New</span>}
          <span className={cn(chipClass, 'max-md:hidden')}>{leadWaysIn(item.source as LeadSource, item.later_sources as LeadSource[] | undefined)}</span>
        </>
      )
    case 'stage':
      return item.stage ? <span className={cn(chipClass, 'max-w-[120px] truncate')}>{item.stage as string}</span> : null
    case 'clock':
      return item.clock ? <LeadClockChip clock={item.clock as Clock} chipClass={chipClass} /> : null
    default:
      return undefined
  }
}
