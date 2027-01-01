'use client'

/**
 * For you on top of Incoming (the wide layout; Liam, 12-28: "Your agent's
 * items come first in Incoming, each with its button"): what the bots brought,
 * newest first, as rows in one soft box (for-you-row.tsx, the For you card
 * drawn as a row), under a small heading with how many there are.
 *
 *   In the list    GROUP_ROWS of them, then "Show all" opens the rest in place.
 *   As the filter  (`all`) every one, and no heading: the filter says it.
 *
 * With nothing for you it is not drawn at all. The rows' places are there from
 * the first paint, a review's while its row is still being read, so nothing
 * under them moves.
 *
 * Keys: each row is a stop for Tab, then its other verbs and its button; J / K
 * and the arrows go from row to row, and past the last one into the list
 * (`onPast`). A row settled with the keyboard hands the focus to the next one.
 */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { AgentWorkShared } from '@/components/work/agent-work-provider'
import { useCardPickers } from '@/lib/bots/card-pickers'
import type { ColumnEntry } from '@/lib/bots/for-you-column'
import { kindLabel } from '@/lib/work/presentation'
import { ColumnCompactCard } from './column-compact-card'
import { focusMetaLine } from './column-card-copy'
import { FOR_YOU_ROW_PX, RowIcon, RowText } from './for-you-row'
import { useColumnShown, type PendingReview } from './use-column-shown'

/** How many rows stand over the list before "Show all". */
export const GROUP_ROWS = 3
/** How many are mounted at once when all of them show, and how many more a press adds. */
const PAGE = 30

function PendingRow({ row }: { row: PendingReview }) {
  const { row: work, source, area } = row.entry
  return (
    <div data-for-you-pending={row.id} aria-busy className="flex items-center gap-2.5 px-2.5" style={{ height: FOR_YOU_ROW_PX }}>
      <RowIcon icon={null} />
      <RowText title={work.title?.trim() || 'Untitled'} line={focusMetaLine(kindLabel(work.kind), [area ?? source.name])} />
    </div>
  )
}

export function ForYouGroup({ entries, shared, all = false, onPast }: { /** Each once, newest first. */ entries: readonly ColumnEntry[]; shared: AgentWorkShared; all?: boolean; onPast?: () => void }) {
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const max = all || open ? limit : GROUP_ROWS
  const windowed = useMemo(() => entries.slice(0, max), [entries, max])
  const shown = useColumnShown(windowed, shared, { hold: true })
  const cardWorkspaces = useMemo(() => shown.flatMap((s) => (s.kind === 'card' ? [s.card.workspace_id] : [])), [shown])
  const pickerFor = useCardPickers(cardWorkspaces)

  const box = useRef<HTMLUListElement>(null)
  const rowsOf = () => [...(box.current?.querySelectorAll<HTMLElement>('[data-for-you-row]') ?? [])]
  // The row the keys were on is gone (settled): the one in its place has them.
  const at = useRef<{ id: string; index: number } | null>(null)
  const ids = shown.map((s) => s.id).join('|')
  useLayoutEffect(() => {
    const was = at.current
    if (!was || ids.split('|').includes(was.id)) return
    at.current = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const hand = (tries: number) => {
      const active = document.activeElement
      // Settled from its menu: the menu holds the focus until it has closed.
      if (tries > 0 && active?.closest('[role="menu"]')) {
        timer = setTimeout(() => hand(tries - 1), 100)
        return
      }
      if (active && active !== document.body && !active.closest('[role="menu"]')) return
      const rows = rowsOf()
      const next = rows[Math.min(was.index, rows.length - 1)]
      if (next) next.focus({ preventScroll: true })
      else onPast?.()
    }
    hand(5)
    return () => clearTimeout(timer)
  }, [ids, onPast])

  if (entries.length === 0) return null

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const inside = e.currentTarget.contains(e.target as Node)
    const key = e.key.toLowerCase()
    // S and F are the panel's, from anywhere in it; every other key here is a row's, never the list's under it.
    if (inside && (key === 's' || key === 'f' || e.key === 'Tab')) return
    e.stopPropagation()
    if (!inside || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    const by = key === 'j' || e.key === 'ArrowDown' ? 1 : key === 'k' || e.key === 'ArrowUp' ? -1 : 0
    if (!by) return
    e.preventDefault()
    const rows = rowsOf()
    const now = rows.findIndex((r) => r.contains(e.target as Node))
    const to = now < 0 ? (by > 0 ? rows.length : rows.length - 1) : now + by
    if (rows[to]) rows[to].focus()
    else if (to >= rows.length) onPast?.()
  }

  const rest = entries.length - windowed.length
  return (
    <section
      aria-label="For you"
      data-for-you-group={all ? 'all' : 'top'}
      // A draft's row has the email's recipient and subject: session replay blocks it, as the column's.
      className="ph-no-capture"
      onKeyDown={onKeyDown}
      onFocusCapture={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-for-you-item]')
        if (row) at.current = { id: row.dataset.forYouItem!, index: rowsOf().findIndex((r) => row.contains(r)) }
      }}
      onBlurCapture={(e) => {
        // Gone to something else on the page, not removed under it, nor into its own menu.
        const to = e.relatedTarget as HTMLElement | null
        if (to && !e.currentTarget.contains(to) && !to.closest('[role="menu"]')) at.current = null
      }}
    >
      {!all && <GroupHeading count={entries.length}>For you</GroupHeading>}
      <ul ref={box} data-for-you-box="" className="overflow-hidden rounded-xl">
        {shown.map((s) => (
          <li key={s.id} data-for-you-item={s.id}>
            {s.kind === 'pending' ? <PendingRow row={s} /> : <ColumnCompactCard entry={s} shared={shared} pickerFor={pickerFor} look="row" />}
          </li>
        ))}
        {rest > 0 && (
          <li>
            <button
              type="button"
              data-for-you-more=""
              onClick={() => (all || open ? setLimit((n) => n + PAGE) : setOpen(true))}
              className="flex h-9 w-full items-center px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
            >
              {all || open ? `Show ${Math.min(PAGE, rest)} more` : `Show all ${entries.length}`}
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}

/** A group's name over it, how many at the right. */
export function GroupHeading({ count, children }: { count?: number; children: string }) {
  return (
    <h3 data-incoming-heading="" className="flex items-baseline justify-between px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">
      {children}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
    </h3>
  )
}
