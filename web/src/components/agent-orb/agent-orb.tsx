'use client'

/**
 * The agent, as its orb: a drop of blue liquid with a pair of eyes, whose
 * shape says what it is doing (./ni-orb, eight states; ./orb-state maps each
 * source to one). Under 28px it is the plain drop, without eyes.
 *
 * Use it wherever the agent itself is shown. A plain wait for something to
 * load keeps the grey balls (components/ui/loader.tsx), the logo keeps its
 * dot, and an agent given a face of its own keeps that face.
 *
 * - One moving orb in a view, and always a few words beside it: the orb is
 *   hidden from screen readers (AgentThinking is the orb with its words).
 * - Its light reaches past its square, so nothing close around it may clip.
 * - It moves only while someone is watching (useWatched, as AgentBot does).
 *   Where the window never has the focus (the talk circle), or the person
 *   talks without touching anything (voice), pass `watched`.
 *
 * What it costs, measured 2026-12-29 in a WKWebView (the desktop app's engine)
 * on an M5 Max, percent of one core, app, page and GPU process together:
 *
 *                    20px   56px   132px
 *   working, one       7     10      11     (AgentBot while it moves: 22-26)
 *   working, eight    15     28      29     (AgentBot while it moves: 106-129)
 *   resting, one       0      2       1     (still, a look round now and then)
 *   resting, eight     0      6       7
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useIsDark } from '@/hooks/use-is-dark'
import { useWatched } from '@/hooks/use-watched'
import { cn } from '@/lib/utils'
import { Orb, type OrbState } from './ni-orb'

export type { OrbState } from './ni-orb'

export interface AgentOrbProps {
  state: OrbState
  /** Of the drop itself, px. */
  size?: number
  /** The voice, 0 to 1: read each frame while listening or speaking. */
  level?: () => number
  /** Someone is watching, whatever the page's own focus says. */
  watched?: boolean
  className?: string
}

export function AgentOrb({ state, size = 20, level, watched: watchedByHost, className }: AgentOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const orbRef = useRef<Orb | null>(null)
  const watchedHere = useWatched()
  const watched = watchedByHost ?? watchedHere
  const dark = useIsDark()

  const levelRef = useRef(level)
  useLayoutEffect(() => {
    levelRef.current = level
  })

  // One orb for as long as this is mounted: what changes is set on it below,
  // so it moves from one state to the next by itself.
  const first = useRef({ state, size, dark, watched })
  useEffect(() => {
    if (!canvasRef.current) return
    const orb = new Orb(canvasRef.current, { ...first.current, level: () => levelRef.current?.() ?? 0 })
    orbRef.current = orb
    return () => {
      orbRef.current = null
      orb.remove()
    }
  }, [])

  useEffect(() => {
    const orb = orbRef.current
    if (!orb) return
    orb.state = state
    if (orb.size !== size) orb.size = size
    if (orb.dark !== dark) orb.dark = dark
  }, [state, size, dark])

  useEffect(() => {
    if (orbRef.current) orbRef.current.watched = watched
  }, [watched])

  // Nobody watching: it draws nothing by itself, so a new orb, or one whose
  // state changed, would stay blank or out of date in a window behind others.
  // One still picture of the state then. The latest `watched` is read as the
  // frame comes, so turning unwatched alone never redraws it.
  const watchedRef = useRef(watched)
  useLayoutEffect(() => {
    watchedRef.current = watched
  })
  useEffect(() => {
    if (typeof requestAnimationFrame !== 'function') return
    const frame = requestAnimationFrame(() => {
      if (!watchedRef.current) orbRef.current?.pose()
    })
    return () => cancelAnimationFrame(frame)
  }, [state, size, dark])

  return (
    <span
      aria-hidden
      data-agent-orb={state}
      className={cn('pointer-events-none relative inline-block shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <canvas ref={canvasRef} />
    </span>
  )
}

/** The agent at work on a reply, with its words. */
export function AgentThinking({ size, children = 'Thinking', className }: { size: number; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 text-sm text-muted-foreground', className)}>
      <AgentOrb state="working" size={size} />
      <span>{children}</span>
    </div>
  )
}

/** Compile the drawing ahead of an orb's first mount (a surface about to show one mid-animation). */
export function warmAgentOrb(size: number): void {
  if (typeof document === 'undefined') return
  const orb = new Orb(document.createElement('canvas'), { size, watched: false })
  orb.pose()
  orb.remove()
}
