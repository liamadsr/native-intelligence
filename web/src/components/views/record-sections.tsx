'use client'

/**
 * The two sections that end a record's page, one look on every page that has
 * them (an action's, a deal's, a table row's): its comments, and what
 * happened to it as a timeline.
 */
import { useState, type ReactNode } from 'react'
import { Comments } from '@/app/account/(dashboard)/components/comments'

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{children}</p>
}

/** Comments, with how many there are when the page knows. */
export function RecordComments({
  type,
  id,
  count,
  currentMemberId,
}: {
  type: React.ComponentProps<typeof Comments>['commentableType']
  id: string
  count?: number | null
  currentMemberId?: string | null
}) {
  // A page that doesn't know how many: the list says, once read.
  const [read, setRead] = useState(0)
  const shown = count === undefined ? read : count
  return (
    <div className="space-y-3" data-record-comments="">
      <SectionTitle>Comments{shown ? ` (${shown})` : ''}</SectionTitle>
      <Comments commentableType={type} commentableId={id} currentMemberId={currentMemberId} onCount={setRead} />
    </div>
  )
}

/** Activity: its entries (RecordActivityEntry) down one line. */
export function RecordActivity({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-3" data-record-activity="">
      <SectionTitle>Activity</SectionTitle>
      <div className="relative space-y-0">
        <div className="absolute left-[9px] top-3 bottom-3 w-px bg-border" />
        {children}
      </div>
    </div>
  )
}

/** One thing that happened: its mark on the line, what it was, and what can be done about it (Undo). */
export function RecordActivityEntry({ icon, action, children }: { icon: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex items-start gap-3 py-1.5">
      <div className="relative z-10 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border bg-background">{icon}</div>
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{children}</p>
      {action}
    </div>
  )
}
