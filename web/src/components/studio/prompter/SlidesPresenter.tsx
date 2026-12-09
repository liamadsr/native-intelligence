'use client'
// The slide deck presented while a take records, never in the picture: in the floating control's panel (the Mac app,
// content-protected) or in the Record dialog (a browser take of another window or tab). Back and Next change the page
// and put the slides on screen in the take's edit; a press on the slide puts them back on screen without changing
// page (after showing the app). The edit cuts to the app again when the person clicks or types in it (the Mac) or
// leaves this page (a browser take): record/controller.ts keeps the presses, engine/take-project.ts makes the cut.
import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  name: string
  /** Each page's picture, in order. */
  pages: string[]
  page: number
  go: (page: number) => void
  show: () => void
  /** The floating control: tighter, and the keys work anywhere in its window. */
  variant?: 'hud' | 'page'
  /** Folded: no pictures, only the slide count and Back / Next (the keys still work). */
  compact?: boolean
  /** At the end of the header row (the floating control's Hide / Show). */
  aside?: ReactNode
  className?: string
}

/** The keys that change the page (as a presentation app's): Next, Back. */
export function slideKey(key: string): 1 | -1 | 0 {
  if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || key === ' ' || key === 'Enter') return 1
  if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp' || key === 'Backspace') return -1
  return 0
}

export function SlidesPresenter({ name, pages, page, go, show, variant = 'page', compact = false, aside, className }: Props) {
  const hud = variant === 'hud'
  const last = pages.length - 1
  const current = Math.max(0, Math.min(last, page))
  const root = useRef<HTMLDivElement | null>(null)
  const step = (by: 1 | -1) => { const next = current + by; if (next >= 0 && next <= last) go(next) }

  // The control's window: the keys work wherever its focus is (a text field there has its own keys).
  useEffect(() => {
    if (!hud) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      // A focused button keeps its own Enter and Space (Stop stays Stop).
      if (target?.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return
      const by = slideKey(e.key)
      if (!by) return
      e.preventDefault()
      const next = current + by
      if (next >= 0 && next <= last) go(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hud, current, last, go])

  // The next page's picture, loaded ahead so Next is instant.
  useEffect(() => {
    const next = pages[current + 1]
    if (next) { const img = new Image(); img.src = next }
  }, [pages, current])

  return <div
    ref={root}
    tabIndex={hud ? undefined : 0}
    onKeyDown={hud ? undefined : (e) => { const by = slideKey(e.key); if (by && e.target === root.current) { e.preventDefault(); step(by) } }}
    className={cn('flex min-h-0 flex-col gap-2 text-neutral-900 outline-none dark:text-neutral-100', className)}
    aria-label={`Slides: ${name}`}
    role="group"
    data-testid="slides-presenter"
  >
    <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
      <span className="uppercase tracking-wide">Slides</span>
      <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
      <span role="status" aria-live="polite">Slide {current + 1} of {pages.length}</span>
      {aside}
    </div>
    {compact ? null : <button
      type="button"
      onClick={show}
      className={cn('relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-black/[0.04] ring-1 ring-black/10 hover:ring-2 hover:ring-emerald-500/60 dark:bg-white/[0.05] dark:ring-white/10', !hud && 'aspect-video max-h-72')}
      aria-label="Show the slides in the recording"
      title="Show the slides in the recording"
    >
      {/* Sized inline: the Studio's stylesheet reverts image sizes, which a utility class would lose to. */}
      <img src={pages[current]} alt={`Slide ${current + 1}`} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} draggable={false} />
    </button>}
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={current <= 0}
        className="h-8 rounded-full px-3 text-xs font-medium hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
        aria-label="Previous slide"
      >
        ← Back
      </button>
      <span className="flex-1" />
      {/* The next page, small, beside the one Next button (no word of its own: two "Next"s read as two buttons). */}
      {compact ? null : pages[current + 1]
        ? <img src={pages[current + 1]} alt="" title="The next slide" className="rounded-sm opacity-80 ring-1 ring-black/10 dark:ring-white/10" style={{ height: 32, width: 'auto', objectFit: 'contain' }} draggable={false} />
        : <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Last slide</span>}
      <button
        type="button"
        onClick={() => step(1)}
        disabled={current >= last}
        // In the Studio (the Record dialog) its own primary button; in the floating control, the same look in utilities.
        className={hud ? 'h-8 rounded-full bg-neutral-900 px-3.5 text-xs font-semibold text-white hover:bg-neutral-700 disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200' : 'primary disabled:opacity-40'}
        aria-label="Next slide"
      >
        Next →
      </button>
    </div>
  </div>
}
