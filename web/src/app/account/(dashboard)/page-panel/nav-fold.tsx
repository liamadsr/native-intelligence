'use client'

/**
 * A list that opens and closes under its name in the wide layout's column: a
 * section's (page-panel-frame.tsx), and Mail's More inside its own.
 *
 *   Motion   height only (a grid row from 0fr to 1fr), its rows fading in one
 *            after the other and out together: all of it CSS transitions
 *            (styles/app-layout-wide.css "A list opens"), so a list pressed
 *            again halfway turns round from where it is, one drawn open on
 *            load doesn't move, and Reduce Motion turns it all off.
 *   Rows     carry `--i`, counted from 0 (foldRows).
 *   Closed   stays mounted, `inert`: out of the tab order and unread.
 *   Slide    the column scrolls only when the list would end below it, in
 *            step with the list's own height, and never past the point where
 *            the section's name is 8px from the top. The person's own scroll
 *            ends it.
 */
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'

/** Props for a list's rows, in order: `const row = foldRows()`, then `{...row()}` on each. */
export function foldRows(): () => { 'data-fold-row': ''; style: CSSProperties } {
  let i = 0
  return () => ({ 'data-fold-row': '', style: { '--i': i++ } as CSSProperties })
}

const FOLD = '[data-nav-fold]'
/** The section's name stays this far from the column's top, px. */
const NAME_TOP_PX = 8
/** The list ends this far above the column's end, clear of most of its fade, px. */
const END_PX = 12

const heightOf = (el: Element) => el.getBoundingClientRect().height

/** How tall `content` is once every list inside it has finished moving. */
function settledHeight(content: Element): number {
  let height = heightOf(content)
  for (const inner of content.querySelectorAll(FOLD)) {
    if (inner.parentElement?.closest(FOLD) === content.closest(FOLD)) height += growthOf(inner)
  }
  return height
}

/** How much taller (or shorter) a list is about to get. */
function growthOf(fold: Element): number {
  const content = fold.firstElementChild?.firstElementChild
  return (content && fold.hasAttribute('data-open') ? settledHeight(content) : 0) - heightOf(fold)
}

/** How far the column scrolls so that `section`'s list ends inside it, px; 0: it does already. */
export function slideDistance(scroller: HTMLElement, section: Element): number {
  const name = section.previousElementSibling
  const list = section.querySelector(`:scope > ${FOLD}`)
  const content = list?.firstElementChild?.firstElementChild
  if (!name || !list || !content) return 0
  let top = name.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  for (const other of scroller.querySelectorAll(`[data-nav-slot] > ${FOLD}`)) {
    if (other === list) break
    top += growthOf(other)
  }
  const end = top + heightOf(name) + settledHeight(content)
  if (end <= scroller.clientHeight) return 0
  return Math.max(0, Math.min(end + END_PX - scroller.clientHeight, top - NAME_TOP_PX))
}

/** The slide under way: one at a time, the newest. */
let stopSlide: (() => void) | null = null

function slide(fold: HTMLElement): void {
  stopSlide?.()
  const scroller = fold.closest<HTMLElement>('[data-nav-scroller]')
  const section = fold.closest('[data-nav-slot]')
  // Mail's More opening inside a list that is put away: nothing shows, nothing slides.
  if (!scroller || !section || fold.parentElement?.closest(`${FOLD}:not([data-open])`)) return
  const distance = slideDistance(scroller, section)
  if (!distance) return
  // The list's own motion is the clock, so the two never part, turned round halfway or not.
  const motion = fold.getAnimations?.().find((a) => (a as Partial<CSSTransition>).transitionProperty === 'grid-template-rows')
  if (!motion) {
    scroller.scrollTop += distance
    return
  }
  const from = scroller.scrollTop
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    scroller.removeEventListener('wheel', stop)
    scroller.removeEventListener('touchstart', stop)
    if (stopSlide === stop) stopSlide = null
  }
  const step = () => {
    if (motion.playState === 'idle') return stop()
    const done = motion.playState === 'finished'
    scroller.scrollTop = from + distance * (done ? 1 : (motion.effect?.getComputedTiming().progress ?? 0))
    if (done) stop()
    else frame = requestAnimationFrame(step)
  }
  stopSlide = stop
  scroller.addEventListener('wheel', stop, { passive: true })
  scroller.addEventListener('touchstart', stop, { passive: true })
  frame = requestAnimationFrame(step)
}

export function NavFold({ open, children }: { open: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const was = useRef(open)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    // Put away, its own slide ends with the motion it follows.
    if (open && ref.current) slide(ref.current)
  }, [open])
  return (
    <div ref={ref} data-nav-fold="" data-open={open ? '' : undefined} inert={!open}>
      <div data-nav-fold-clip="">{children}</div>
    </div>
  )
}
