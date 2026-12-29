'use client'

/**
 * A pull request's cells in the shared list and board (Reviews,
 * docs/plans/github-reviews.md): the row is built by lib/github/reviews-view.ts
 * from what GitHub said. Drawn with the list's own chip (`chipClass`, passed
 * in by entity-row so the two never drift); dates and anything not here fall
 * through to the shared cells. Read-only: GitHub's.
 *
 * Where the page is short of room (its root says so: `group/reviews` with
 * data-narrow, then data-tight, pages/reviews-card.tsx) a row gives up who
 * wrote it, then its number and repository; on a phone it keeps its icon,
 * its title, and what it needs or its time.
 */
import * as React from 'react'
import { CircleCheck, CircleDot, CircleX, MessageCircle, TriangleAlert, User, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ChecksIcon, PrStateIcon } from '@/components/chat-cards/pages/reviews/icons'
import type { ReviewPrRow } from '@/lib/github/reviews-view'
import { REASON_LABEL, type NeedsReason } from '@/lib/github/needs-you'

const REVIEW_WORD: Record<string, string> = {
  approved: 'Approved',
  changes_requested: 'Changes requested',
  review_required: 'Review required',
}

const CHECKS_ROLLUP: Record<string, 'SUCCESS' | 'FAILURE' | 'PENDING' | null> = {
  passing: 'SUCCESS',
  failing: 'FAILURE',
  pending: 'PENDING',
  none: null,
}

const REASON_ICON: Record<NeedsReason, readonly [LucideIcon, string]> = {
  review: [User, 'text-amber-500'],
  ready: [CircleCheck, 'text-green-500'],
  draft: [CircleCheck, 'text-amber-500'],
  checks_fail: [CircleX, 'text-red-500'],
  conflict: [TriangleAlert, 'text-red-500'],
  changes: [CircleX, 'text-red-500'],
  comment: [MessageCircle, 'text-amber-500'],
}

/** What it asks of the person, else what it waits for itself. */
function ReasonChip({ row, chipClass }: { row: ReviewPrRow; chipClass: string }) {
  if (!row.needs) {
    if (!row.waiting_on) return null
    return (
      <span className={chipClass} data-pr-waiting={row.waiting_on}>
        <CircleDot aria-hidden className={cn('size-3.5', row.waiting_on === 'checks' ? 'text-amber-500' : 'text-muted-foreground')} />
        {row.waiting_on === 'checks' ? 'Checks running' : 'Checking'}
      </span>
    )
  }
  const { reason } = row.needs
  const [Icon, tint] = REASON_ICON[reason]
  return (
    <span className={chipClass} data-pr-reason={reason}>
      <Icon aria-hidden className={cn('size-3.5', tint)} />
      {reason === 'review' ? (
        <>
          <span className="group-data-[tight]/reviews:hidden">{REASON_LABEL.review}</span>
          <span className="hidden group-data-[tight]/reviews:inline">Review asked</span>
        </>
      ) : (
        REASON_LABEL[reason]
      )}
    </span>
  )
}

/** "25m", "3h", "5d", then the date. */
function shortAgo(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const mins = Math.floor((Date.now() - t) / 60_000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  if (mins < 1440) return `${Math.floor(mins / 60)}h`
  if (mins < 10_080) return `${Math.floor(mins / 1440)}d`
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** The row's leading glyph: the pull request's state (open, draft, merged, closed). */
export function GithubPrLeading({ item }: { item: Record<string, unknown> }) {
  const row = item as unknown as ReviewPrRow
  return <PrStateIcon pr={{ state: row.state, draft: row.draft }} />
}

/** A cell for `property`, or undefined to let the shared cells draw it. */
export function githubPrCell(property: string, item: Record<string, unknown>, chipClass: string): React.ReactNode | undefined {
  const row = item as unknown as ReviewPrRow
  switch (property) {
    case 'repo':
      return (
        <span title={row.repo} className={cn(chipClass, 'max-w-[160px] group-data-[tight]/reviews:hidden')}>
          <span className="truncate">{row.repo.split('/')[1]}</span>
        </span>
      )
    case 'author':
      return row.written_by ? (
        <span title={row.author ?? undefined} className={cn(chipClass, 'max-w-[130px] group-data-[narrow]/reviews:hidden')}>
          <span className="truncate">{row.written_by}</span>
        </span>
      ) : null
    case 'reason':
      return <ReasonChip row={row} chipClass={chipClass} />
    // Under "Needs you", how long it has waited: that is the order there.
    case 'updated_at': {
      const at = row.needs?.since ?? row.updated_at
      return (
        <span
          title={`${row.needs ? 'Waiting since' : 'Updated'} ${new Date(at).toLocaleString()}`}
          className={cn('w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground group-data-[tight]/reviews:w-auto', (row.needs || row.waiting_on) && 'group-data-[tight]/reviews:hidden')}
        >
          {shortAgo(at)}
        </span>
      )
    }
    case 'assignees':
      return row.assignees.length ? <span className={cn(chipClass, 'max-w-[160px] truncate')}>{row.assignees.join(', ')}</span> : null
    case 'review': {
      const word = REVIEW_WORD[row.review]
      if (!word) return null
      return (
        <span
          className={cn(chipClass, row.review === 'approved' && 'text-green-600 dark:text-green-400', row.review === 'changes_requested' && 'text-red-600 dark:text-red-400')}
        >
          {word}
        </span>
      )
    }
    case 'checks': {
      if (row.checks === 'none') return null
      return (
        <span className={chipClass} data-pr-checks={row.checks}>
          <ChecksIcon checks={CHECKS_ROLLUP[row.checks] ?? null} />
          {row.checks === 'passing' ? 'Checks pass' : row.checks === 'failing' ? 'Checks fail' : 'Checks running'}
        </span>
      )
    }
    case 'size':
      return (
        <span className={cn(chipClass, 'tabular-nums')}>
          <span className="text-green-600 dark:text-green-400">+{row.additions}</span>
          <span className="text-red-600 dark:text-red-400">−{row.deletions}</span>
        </span>
      )
    case 'labels':
      return row.labels.length ? (
        <span className="inline-flex items-center gap-1">
          {row.labels.slice(0, 3).map((l) => (
            <span key={l} className={cn(chipClass, 'max-w-[100px] truncate')}>
              {l}
            </span>
          ))}
        </span>
      ) : null
    case 'linked':
      return row.linked.length ? (
        <span className={cn(chipClass, 'font-mono')} title={row.linked.map((a) => `${a.identifier ?? ''} ${a.title ?? ''}`.trim()).join('\n')}>
          {row.linked.map((a) => a.identifier ?? 'Action').slice(0, 2).join(', ')}
          {row.linked.length > 2 ? ` +${row.linked.length - 2}` : ''}
        </span>
      ) : null
    default:
      return undefined
  }
}
