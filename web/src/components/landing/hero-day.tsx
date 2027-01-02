'use client'

/**
 * The agent's day: all twenty-four hours of it, as one line.
 *
 * The blue dot draws the line. It climbs through the morning, falls into the
 * night and rises into the next morning, stopping at each thing the day
 * brings: an email, a call, a thread, a doc, and then, after everyone has
 * gone home, the things the agent does on its own. At each stop a card says
 * what the workspace did about it. Then the line turns to face the page, and
 * the day was the logo all along.
 *
 * TIED TO THE SCROLL, AND THE ONLY THING ON THE SITE THAT IS (the owner's
 * decision, December 28, 2026). The section is taller than its stage, the
 * stage stays put while it passes with the section's heading over it, and how far it has passed is the time of
 * day: down moves on to the next task, up runs the day in reverse. The page
 * itself always scrolls at its own speed. Nothing holds it, snaps it or
 * listens for the wheel or a finger, so a flick goes straight past, and Skip
 * does too. The line slides along with the page and each task's text slides
 * through the card as it goes; where the scroll stops, the day stops. The
 * height is plain CSS, so nothing below jumps when the 3D code arrives.
 *
 * THREE PARTS, SO MOST OF IT NEVER LOADS EARLY. The day and its timing are
 * hero-day-events.ts; the drawing, and with it the 3D library, is
 * hero-day-scene.ts, fetched as the section nears the screen; the dot is
 * agent-dot.tsx. Until the drawing is ready the stage shows a still picture
 * of the finished day, in the page's theme (public/screens/hero-day-*.webp,
 * taken of the drawing itself by scripts/shoot-hero-day.ts).
 *
 * BY HAND, for a visitor who asked for reduced motion and on a phone held
 * sideways: the finished day, whole, at a normal height, with two arrows that
 * open one task at a time. A browser without 3D or scripts keeps the still
 * picture, and a screen reader gets the list of tasks either way.
 *
 * It costs nothing while nothing moves: a frame is drawn when the scroll,
 * the mouse, the size or the theme changes, and only near the screen.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { AgentDot, type AgentDotState } from './agent-dot'
import { DOT_BOX, END, EVENTS, FLOOR_HOURS, LEAD, LOGO, STEPS, clamp, momentAt, stepsTo, taskAt, type DayEvent } from './hero-day-events'
// Its type only: the code is fetched on demand below, and the 3D library with it.
import type { DayScene } from './hero-day-scene'
import STILL from './hero-day-still.json'
import { MOVE_CSS } from './motion'
import { mediaMatches, subscribeMedia } from '@/lib/media-query'

/** Who gets the day by hand: reduced motion, and a screen too short to hold the stage. */
const BY_HAND = '(prefers-reduced-motion: reduce), (max-height: 520px)'
/** How near the screen the section is when the 3D code is fetched. */
const NEAR = '500px 0px'
/** How quickly the drawing follows the scroll (which only takes the steps out of a mouse wheel), and turns with the mouse (per second). */
const FOLLOW = 16
const LOOK = 6
/** A frame slower than this many milliseconds is a slow one, and this many of them in a row soften the picture. */
const SLOW_MS = 21
const SLOW_FRAMES = 14
/** Where Skip goes. */
const AFTER = 'after-the-day'

/** No 3D at all: the picture alone, at its own height. */
const flat = (root: string) => `
${root} { height: auto; }
${root} .ni-day-pin { position: relative; top: auto; height: auto; }
${root} .ni-day-stage { flex: none; height: auto; aspect-ratio: var(--shape); }
${root} :is(.ni-day-live, .ni-day-corner) { display: none; }
${root} .ni-day-still { opacity: 1; }
${root} .ni-day-words { display: block; }`

const CSS = `
.ni-day { --bar: 3.5rem; container-type: inline-size; position: relative; --tall: min(880px, 100svh - var(--bar)); --step: clamp(220px, 30svh, 300px); height: calc(var(--tall) + var(--step) * ${STEPS}); --shape: ${STILL.phone.width} / ${STILL.phone.height}; }
.ni-day-pin { position: sticky; top: calc(var(--bar) + (100svh - var(--bar) - var(--tall)) / 2); height: var(--tall); display: flex; flex-direction: column; }
.ni-day-intro { flex: none; padding: 16px 24px 8px; }
.ni-day-stage { position: relative; flex: 1; min-height: 0; }
.ni-day-stage > *, .ni-day-live > * { position: absolute; }
.ni-day-view, .ni-day-live, .ni-day-canvas { inset: 0; width: 100%; height: 100%; }
.ni-day-canvas { position: absolute; display: block; }
.ni-day-live { pointer-events: none; }
.ni-day-view, .ni-day-live, .ni-day-still { transition: opacity .4s ${MOVE_CSS}; }
.ni-day:not([data-live]) :is(.ni-day-view, .ni-day-live), .ni-day[data-live] .ni-day-still { opacity: 0; }
.ni-day-live > :not(.ni-day-clock), .ni-day-stops > li { left: 0; top: 0; }
.ni-day-clock { left: 16px; bottom: 18px; font-size: 44px; line-height: 1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.ni-day-dot { width: ${DOT_BOX}px; height: ${DOT_BOX}px; }
.ni-day-stops > li { position: absolute; }
.ni-day-stop { display: grid; justify-items: center; gap: 5px; padding: 4px; border-radius: 12px; font-size: 12px; line-height: 14px; font-variant-numeric: tabular-nums; color: hsl(var(--muted-foreground)); transition: opacity .2s; will-change: transform; pointer-events: auto; cursor: pointer; }
.ni-day:not([data-live]) .ni-day-stop { pointer-events: none !important; }
.ni-day :is(.ni-day-stage, .ni-day-stop, .ni-day-corner > *):focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.dark .ni-day :is(.ni-day-stage, .ni-day-stop, .ni-day-corner > *):focus-visible { outline-color: #60a5fa; }
.ni-day-disc { display: grid; place-items: center; flex: none; width: 30px; height: 30px; border-radius: 99px; border: 1px solid hsl(var(--foreground) / .14); background: hsl(var(--background)); color: inherit; transition: background .15s, color .15s, border-color .15s, scale .2s ${MOVE_CSS}; }
.ni-day-stop[data-on] { color: hsl(var(--foreground)); }
.ni-day-when { transition: opacity .15s; }
.ni-day-stop[data-tight] .ni-day-when { opacity: 0; }
.ni-day-stop[data-now] { position: relative; z-index: 1; }
.ni-day-stop[data-now] .ni-day-disc { background: hsl(var(--foreground)); color: hsl(var(--background)); border-color: hsl(var(--foreground)); scale: 1.12; }
.ni-day-hour { font-size: 12px; line-height: 16px; color: hsl(var(--muted-foreground)); font-variant-numeric: tabular-nums; }
.ni-day-hours { display: none; }
.ni-day-card { width: min(318px, 100% - 28px); border: 1px solid hsl(var(--foreground) / .14); border-radius: 18px; background: hsl(var(--card)); box-shadow: 0 2px 5px -1px rgb(0 0 0 / .03), 0 12px 28px -8px rgb(0 0 0 / .09), 0 32px 60px -20px rgb(0 0 0 / .12); text-align: left; opacity: 0; overflow: hidden; contain: layout paint style; will-change: transform; }
.ni-day-pane { position: absolute; left: 0; top: 0; width: 100%; padding: 13px 16px 12px; will-change: transform; }
.dark .ni-day-card { box-shadow: 0 2px 5px -1px rgb(0 0 0 / .3), 0 18px 40px -10px rgb(0 0 0 / .5); }
.ni-day-still { left: 0; right: 0; top: 50%; translate: 0 -50%; aspect-ratio: var(--shape); }
.ni-day-still > * { position: absolute; }
.ni-day-still img { inset: 0; width: 100%; height: 100%; }
.ni-day-still .ni-day-stop { display: none; left: var(--wx); top: var(--wy); translate: -50% -50%; color: hsl(var(--foreground)); }
.ni-day-still .ni-day-hour { display: none; left: var(--wx); top: var(--wy); translate: -50% 0; opacity: .8; }
.ni-day-still .ni-day-dot { left: var(--px); top: var(--py); width: var(--ps); height: auto; aspect-ratio: 1; translate: -50% -50%; }
.ni-day-corner { right: 16px; bottom: 16px; z-index: 1; display: flex; gap: 8px; }
.ni-day-corner > * { display: grid; place-items: center; min-width: 44px; height: 44px; border: 1px solid hsl(var(--foreground) / .14); border-radius: 99px; background: hsl(var(--background)); font-size: 14px; color: hsl(var(--muted-foreground)); transition: color .2s, opacity .25s, visibility .25s; }
.ni-day-corner > :hover { color: hsl(var(--foreground)); }
.ni-day-skip { padding: 0 18px; }
.ni-day-skip[data-gone] { opacity: 0; visibility: hidden; }
.ni-day-corner > button, .ni-day-words { display: none; }
.ni-day-after { position: absolute; bottom: 0; scroll-margin-top: var(--bar); }
@media (min-width: 688px) {
  .ni-day { --shape: ${STILL.wide.width} / ${STILL.wide.height}; }
  .ni-day-clock { left: 29%; bottom: 25%; translate: -50% 0; font-size: clamp(40px, 6vw, 68px); }
  .ni-day-hours { display: contents; }
  .ni-day-stop .ni-day-disc { width: 34px; height: 34px; }
  .ni-day-still .ni-day-hour { display: block; }
  .ni-day-still .ni-day-dot { left: var(--wx); top: var(--wy); width: var(--ws); }
}
/* A low screen: the clock keeps clear of the line, which has less room. */
@media (max-width: 687px) and (max-height: 640px) { .ni-day-clock { bottom: 12px; font-size: 26px; } }
@media (min-width: 688px) and (max-height: 760px) { .ni-day-clock { left: 33%; bottom: 20%; font-size: 40px; } }
@container (min-width: 860px) { .ni-day-still .ni-day-stop { display: grid; } }
@media (min-width: 1024px) { .ni-day { --bar: 0rem; } }
@media ${BY_HAND} {
  .ni-day { --tall: clamp(480px, 62vw, 720px); height: auto; }
  .ni-day-pin { position: relative; top: auto; height: auto; }
  .ni-day-stage { flex: none; height: var(--tall); }
  .ni-day-corner > .ni-day-skip { display: none; }
  .ni-day-corner > button { display: grid; }
}
@media (max-width: 687px) and (prefers-reduced-motion: reduce) { .ni-day { --tall: 560px; } }
@media (prefers-reduced-motion: reduce) { .ni-day * { animation: none !important; transition: none !important; } }
${flat('.ni-day[data-flat]')}
`

type Spot = { x: number; y: number }
/** A place in the wide still picture as CSS. The phone's has only the dot. */
const spot = ({ x, y }: Spot) => ({ '--wx': `${x}%`, '--wy': `${y}%` }) as React.CSSProperties
const DOT_SPOT = {
  ...spot(STILL.wide.dot),
  '--ws': `${STILL.wide.dot.size}%`,
  '--px': `${STILL.phone.dot.x}%`,
  '--py': `${STILL.phone.dot.y}%`,
  '--ps': `${STILL.phone.dot.size}%`,
} as React.CSSProperties

/** "7:50 AM" as the small print under an icon: the icons stand too close for more, and the clock and the card say which half of the day. */
const hourOnly = (time: string) => time.replace(/ [AP]M$/, '')

/** Whose moment it is and what it was: "Hair salon: it texted you". */
const whose = ({ business, label }: DayEvent) => `${business}: ${label}`

/** A task in one breath, for a screen reader. */
const inWords = (event: DayEvent) => `${event.time}, ${whose(event)}. ${event.did}. ${event.result.join('. ')}`

/** The finished day: a picture of the line in the page's theme, with the icons and the dot laid over it. */
function StillDay() {
  return (
    <div aria-hidden className="ni-day-still">
      {(['light', 'dark'] as const).map((shade) => (
        // Only the one of the page's theme is drawn, so only it is fetched, and not before the section is near.
        <picture key={shade} className={shade === 'dark' ? 'inset-0 hidden dark:block' : 'inset-0 dark:hidden'}>
          <source media="(max-width: 687px)" srcSet={`/screens/hero-day-phone-${shade}.webp`} />
          <img src={`/screens/hero-day-wide-${shade}.webp`} alt="" width={STILL.wide.width} height={STILL.wide.height} loading="lazy" decoding="async" className="absolute" />
        </picture>
      ))}
      {FLOOR_HOURS.map((hour, i) => (
        <span key={i} className="ni-day-hour" style={spot(STILL.wide.hours[i])}>
          {hour}
        </span>
      ))}
      <span className="ni-day-dot" style={DOT_SPOT}>
        <AgentDot state="home" />
      </span>
      {EVENTS.map((event, i) => (
        <span key={event.time} className="ni-day-stop" style={spot(STILL.wide.stops[i])}>
          <span className="ni-day-disc">
            <event.icon className="h-[15px] w-[15px]" strokeWidth={1.75} />
          </span>
          <span className="ni-day-when">{hourOnly(event.time)}</span>
        </span>
      ))}
    </div>
  )
}

/** Whether this browser has 3D at all. Free to ask, so it is asked at once. */
const has3D = () => typeof window.WebGL2RenderingContext === 'function'

/** Whether it can also start it, on a graphics card: asked before the 3D code is fetched for nothing. */
function starts3D(): boolean {
  const context = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  return context !== null
}

interface View {
  /** The task the dot is nearest to; -1 for none. */
  task: number
  dot: AgentDotState
  /** The logo is showing, so there is nothing left to skip. */
  over: boolean
}
const FIRST: View = { task: -1, dot: 'working', over: false }

/** `intro` is the section's heading: it holds with the stage, so it is on screen for the whole day. */
export function HeroDay({ intro }: { intro?: React.ReactNode }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const clockRef = useRef<HTMLSpanElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const dotRef = useRef<HTMLSpanElement>(null)
  const stopRefs = useRef<(HTMLButtonElement | null)[]>([])
  const hourRefs = useRef<(HTMLSpanElement | null)[]>([])
  /** By hand, the task that is open; -1 for the whole day. */
  const chosenRef = useRef(-1)
  const redrawRef = useRef<(() => void) | null>(null)

  /** The browser can't draw it. */
  const [failed, setFailed] = useState(false)
  /** The drawing is up, so the still picture can go. */
  const [live, setLive] = useState(false)
  const [view, setView] = useState<View>(FIRST)
  /** What the arrows last opened, said aloud by a screen reader. */
  const [said, setSaid] = useState('')

  /** The place on screen where the stage holds, and how many pixels a step is. Measured when the size changes, not while scrolling. */
  const sizeRef = useRef({ pin: 0, step: 1 })
  /** Where the page is in the day, in steps from the first sunrise. The first task is right there as the stage comes to rest. */
  const read = useCallback(() => {
    const { pin, step } = sizeRef.current
    return clamp(LEAD + (pin - (trackRef.current?.getBoundingClientRect().top ?? 0)) / step, 0, LEAD + STEPS)
  }, [])

  /** Goes to a place in the day. By hand it opens there; otherwise the page scrolls to it, and the scroll does the rest. */
  const goTo = useCallback(
    (place: number) => {
      if (mediaMatches(BY_HAND)) {
        // The place after the last stop, and the stop that is already open, are the whole day again.
        chosenRef.current = place - 1 === chosenRef.current || place === LOGO ? -1 : place - 1
        redrawRef.current?.()
        return
      }
      const { pin, step } = sizeRef.current
      const top = trackRef.current?.getBoundingClientRect().top ?? 0
      window.scrollBy({ top: top - pin + stepsTo(place) * step, behavior: 'smooth' })
    },
    []
  )
  const goBy = (by: 1 | -1) => {
    let place: number
    // By hand the arrows go round: the whole day, its eleven tasks, the whole day again.
    if (mediaMatches(BY_HAND)) place = (chosenRef.current + 1 + by + LOGO) % LOGO || LOGO
    else place = clamp(Math.round(momentAt(read()).place) + by, 1, LOGO)
    goTo(place)
    setSaid(place === LOGO ? 'The whole day' : inWords(EVENTS[place - 1]))
  }

  useEffect(() => {
    const track = trackRef.current
    const pinned = pinRef.current
    const stage = stageRef.current
    if (failed || !track || !pinned || !stage) return
    if (!has3D()) return setFailed(true)

    let scene: DayScene | null = null
    let asked = false
    let gone = false
    let near = false
    let frame = 0
    let last = 0
    let slow = 0
    let shown = FIRST
    let byHand = mediaMatches(BY_HAND)
    let steps = 0
    const pointer = { x: 0, y: 0 }
    const look = { x: 0, y: 0 }

    const draw = () => {
      if (!scene) return
      const chosen = chosenRef.current
      const finished = byHand && chosen < 0
      const moment = finished ? { hour: END, place: 0, home: 0 } : byHand ? { hour: EVENTS[chosen].hour, place: chosen + 1, home: 0 } : momentAt(steps)
      const task = finished ? -1 : taskAt(moment)
      const dot = finished || moment.home > 0.98 ? 'home' : task >= 0 && Math.abs(moment.place - task - 1) < 0.25 ? 'done' : 'working'
      const over = moment.place > LOGO - 0.7
      if (task !== shown.task || dot !== shown.dot || over !== shown.over) setView((shown = { task, dot, over }))
      scene.draw({ ...moment, task, finished, pointer: look, dark: document.documentElement.classList.contains('dark') })
    }
    const step = (now: number) => {
      frame = 0
      const took = now - last
      const dt = clamp(took / 1000, 0.001, 0.25)
      last = now
      const goal = read()
      steps += (goal - steps) * (1 - Math.exp(-dt * FOLLOW))
      const turn = 1 - Math.exp(-dt * LOOK)
      look.x += (pointer.x - look.x) * turn
      look.y += (pointer.y - look.y) * turn
      const still = Math.abs(goal - steps) < 0.0006 && Math.abs(pointer.x - look.x) + Math.abs(pointer.y - look.y) < 0.002
      if (still) {
        steps = goal
        look.x = pointer.x
        look.y = pointer.y
      }
      draw()
      // A computer that can't keep up gets a slightly softer picture, never a slower one.
      slow = took > SLOW_MS && took < 200 ? slow + 1 : Math.max(0, slow - 0.5)
      if (slow > SLOW_FRAMES) {
        scene?.soften()
        slow = 0
      }
      if (!still) wake()
    }
    const wake = () => {
      if (frame || !scene || !near) return
      const now = performance.now()
      // After a rest, the first step is one frame long.
      if (now - last > 50) last = now - 16
      frame = requestAnimationFrame(step)
    }

    const onScroll = () => {
      // Past either end of the day there is nothing to draw.
      if (read() !== steps) wake()
    }
    const onSize = () => {
      sizeRef.current = { pin: parseFloat(getComputedStyle(pinned).top) || 0, step: Math.max(1, (track.offsetHeight - pinned.offsetHeight) / STEPS) }
      scene?.resize()
      // A resize (or a turned phone) moves the page under the day: go straight to where it now is.
      steps = read()
      draw()
    }
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || byHand) return
      const box = stage.getBoundingClientRect()
      pointer.x = ((event.clientX - box.left) / box.width) * 2 - 1
      pointer.y = ((event.clientY - box.top) / box.height) * 2 - 1
      wake()
    }
    const onPointerLeave = () => {
      pointer.x = pointer.y = 0
      wake()
    }

    const onByHand = () => {
      byHand = mediaMatches(BY_HAND)
      chosenRef.current = -1
      pointer.x = pointer.y = look.x = look.y = 0
      onSize()
    }

    const load = async () => {
      asked = true
      try {
        if (!starts3D()) return setFailed(true)
        const { createDayScene } = await import('./hero-day-scene')
        if (gone) return
        const [view, clock, card, dot] = [viewRef.current, clockRef.current, cardRef.current, dotRef.current]
        if (!view || !clock || !card || !dot) return
        const panes = Array.from(card.children).filter((pane) => pane instanceof HTMLElement)
        const present = <T,>(element: T | null): element is T => element !== null
        scene = createDayScene(
          { stage: view, clock, card, panes, dot, stops: stopRefs.current.filter(present), hours: hourRefs.current.filter(present) },
          {
            onLost: () => setLive(false),
            onRestored: () => {
              draw()
              setLive(true)
            },
          }
        )
        onSize()
        setLive(true)
      } catch (error) {
        if (gone) return
        console.warn('[hero-day] no 3D here, keeping the still picture:', error)
        setFailed(true)
      }
    }

    const setNear = (now: boolean) => {
      if (now === near) return
      near = now
      if (near) {
        window.addEventListener('scroll', onScroll, { passive: true })
        if (!asked) void load()
        onScroll()
      } else {
        window.removeEventListener('scroll', onScroll)
        cancelAnimationFrame(frame)
        frame = 0
        // Off screen, where the day will be when it is next seen.
        steps = read()
        draw()
      }
    }
    const nearby = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), { rootMargin: NEAR })
    nearby.observe(track)
    redrawRef.current = draw
    const stopListening = subscribeMedia(BY_HAND, onByHand)
    const size = new ResizeObserver(onSize)
    size.observe(stage)
    size.observe(track)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    stage.addEventListener('pointermove', onPointer)
    stage.addEventListener('pointerleave', onPointerLeave)

    return () => {
      gone = true
      redrawRef.current = null
      stopListening()
      nearby.disconnect()
      size.disconnect()
      theme.disconnect()
      stage.removeEventListener('pointermove', onPointer)
      stage.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
      scene?.dispose()
      setLive(false)
    }
  }, [failed, read])

  const onKeyDown = (event: React.KeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!by || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    goBy(by)
  }

  return (
    <div ref={trackRef} className="ni-day -mx-6 text-foreground min-[688px]:mx-0" data-live={live || undefined} data-flat={failed || undefined}>
      <style>{CSS}</style>
      <noscript>
        <style>{flat('.ni-day')}</style>
      </noscript>

      <div ref={pinRef} className="ni-day-pin">
      {intro && <div className="ni-day-intro">{intro}</div>}
      {/* One tab stop: the arrow keys step through the day from here, and Space
          and Page Down still scroll the page. */}
      <div
        ref={stageRef}
        className="ni-day-stage"
        role="group"
        aria-label="One day of the agent’s work. Left and right arrow keys step through it."
        tabIndex={failed ? undefined : 0}
        onKeyDown={onKeyDown}
      >
        <div ref={viewRef} className="ni-day-view" />
        <StillDay />

        <div className="ni-day-live">
          <div className="ni-day-hours" aria-hidden>
            {FLOOR_HOURS.map((hour, i) => (
              <span
                key={i}
                ref={(element) => {
                  hourRefs.current[i] = element
                }}
                className="ni-day-hour absolute left-0 top-0"
              >
                {hour}
              </span>
            ))}
          </div>
          <span ref={dotRef} className="ni-day-dot">
            <AgentDot state={view.dot} />
          </span>
          <span ref={clockRef} aria-hidden className="ni-day-clock font-heading font-light" />

          {/* The day itself: each stop is a button that goes to it, and its
              name is the whole task, so a screen reader has every word
              whether or not its card is open. */}
          <ol className="ni-day-stops">
            {EVENTS.map((event, i) => (
              <li key={event.time}>
                <button
                  ref={(element) => {
                    stopRefs.current[i] = element
                  }}
                  type="button"
                  className="ni-day-stop"
                  tabIndex={-1}
                  aria-current={i === view.task ? 'step' : undefined}
                  aria-label={inWords(event)}
                  onClick={() => goTo(i + 1)}
                >
                  <span className="ni-day-disc">
                    <event.icon className="h-[15px] w-[15px]" strokeWidth={1.75} />
                  </span>
                  <span className="ni-day-when">{hourOnly(event.time)}</span>
                </button>
              </li>
            ))}
          </ol>

          <div ref={cardRef} aria-hidden className="ni-day-card">
            {EVENTS.map((event) => (
              <div key={event.time} className="ni-day-pane">
                <div className="flex items-center gap-2.5 text-sm/5 font-medium">
                  <span className="ni-day-disc !h-[26px] !w-[26px]">
                    <event.icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="flex-1">{event.did}</span>
                  <Check className="h-4 w-4 text-[#2563eb] dark:text-[#60a5fa]" strokeWidth={1.75} />
                </div>
                <div className="mt-[9px] grid gap-[3px] text-[13px]/[19px]">
                  {event.result.map((line, i) => (
                    <p key={line} className={i === 0 ? 'text-foreground' : 'text-muted-foreground'}>
                      {line}
                    </p>
                  ))}
                </div>
                <p className="mt-2.5 flex gap-2 border-t border-foreground/[0.08] pt-[9px] text-xs/4 tabular-nums text-muted-foreground">
                  <span className="whitespace-nowrap">{event.time}</span>
                  <span>{whose(event)}</span>
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="ni-day-corner">
          <a href={`#${AFTER}`} className="ni-day-skip" aria-label="Skip past the day" data-gone={view.over || undefined}>
            Skip
          </a>
          <button type="button" aria-label="Previous task" onClick={() => goBy(-1)}>
            <ChevronLeft aria-hidden className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
          <button type="button" aria-label="Next task" onClick={() => goBy(1)}>
            <ChevronRight aria-hidden className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
        </div>
        <p aria-live="polite" className="sr-only">
          {said}
        </p>
        <ol className="ni-day-words sr-only">
          {EVENTS.map((event) => (
            <li key={event.time}>{inWords(event)}</li>
          ))}
        </ol>
      </div>
      </div>
      <span id={AFTER} tabIndex={-1} className="ni-day-after" />
    </div>
  )
}
