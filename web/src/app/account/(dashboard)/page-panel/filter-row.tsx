'use client'

/**
 * The filters of the wide layout's right column (Recent and Incoming), as one
 * row of plain words under its tabs: "All" first and filled by default, a
 * chosen one filled, the rest muted. It stands where the floating panels have
 * the filter's button and menu, with the same options, order and words.
 *
 *   All      nothing filtered: pressing it clears the rest.
 *   One of   the statuses (Unread; Read and Held for later at the end):
 *            pressing one takes the other's place; pressing the one that is on
 *            takes it off.
 *   Several  the types the list has, between them: each pressed one is filled,
 *            along with the status.
 *
 * Too many for the column: the row scrolls sideways (never a second line,
 * never a cut word), fading at an end with more past it, the first chosen one
 * brought into view. Its height is fixed, and what stands after the types
 * waits for them (filterOrder), so nothing moves as the list loads.
 *
 * Keys: one stop for Tab; Left, Right, Home and End move along it; Enter and
 * Space press. F, from the list, comes here (`ask` going up).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export interface FilterOption {
  key: string
  label: string
  on: boolean
  /** How many it holds, for its name and tooltip. */
  count?: number
  onPress: () => void
}

/**
 * The row's order: All, Unread, the types, then the other statuses. Those wait
 * until the list is `read`, or they would move as its types come in before
 * them; one that is on is there from the start.
 */
export function filterOrder(statuses: readonly FilterOption[], types: readonly FilterOption[], read: boolean): FilterOption[] {
  const last = statuses.slice(2)
  return [...statuses.slice(0, 2), ...types, ...(read ? last : last.filter((o) => o.on))]
}

/** How wide the fade at an end is. */
const FADE_PX = 28

/** The mask of a row with more past its left, right or both ends. */
export function filterRowMask(left: boolean, right: boolean): string | undefined {
  if (!left && !right) return undefined
  return `linear-gradient(to right, ${left ? `transparent, #000 ${FADE_PX}px` : '#000'}, ${right ? `#000 calc(100% - ${FADE_PX}px), transparent` : '#000'})`
}

/** What an empty list says is filtering it: “Unread” and “Docs”. */
export function filterWords(options: readonly FilterOption[]): string {
  const on = options.filter((o) => o.on).map((o) => `“${o.label}”`)
  return on.length < 2 ? (on[0] ?? '') : `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}`
}

export function FilterRow({ options, label, ask = 0 }: { options: readonly FilterOption[]; label: string; ask?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false })
  const [stop, setStop] = useState<string | null>(null)
  const chosen = options.filter((o) => o.on).map((o) => o.key).join('|')
  const tabStop = options.some((o) => o.key === stop) ? stop : (options.find((o) => o.on)?.key ?? options[0]?.key)

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setMore((was) => (was.left === left && was.right === right ? was : { left, right }))
  }, [])
  /** Bring a pill clear of the fades; the row alone moves, never the page. */
  const show = useCallback((pill: HTMLElement | null | undefined) => {
    const el = ref.current
    if (!el || !pill) return
    const row = el.getBoundingClientRect()
    const box = pill.getBoundingClientRect()
    if (box.left < row.left + FADE_PX) el.scrollLeft -= row.left + FADE_PX - box.left
    else if (box.right > row.right - FADE_PX) el.scrollLeft += box.right - (row.right - FADE_PX)
  }, [])

  const count = options.length
  // The first one on comes into view as the row and then its types appear;
  // from the person's first move in it, only what they press does, so the row
  // never slides from under the pointer.
  const last = useRef<string[]>([])
  const touched = useRef(false)
  const touch = () => {
    touched.current = true
  }
  useLayoutEffect(() => {
    const on = chosen.split('|')
    const key = touched.current ? on.find((k) => !last.current.includes(k)) : on[0]
    last.current = on
    if (key) show(ref.current?.querySelector<HTMLElement>(`[data-filter-option="${key}"]`))
    measure()
  }, [chosen, count, show, measure])
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [measure])

  const asked = useRef(ask)
  useEffect(() => {
    if (ask === asked.current) return
    asked.current = ask
    ref.current?.querySelector<HTMLElement>('[data-filter-option][tabindex="0"]')?.focus({ preventScroll: true })
  }, [ask])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    touch()
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const pills = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[data-filter-option]') ?? [])]
    const at = pills.indexOf(document.activeElement as HTMLButtonElement)
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? pills.length - 1 : null
    if (at < 0 || to === null) return
    e.preventDefault()
    e.stopPropagation()
    const pill = pills[Math.max(0, Math.min(pills.length - 1, to))]
    setStop(pill.dataset.filterOption ?? null)
    pill.focus({ preventScroll: true })
    show(pill)
  }

  const mask = filterRowMask(more.left, more.right)
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      data-filter-row=""
      data-inbox-filters="row"
      onScroll={measure}
      onKeyDown={onKeyDown}
      onPointerDown={touch}
      // A mouse's wheel only turns up and down: here it goes along the row.
      onWheel={(e) => {
        touch()
        if (ref.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) ref.current.scrollLeft += e.deltaY
      }}
      className="flex h-[42px] shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 scrollbar-hide-deep"
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          data-filter-option={o.key}
          aria-pressed={o.on}
          aria-label={o.count ? `${o.label}, ${o.count}` : undefined}
          title={o.count ? `${o.label} (${o.count})` : undefined}
          tabIndex={o.key === tabStop ? 0 : -1}
          onClick={() => {
            touch()
            setStop(o.key)
            o.onPress()
          }}
          className={cn(
            'inline-flex h-[30px] shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[13.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
            o.on ? 'bg-foreground/[0.08] text-foreground' : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A list its filters leave empty: which are on, and the way back. */
export function FilteredEmpty({ options, onShowAll }: { options: readonly FilterOption[]; onShowAll: () => void }) {
  return (
    <div data-filter-empty="" className="flex flex-col items-center gap-2 px-4 py-6 text-center text-xs text-muted-foreground">
      <span>Nothing here matches {filterWords(options)}.</span>
      <button
        type="button"
        onClick={onShowAll}
        className="rounded-full px-2 py-0.5 font-medium text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Show all
      </button>
    </div>
  )
}
