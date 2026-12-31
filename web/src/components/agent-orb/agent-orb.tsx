'use client'

/**
 * The agent, as its orb: a drop of liquid with a pair of eyes, whose
 * shape says what it is doing (./ni-orb, eight states; ./orb-state maps each
 * source to one). Under 28px it is the plain drop, without eyes.
 *
 * Use it wherever the agent itself is shown. A plain wait for something to
 * load keeps the grey balls (components/ui/loader.tsx), and the logo keeps its
 * dot.
 *
 * - One moving orb in a view, and always a few words beside it: the orb is
 *   hidden from screen readers (AgentThinking is the orb with its words).
 * - Its light reaches past its square, by 0.3 of its size on each side, so
 *   nothing close around it may clip.
 * - It is alive wherever it can be seen, in a window behind others too: it stops
 *   off screen, in a hidden tab and with Reduce Motion (./ni-orb).
 *   Where it is mounted but its surface is closed, pass `watched={false}`.
 *
 * - It has the look its person picked (lib/agent-orb/orb-look.ts). The website
 *   passes `look={DEFAULT_ORB_LOOK}`: white for everyone, signed in or not.
 *
 * What it costs while it shows, measured 2026-12-30 in Chrome on an M5 Max at
 * two pixels a point, percent of one core, page, browser and GPU process
 * together. An iPhone's battery isn't in it:
 *
 *                    20px   40px   56px   112px
 *   resting, one       7     10     13      13     (20 pictures a second at 20px, else about 35)
 *   resting, eight    19
 *   working, one      12     15             20     (30 a second at 20px, else 60)
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useIsDark } from '@/hooks/use-is-dark'
import type { OrbLook } from '@/lib/agent-orb/orb-look'
import { useOrbLook } from '@/lib/agent-orb/orb-look-store'
import { cn } from '@/lib/utils'
import { Orb, type OrbState } from './ni-orb'

export type { OrbState } from './ni-orb'

export interface AgentOrbProps {
  state: OrbState
  /** Of the drop itself, px. */
  size?: number
  /** The voice, 0 to 1: read each frame while listening or speaking. */
  level?: () => number
  /** false: nobody can see it although it is on the page. It draws one picture and stops. */
  watched?: boolean
  /** A color and a hat of its own. Left out: what the person picked for their agent. */
  look?: Readonly<OrbLook>
  /** Count up to make it hop. */
  pokes?: number
  className?: string
}

export function AgentOrb({ state, size = 20, level, watched = true, look: own, pokes = 0, className }: AgentOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const orbRef = useRef<Orb | null>(null)
  const dark = useIsDark()
  const saved = useOrbLook()
  const { color, hat, wear } = own ?? saved

  const levelRef = useRef(level)
  useLayoutEffect(() => {
    levelRef.current = level
  })

  // One orb for as long as this is mounted: what changes is set on it below,
  // so it moves from one state to the next by itself.
  const first = useRef({ state, size, dark, watched, look: { color, hat, wear } })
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
    if (orbRef.current) orbRef.current.look = { color, hat, wear }
  }, [color, hat, wear])

  useEffect(() => {
    if (pokes) orbRef.current?.poke()
  }, [pokes])

  useEffect(() => {
    if (orbRef.current) orbRef.current.watched = watched
  }, [watched])

  // Nobody watching: it draws nothing by itself, so a new orb, or one whose
  // state changed, would stay blank or out of date as its surface opens.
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
  }, [state, size, dark, color, hat, wear])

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
