'use client'

/**
 * The agent's face (Liam, 2026-10-23: back to `bot-avatars`' own shapes, "the
 * out-of-the-box shapes", after the custom looks and the birds): one bot in
 * the look the person picked (lib/bots/agent-look.ts, kept on their account;
 * by default Liam's own: a peach flower in shades), in the material they picked (the package's plush `fabric` until then). The computer card's row
 * (side-panels.tsx, where a click on it opens the look's editor) and the voice
 * bird (the easter egg, birds/easter-egg-bird.tsx) wear it, so the agent has
 * one face wherever one shows; everywhere else an agent is the AgentIcon mark.
 *
 * `bot-avatars` (https://libraries.dev/bots, 0.2.2, read before it went in:
 * no install scripts, no dependencies, react its only import, no network or
 * storage) draws it on a canvas, every frame while it moves, and in the
 * desktop app's WebKit one moving bot costs about a third of a core (measured
 * 10-23 in a WKWebView: 31-40% of one core across its five shadings, the GPU
 * process half of it; paused, nothing over an empty page). So it moves in
 * bursts of `burstMs` and otherwise holds still in its state's rest pose, a
 * drawn frame that costs nothing:
 *   - when its state changes (going to work, and back: the package
 *     cross-animates it), when it appears or the person comes back to the
 *     window while it works, and on `nudge` (the voice bird's hops);
 *   - only while someone is watching (useWatched: `active`, the page visible,
 *     the window focused, input lately), and never under reduced motion (no
 *     timer then either). The package also stops it off screen.
 * Idle, the package never animates it: its idle motion swings the head about,
 * and stopping it snaps the head back to the front from wherever it was. What
 * it does then is ours, drawn held frame by held frame (the package's `pose`):
 *   - It looks around by itself: soon after it appears (or the person comes
 *     back, or picks it another look), then every GLANCE_EVERY_MS or so, it
 *     glances off somewhere (glanceAway), holds it a moment, and looks back.
 *     The head is eased there, a frame at most every GLANCE_FRAME_MS (about 30
 *     a second), so a glance is a few dozen frames and nothing between. After
 *     GLANCE_LIMIT of them without a click, a key or a scroll (about five
 *     minutes) they stop, till the next one.
 *   - It reacts to a click on it: a hop with a full turn, the package's own
 *     jump, run here on its motion engine (BotAvatarSim) so it sets off from
 *     the way the head was turned and lands facing forward. It plays to its
 *     end even when the click opens something over the bot (the side panel's
 *     bot opens its editor, and rests then).
 * It does not follow the mouse (Liam, 2026-12-16: "I don't love how it looks
 * when it follows the mouse ... make it look around by itself once in a
 * while"; it did from 10-23). The package would, for a pointer near it while
 * it animates, so its `interactive` is off. In an idle burst (after work, the
 * voice bird's hops) its own turns and jumps are off too (`turn`, `jumpEvery`
 * 0), so one doesn't end mid-turn or mid-air; its nod up or down has no such
 * prop, so the head can still settle by a few degrees as a burst ends.
 * When the agent starts something its state turns to working, and the burst
 * that change starts is the package's hops.
 *
 * Its motion is all bounded by events (a state change, a click, a glance), so
 * by default it isn't stopped after a minute without input (the rule for
 * things that move all the time): it keeps looking round while the person
 * reads. It still stops when the page is hidden or the window loses the focus.
 * Its canvas spills past its box (1.5×, for hops and fur) but never takes the
 * pointer: the box does, so a click lands only on the bot's own square.
 *
 * Sharp (Liam: "why does it look kind of pixelated"): the package shades a
 * body through a texture of 64, 96 or 128 px by how many device pixels it is
 * wide (`botAvatarTier`: past 224 for 128), stretched over the body, so a
 * 56px bot on a 2× screen got 96 and soft fur. It is drawn SUPERSAMPLE times
 * its box and scaled down: the top texture and twice the pixels, the
 * browser's downscale smoothing the edges. Measured 10-23 in a WKWebView at
 * about the same cost per frame (13.5% → 14.9% of a core turning its head 15
 * times a second, 38.4% → 36.8% fully moving): the frame's cost is the
 * package's work, not its pixels.
 *
 * Outside the app's window (Talk anywhere's circle, a panel that never has
 * the focus), the host says it's watched (`watched`), in place of the page's
 * own focus.
 *
 * The renderer is fetched the first time a bot mounts (lazyComponent), its box
 * held empty till then. Decorative: the agent's name stands beside it.
 */
import { memo, useEffect, useRef, useState } from 'react'
import type { BotAvatarSim, BotAvatarState } from 'bot-avatars'
import { cn } from '@/lib/utils'
import { useWatched } from '@/hooks/use-watched'
import { lazyComponent } from '@/lib/lazy-component'
import { useAgentLook } from '@/lib/bots/agent-look-store'
import type { AgentLook } from '@/lib/bots/agent-look'
import { prefersReducedMotion } from '@/lib/media-query'

/** The package's motion engine, there once the renderer is (a click on a bot comes after both). */
let Sim: typeof BotAvatarSim | null = null

const BotAvatar = lazyComponent(() =>
  import('bot-avatars').then((m) => {
    Sim = m.BotAvatarSim
    return m.BotAvatar
  }),
)

/** Fetch the renderer ahead of a bot's first mount (a surface about to show one mid-animation). */
export function preloadAgentBot(): void {
  BotAvatar.preload()
}

/** How long a burst lasts by default, ms: long enough for a state's cross-animation and a few of the working hops. */
export const AGENT_BOT_MOVE_MS = 4000

/** How long a click's hop lasts, ms: the package's crouch, jump, full turn and landing (in its engine: still by 1.5 s). */
export const HOP_MS = 1600
/** The engine's seed for a hop: with it the engine's own breathing is within half a pixel of rest as the hop starts and as it ends. */
const HOP_SEED = 0.045
/** A click sooner than this into a hop leaves it be: it is still in the air. */
const HOP_AGAIN_MS = 1000

/**
 * Held still, not glancing: facing forward. Only the yaw: each state keeps
 * its own rest pitch and roll, which the package fills in.
 */
const REST_POSE = { yaw: 0 }
/** Each state's rest pitch, radians (the package's `restPose`, pinned by the test): glances and hops turn the head from there. */
export const REST_PITCH: Record<BotAvatarState, number> = { default: 0, working: (5 * Math.PI) / 180, sleeping: (-16 * Math.PI) / 180 }

/** How much bigger than its box it is drawn (then scaled down): past 224 device px at 56px on a 2× screen, for the top texture. */
const SUPERSAMPLE = 2.05

/** The time between two frames of a glance, ms (about 30 a second): each is a whole redraw. */
export const GLANCE_FRAME_MS = 33
/** How quickly the head turns, ms (an exponential ease's time constant: there in about half a second, an unhurried look). */
const GLANCE_EASE_MS = 110
/** Close enough to stop drawing, radians. */
const GLANCE_SETTLED = 0.004
/** The wait before the first glance, ms. */
export const GLANCE_FIRST_MS = 800
/** The wait between glances, ms: GLANCE_EVERY_MS plus up to GLANCE_SPREAD_MS. */
export const GLANCE_EVERY_MS = 7000
export const GLANCE_SPREAD_MS = 8000
/** How long it holds a glance before it looks back, ms: GLANCE_HOLD_MS plus up to as much again. */
export const GLANCE_HOLD_MS = 900
/** Glances in a row without any input before they stop (about five minutes). */
export const GLANCE_LIMIT = 25
/** How far it turns at most, radians (yaw to the sides, pitch up and down). */
const GAZE_YAW = 0.6
const GAZE_PITCH = 0.35
/** The input that keeps the glances coming. Not the mouse moving: nothing here listens to that. */
const INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel'] as const

export interface Gaze {
  yaw: number
  pitch: number
}

const FORWARD: Gaze = { yaw: 0, pitch: 0 }

/** Where an idle glance goes: off to one side by 0.3 to 0.6 rad, and a little up or down. */
export function glanceAway(random: () => number = Math.random): Gaze {
  const side = random() < 0.5 ? -1 : 1
  return { yaw: side * GAZE_YAW * (0.5 + random() * 0.5), pitch: (random() - 0.5) * GAZE_PITCH }
}

/** The head's step from `from` toward `to` over `ms`: eased, and exactly there once within GLANCE_SETTLED. */
export function easeGaze(from: Gaze, to: Gaze, ms = GLANCE_FRAME_MS): Gaze {
  const k = 1 - Math.exp(-ms / GLANCE_EASE_MS)
  const next = { yaw: from.yaw + (to.yaw - from.yaw) * k, pitch: from.pitch + (to.pitch - from.pitch) * k }
  return Math.abs(to.yaw - next.yaw) < GLANCE_SETTLED && Math.abs(to.pitch - next.pitch) < GLANCE_SETTLED ? to : next
}

/** A frame of the hop: the pose, and the body's lift (in hundredths of its box, up is negative) and stretch. */
interface HopFrame extends Gaze {
  roll: number
  y: number
  sx: number
  sy: number
}

/** The hop's lift and stretch on the drawn bot (scaled by `k` from its top left): stretched from its feet, as the package draws its own. */
function hopTransform({ y, sx, sy }: HopFrame, size: number, k: number): string {
  return `matrix(${sx * k}, 0, 0, ${sy * k}, ${(size / 2) * (1 - sx)}, ${size * (y / 100 + 1 - sy)})`
}

/** The canvas never takes the pointer (its overscan would reach past the box). */
const CANVAS_STYLE = { pointerEvents: 'none' } as const

export const AgentBot = memo(function AgentBot({
  state,
  active,
  size,
  look: lookGiven,
  burstMs = AGENT_BOT_MOVE_MS,
  watchIdle = false,
  nudge,
  watched: watchedGiven,
  className,
}: {
  state: BotAvatarState
  /** Its surface is on screen (the panel open, the bird out). */
  active: boolean
  /** Its box, px. */
  size: number
  /** A look of its own (the editor's preview); else the person's saved one. */
  look?: AgentLook
  /** How long each burst lasts, ms. */
  burstMs?: number
  /** Pause after a minute without input too (off by default: its motion is bounded by events). */
  watchIdle?: boolean
  /** A new value starts a burst (the voice bird's hops). */
  nudge?: unknown
  /** Watched, by the host's say (on screen though the window never has focus), in place of useWatched. */
  watched?: boolean
  className?: string
}) {
  const saved = useAgentLook()
  const look = lookGiven ?? saved
  const watchedHere = useWatched(active, { idle: watchIdle })
  const watched = watchedGiven === undefined ? watchedHere : active && watchedGiven
  const [reduced] = useState(prefersReducedMotion)
  const watching = watched && !reduced
  // Only the effect below starts one, with the timer that ends it: begun here, one nobody watched would never end.
  const [burst, setBurst] = useState(false)
  const last = useRef({ state, nudge })
  // One timer per burst, and none while it can't move anyway.
  useEffect(() => {
    const was = last.current
    last.current = { state, nudge }
    // Idle with nothing just changed: the glances have it.
    if (!watching || (state === 'default' && was.state === state && was.nudge === nudge)) return
    setBurst(true)
    const timer = setTimeout(() => setBurst(false), burstMs)
    return () => {
      clearTimeout(timer)
      setBurst(false)
    }
  }, [state, look, watching, nudge, burstMs])

  // A click's hop: the package's jump, a held frame per animation frame till it has landed.
  const [hop, setHop] = useState<HopFrame | null>(null)
  const hopping = useRef<{ sim: BotAvatarSim; side: 1 | -1; gaze: Gaze; t: number; at: number; raf: number } | null>(null)
  const hopFrame = (now: number) => {
    const h = hopping.current
    if (!h) return
    const ms = Math.max(0, Math.min(50, now - h.at))
    h.at = now
    h.t += ms
    if (h.t >= HOP_MS) {
      hopping.current = null
      setHop(null)
      return
    }
    h.sim.update(ms / 1000)
    h.gaze = easeGaze(h.gaze, FORWARD, ms)
    const { yaw, roll, y, sx, sy } = h.sim.pose
    setHop({ yaw: h.side * yaw + h.gaze.yaw, pitch: h.gaze.pitch, roll: h.side * roll, y, sx, sy })
    h.raf = requestAnimationFrame(hopFrame)
  }
  const onClick = () => {
    const h = hopping.current
    if (!watching || !Sim || (h && h.t < HOP_AGAIN_MS)) return
    if (h) {
      h.t = 0
      h.sim.poke()
      return
    }
    const sim = new Sim(HOP_SEED)
    sim.setTurn(0)
    sim.poke()
    const gaze = gazeRef.current ?? FORWARD
    // The engine always turns the one way: half the hops are its mirror image.
    hopping.current = { sim, side: Math.random() < 0.5 ? -1 : 1, gaze, t: 0, at: performance.now(), raf: requestAnimationFrame(hopFrame) }
    setHop({ ...gaze, roll: 0, y: 0, sx: 1, sy: 1 })
    faceForward()
  }
  useEffect(
    () => () => {
      if (hopping.current) cancelAnimationFrame(hopping.current.raf)
      hopping.current = null
    },
    [],
  )
  // The package animates it, or we do (a hop), or it is held: at rest, or in a glance.
  const animated = watching && burst && !hop
  const held = !animated && !hop

  // The glances: the held frame's head eased toward `target`, a frame every GLANCE_FRAME_MS until it is there.
  const [gaze, setGaze] = useState<Gaze | null>(null)
  const gazeRef = useRef<Gaze | null>(null)
  const target = useRef<Gaze | null>(null)
  const frameTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const heldRef = useRef(false)
  heldRef.current = held
  const frame = useRef(() => {})
  frame.current = () => {
    frameTimer.current = undefined
    const to = target.current
    const from = gazeRef.current ?? FORWARD
    // Mid-animation (a burst, a hop) the frames wait; they resume when it holds still.
    if (!to || !heldRef.current || hopping.current) return
    // Too small a turn to see: no frame.
    if (Math.abs(to.yaw - from.yaw) < GLANCE_SETTLED && Math.abs(to.pitch - from.pitch) < GLANCE_SETTLED) return
    const next = easeGaze(from, to)
    gazeRef.current = next
    setGaze(next)
    if (next !== to) frameTimer.current = setTimeout(() => frame.current(), GLANCE_FRAME_MS)
  }
  const nextFrame = () => {
    if (!frameTimer.current) frameTimer.current = setTimeout(() => frame.current(), 0)
  }
  // Facing forward at once, whatever glance there was over.
  const faceForward = () => {
    target.current = null
    gazeRef.current = null
    setGaze(null)
  }
  useEffect(() => {
    if (!watching) return
    // The glances' one timer (none once they've stopped), and how many since the last input.
    let glanceTimer: ReturnType<typeof setTimeout> | undefined
    let glances = 0
    const toward = (gaze: Gaze) => {
      target.current = gaze
      nextFrame()
    }
    const nextGlance = (wait = GLANCE_EVERY_MS + Math.random() * GLANCE_SPREAD_MS) => {
      glanceTimer = undefined
      // A bound: no glances after GLANCE_LIMIT without input (a blur the page missed can't run them forever).
      if (glances >= GLANCE_LIMIT) return
      glanceTimer = setTimeout(() => {
        glances++
        toward(glanceAway())
        glanceTimer = setTimeout(() => {
          toward(FORWARD)
          nextGlance()
        }, GLANCE_HOLD_MS * (1 + Math.random()))
      }, wait)
    }
    const onInput = () => {
      glances = 0
      if (glanceTimer === undefined) nextGlance()
    }
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { passive: true })
    nextGlance(GLANCE_FIRST_MS)
    return () => {
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput)
      clearTimeout(glanceTimer)
      clearTimeout(frameTimer.current)
      frameTimer.current = undefined
      // Left mid-glance: it waits facing forward, not frozen looking off.
      faceForward()
    }
  }, [watching, look])
  // A burst faces forward and ends so: a glance it cut short is over. One that came due during it, or a hop, starts now.
  useEffect(() => {
    if (animated) {
      faceForward()
    } else if (held && watching && target.current) nextFrame()
  }, [animated, held, watching])

  const turned = hop ?? gaze
  // At least 113px drawn: past 224 device px on a 2× screen (the top texture) for a smaller bot too (the voice bird's 48).
  const drawn = Math.max(Math.round(size * SUPERSAMPLE), 113)
  return (
    <span
      aria-hidden
      data-agent-bot={state}
      data-moving={held ? undefined : ''}
      className={cn('relative block shrink-0', className)}
      style={{ width: size, height: size }}
      onClick={onClick}
    >
      {/* Drawn big and scaled into the box; out of the flow, so the box alone takes room. */}
      <span className="absolute left-0 top-0 block origin-top-left" style={{ width: drawn, height: drawn, transform: hop ? hopTransform(hop, size, size / drawn) : `scale(${size / drawn})` }}>
        <BotAvatar
          {...look}
          shading={look.shading ?? 'fabric'}
          state={state}
          size={drawn}
          paused={!animated}
          pose={animated ? undefined : turned ? { ...turned, pitch: turned.pitch + REST_PITCH[state] } : REST_POSE}
          turn={0}
          jumpEvery={0}
          interactive={false}
          style={CANVAS_STYLE}
        />
      </span>
    </span>
  )
})
