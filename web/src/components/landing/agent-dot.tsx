'use client'

/**
 * The agent, as the orb that draws its day (hero-day.tsx): the app's own drop
 * with eyes (components/agent-orb/ni-orb.ts), a whole ball on its way to a task
 * and pleased once it is there. At the end it is the logo's own small orb, the flat
 * drawing in ni-mark.svg and ni-mark-on-dark.svg, which never has eyes.
 *
 * ITS OWN COMPONENT. It fills the box it is given and takes `state`. The
 * section moves and sizes that box and knows nothing about what is in it; the
 * line's 3D drawing and its still pictures leave it out.
 *
 * The orb is drawn at the box's own size (DOT_BOX), whatever the section then
 * scales it to, so it decides by the size on screen whether it has eyes. Its
 * code is fetched as the section nears the screen, never with the
 * page: until then, and with no scripts, it is the plain dot.
 */
import { useEffect, useRef, useState } from 'react'
import type { Orb } from '@/components/agent-orb/ni-orb'
import { DOT_BOX } from './hero-day-events'

export type AgentDotState =
  /** On its way to the next task. */
  | 'working'
  /** At a task, with its card open. */
  | 'done'
  /** The dot of the logo: here it has to fill exactly the circle it is given. */
  | 'home'

/** Eyes from this many px on screen, and none below the second: in between it keeps what it has, so they never flicker. */
const EYES_ON = 30
const EYES_OFF = 26
/** How near the screen it is when its code is fetched: as the section's drawing is (hero-day.tsx). */
const NEAR = '500px 0px'
/** How long it takes to turn into the logo's dot, ms. */
const HOME_MS = 200

const CSS = `
.ni-dot { position: relative; display: block; width: 100%; height: 100%; }
.ni-dot > * { position: absolute; transition: opacity ${HOME_MS}ms linear; }
.ni-dot-flat { inset: 0; border-radius: 50%; background: radial-gradient(circle ${(DOT_BOX * 130) / 244}px at 47.6% 45.9%, #fff 0, #f6f3ff 30%, #ab9bff 66%, #4a2ff0 100%); }
.dark .ni-dot-flat { background: radial-gradient(circle ${(DOT_BOX * 130) / 244}px at 47.6% 45.9%, #fff 0, #fbf9ff 60%, #dcd6ff 100%); }
.ni-dot-orb { left: 0; top: 0; }
.ni-dot[data-orb] .ni-dot-flat, .ni-dot:not([data-orb]) .ni-dot-orb { opacity: 0; }
`

export function AgentDot({ state }: { state: AgentDotState }) {
  const boxRef = useRef<HTMLSpanElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const orbRef = useRef<Orb | null>(null)
  const [near, setNear] = useState(false)
  const [ready, setReady] = useState(false)
  // Asked for once, at the first state that moves: a dot that is only ever the logo's makes no orb.
  const [wanted, setWanted] = useState(false)
  if (state !== 'home' && !wanted) setWanted(true)

  useEffect(() => {
    const box = boxRef.current
    if (!wanted || !box) return
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        watcher.disconnect()
        setNear(true)
      },
      { rootMargin: NEAR }
    )
    watcher.observe(box)
    return () => watcher.disconnect()
  }, [wanted])

  useEffect(() => {
    const canvas = canvasRef.current
    const box = boxRef.current
    if (!near || !canvas || !box) return
    let gone = false
    let stop = () => {}
    import('@/components/agent-orb/ni-orb').then(
      ({ Orb }) => {
        if (gone) return
        const root = document.documentElement
        const isDark = () => root.classList.contains('dark')
        const orb = new Orb(canvas, { size: DOT_BOX, state: 'resting', dark: isDark(), eyes: true, drift: 0 })
        orbRef.current = orb
        const theme = new MutationObserver(() => {
          if (orb.dark !== isDark()) orb.dark = isDark()
        })
        theme.observe(root, { attributes: true, attributeFilter: ['class'] })
        // The section grows and shrinks the box as the page scrolls: looked at
        // now and then, never each frame.
        let timer: ReturnType<typeof setTimeout> | undefined
        const onMove = () => {
          timer ??= setTimeout(() => {
            timer = undefined
            fitEyes(orb, box)
          }, 200)
        }
        onMove()
        window.addEventListener('scroll', onMove, { passive: true })
        window.addEventListener('resize', onMove)
        stop = () => {
          theme.disconnect()
          clearTimeout(timer)
          window.removeEventListener('scroll', onMove)
          window.removeEventListener('resize', onMove)
          orbRef.current = null
          orb.remove()
        }
        setReady(true)
      },
      // Not fetched: it stays the plain dot.
      () => {},
    )
    return () => {
      gone = true
      stop()
    }
  }, [near])

  useEffect(() => {
    const orb = orbRef.current
    if (!orb) return
    if (state === 'home') {
      // Drawn until it has faded, then it costs nothing.
      const timer = setTimeout(() => (orb.watched = false), HOME_MS)
      return () => clearTimeout(timer)
    }
    // Never the orb's own `working`: that one comes apart into small drops, and the end of the line would show between them.
    orb.state = state === 'done' ? 'done' : 'resting'
    orb.watched = true
    fitEyes(orb, boxRef.current)
  }, [state, ready])

  return (
    <span ref={boxRef} aria-hidden data-agent-dot={state} data-orb={(ready && state !== 'home') || undefined} className="ni-dot">
      <style>{CSS}</style>
      {near && <canvas ref={canvasRef} className="ni-dot-orb" />}
      <span className="ni-dot-flat" />
    </span>
  )
}

function fitEyes(orb: Orb, box: HTMLElement | null) {
  const shown = box?.getBoundingClientRect().width ?? 0
  if (shown >= EYES_ON) orb.eyes = true
  else if (shown > 0 && shown <= EYES_OFF) orb.eyes = false
}
