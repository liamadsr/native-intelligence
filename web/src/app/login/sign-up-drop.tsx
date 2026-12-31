'use client'

/**
 * The drop on the sign-in card: the agent's orb, with the ground it bounces on.
 *
 * Signing up, it falls in, bounces off the floor, the walls and the card, and
 * sits on the card: about five seconds. If nobody touches the form it goes
 * again, three times at most. The moment someone is in a field it comes home
 * and stays. Signing in, it sits there from the start. Either way it can be
 * picked up; signing in, it goes straight back to the card when let go. Sitting, only the
 * orb itself is alive; with Reduce Motion it is one still picture.
 *
 * The form is React's and works without any of this (login-form.tsx loads it
 * afterwards). Nothing is said only by the drop: both canvases are hidden from
 * screen readers. Without WebGL it draws nothing and the page keeps its CSS dots.
 *
 * Design: "Sign up, with the drop" in the master design file; its own code is
 * world.ts, field.ts and components/agent-orb/ni-orb.ts.
 */
import { useEffect, useRef, type RefObject } from 'react'
import { Orb, orbDraws, type OrbState } from '@/components/agent-orb/ni-orb'
import { prefersReducedMotion, REDUCED_MOTION_QUERY, subscribeMedia } from '@/lib/media-query'
import { Field } from './field'
import { World, type Room } from './world'

const TRIP_MS = 9000
const TRIPS = 3
const PHONE_UNDER = 600

export interface SignUpDropProps {
  /** The page and the card on it. The page must be positioned, with the card over its first child. */
  page: RefObject<HTMLElement | null>
  card: RefObject<HTMLElement | null>
  /** Signing up: it falls in and bounces. Otherwise it only sits. */
  bounces: boolean
  /** The request: under way, or answered with a mail sent. */
  state: Extract<OrbState, 'resting' | 'working' | 'done'>
  /** How many times something was refused: each one shakes its head. */
  refusals: number
}

export function SignUpDrop({ page, card, bounces, state, refusals }: SignUpDropProps) {
  const field = useRef<HTMLCanvasElement>(null)
  const drop = useRef<HTMLDivElement>(null)
  const orb = useRef<HTMLCanvasElement>(null)
  const motion = useRef<Motion | null>(null)
  const seenRefusals = useRef(refusals)
  const start = useRef({ bounces, state })

  useEffect(() => {
    if (!page.current || !card.current || !field.current || !drop.current || !orb.current || !orbDraws()) return
    try {
      motion.current = new Motion({ page: page.current, card: card.current, field: field.current, drop: drop.current, orb: orb.current }, start.current)
    } catch (err) {
      // The page is then the card on its dots.
      console.warn('[login] the drop did not start:', err)
      return
    }
    return () => {
      motion.current?.remove()
      motion.current = null
    }
  }, [page, card])

  useEffect(() => {
    start.current.bounces = bounces
    motion.current?.setBounces(bounces)
  }, [bounces])
  useEffect(() => {
    start.current.state = state
    motion.current?.setState(state)
  }, [state])
  useEffect(() => {
    if (refusals > seenRefusals.current) motion.current?.refuse()
    seenRefusals.current = refusals
  }, [refusals])

  return (
    <>
      <canvas ref={field} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />
      {/* Over the card and, on the desktop, over the window's drag strip: it can be picked up there too. */}
      <div
        ref={drop}
        aria-hidden="true"
        data-testid="sign-up-drop"
        className="absolute top-0 left-0 z-10 touch-none rounded-full select-none"
        style={{ transform: 'translate(-999px, -999px)' }}
      >
        <canvas ref={orb} className="pointer-events-none" />
      </div>
    </>
  )
}

interface Parts {
  page: HTMLElement
  card: HTMLElement
  field: HTMLCanvasElement
  drop: HTMLElement
  orb: HTMLCanvasElement
}

const isField = (el: EventTarget | null): el is HTMLInputElement => el instanceof HTMLInputElement

/** The moving part, on the page's own elements. `remove()` when it goes. */
class Motion {
  private world: World
  private field = new Field()
  private orb: Orb
  private ink: CanvasRenderingContext2D | null
  private rule: CanvasRenderingContext2D | null = null
  private cleanups: (() => void)[] = []
  private still = prefersReducedMotion()
  private dark = isDark()
  private bounces: boolean
  private busy: boolean
  /** Someone has started on the form. */
  private used = false
  /** It was flying, and has not looked ahead since. */
  private flew = false
  /** The mail is sent while it was still on its way home: it jumps when it is there. */
  private joy = false
  private gone = false
  private size = 0
  private W = 0
  private H = 0
  private scale = 0
  private raf = 0
  private last = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private rings: ReturnType<typeof setTimeout>[] = []
  private grab: { dx: number; dy: number; x: number; y: number; t: number; vx: number; vy: number; far: number } | null = null

  constructor(
    private el: Parts,
    { bounces, state }: { bounces: boolean; state: SignUpDropProps['state'] },
  ) {
    this.bounces = bounces
    this.busy = state !== 'resting'
    this.ink = el.field.getContext('2d')
    this.size = this.wanted()
    this.orb = new Orb(el.orb, { size: this.size, state, dark: this.dark, still: this.still, drift: 0 })
    this.fit()
    this.world = new World(this.room())
    const { page, drop } = el

    // Someone may be in a field already: the form comes first.
    if (page.contains(document.activeElement) && isField(document.activeElement)) this.used = true

    const resize = () => {
      if (this.wanted() !== this.size) {
        this.size = this.wanted()
        this.orb.size = this.size
        this.fit()
        this.orb.paint()
      }
      this.world.resize(this.room())
      if (this.still) this.world.place()
      // A canvas is empty from the moment its size is set: drawn here and not in
      // the next frame, or the window shows no dots for as long as it is resized.
      this.paint()
      this.wake()
    }
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(resize)
      ro.observe(page)
      ro.observe(el.card)
      this.cleanups.push(() => ro.disconnect())
    }
    const theme = new MutationObserver(() => {
      if (isDark() === this.dark) return
      this.dark = this.orb.dark = isDark()
      this.wake()
    })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    this.cleanups.push(() => theme.disconnect())
    this.cleanups.push(
      subscribeMedia(REDUCED_MOTION_QUERY, () => {
        this.still = prefersReducedMotion()
        this.start()
      }),
    )
    this.on(document, 'visibilitychange', () => {
      this.last = 0
      this.wake()
    })

    // ---- it reacts to the form ----
    this.on(page, 'focusin', (e) => {
      if (!isField(e.target)) return
      this.use()
      this.orb.shut = e.target.type === 'password'
      this.watch()
    })
    this.on(page, 'focusout', () => {
      this.orb.shut = false
      this.watch()
    })
    // Autofill too: it writes in a field nobody is in.
    this.on(page, 'input', () => {
      this.use()
      this.watch()
    })

    // ---- and to you ----
    this.on(page, 'pointermove', (e) => {
      if (e.pointerType !== 'mouse' || this.world.mode !== 'sit' || this.busy || this.still || isField(document.activeElement)) return
      this.look(...this.point(e))
    })
    this.on(drop, 'pointerdown', (e) => {
      if (this.still || this.busy) return
      e.preventDefault()
      const [x, y] = this.point(e)
      this.grab = { dx: this.world.x - x, dy: this.world.y - y, x, y, t: e.timeStamp, vx: 0, vy: 0, far: 0 }
      drop.setPointerCapture(e.pointerId)
      drop.style.cursor = 'grabbing'
    })
    this.on(drop, 'pointermove', (e) => {
      const g = this.grab
      if (!g) return
      const [x, y] = this.point(e)
      const dt = Math.max(0.004, (e.timeStamp - g.t) / 1000)
      g.far += Math.hypot(x - g.x, y - g.y)
      if (g.far < 5) return
      g.vx += ((x - g.x) / dt - g.vx) * 0.4
      g.vy += ((y - g.y) / dt - g.vy) * 0.4
      Object.assign(g, { x, y, t: e.timeStamp })
      this.world.hold(x + g.dx, y + g.dy)
      this.wake()
    })
    const release = (e: PointerEvent) => {
      const g = this.grab
      if (!g) return
      this.grab = null
      this.hand()
      if (this.world.mode !== 'held') {
        this.orb.poke()
        if (this.bounces) this.world.hop()
      } else {
        const rest = e.timeStamp - g.t > 80
        this.world.throw(rest ? 0 : g.vx, rest ? 0 : g.vy)
        if (this.used || this.busy || !this.bounces) this.world.settle()
      }
      this.wake()
    }
    this.on(drop, 'pointerup', release)
    this.on(drop, 'pointercancel', release)
    this.hand()
    // Its canvas draws the dots from here on, in place of the page's CSS ones.
    page.dataset.drop = ''
    this.start()
  }

  /** Signing up or only signing in: the form switches between them. */
  setBounces(bounces: boolean) {
    if (bounces === this.bounces) return
    this.bounces = bounces
    this.hand()
    clearTimeout(this.timer)
    if (!bounces) {
      this.field.rings = []
      this.world.settle()
    }
    this.wake()
  }

  setState(state: SignUpDropProps['state']) {
    if (state === this.orb.state) return
    this.busy = state !== 'resting'
    this.orb.state = state
    clearTimeout(this.timer)
    if (this.busy) {
      this.used = true
      this.orb.shut = false
      this.orb.aim = null
      this.world.settle()
      this.joy = state === 'done' && this.bounces && !this.still
    } else {
      this.joy = false
      this.watch()
    }
    this.wake()
  }

  /** It shakes its head. */
  refuse() {
    if (this.still) return
    this.world.no()
    this.wake()
  }

  remove() {
    this.gone = true
    clearTimeout(this.timer)
    this.rings.forEach(clearTimeout)
    cancelAnimationFrame(this.raf)
    this.orb.remove()
    this.el.card.style.transform = ''
    delete this.el.page.dataset.drop
    for (const clean of this.cleanups) clean()
  }

  private on<K extends keyof GlobalEventHandlersEventMap>(el: Document | HTMLElement, type: K | 'visibilitychange' | 'focusin' | 'focusout', fn: (e: GlobalEventHandlersEventMap[K]) => void) {
    el.addEventListener(type, fn as EventListener)
    this.cleanups.push(() => el.removeEventListener(type, fn as EventListener))
  }

  private wanted() {
    return this.el.page.clientWidth < PHONE_UNDER ? 84 : 104
  }
  private fit() {
    this.el.drop.style.width = this.el.drop.style.height = `${this.size}px`
  }
  private hand() {
    this.el.drop.style.cursor = this.still ? '' : 'grab'
  }
  /** Sizes, from the page as it is laid out now. */
  private room(): Room {
    const { page, card, field } = this.el
    const a = page.getBoundingClientRect()
    const c = card.getBoundingClientRect()
    const W = page.clientWidth
    const H = page.clientHeight
    const scale = Math.min(2, devicePixelRatio || 1)
    if (this.W !== W || this.H !== H || this.scale !== scale) {
      Object.assign(this, { W, H, scale })
      field.width = Math.round(W * scale)
      field.height = Math.round(H * scale)
    }
    // Where the card is when it isn't dipping under a landing.
    const dip = card.style.transform ? this.world.dip : 0
    return { W, H, r: this.size / 2, card: { x: c.left - a.left, y: c.top - a.top - dip, w: c.width, h: c.height } }
  }
  private point(e: PointerEvent): [number, number] {
    const a = this.el.page.getBoundingClientRect()
    return [e.clientX - a.left, e.clientY - a.top]
  }

  private start() {
    this.orb.still = this.still
    this.orb.wake()
    this.hand()
    if (this.still) {
      this.grab = null
      this.joy = false
      this.orb.aim = null
      this.world.place()
      this.field.rings = []
    } else if (this.world.mode === 'away') {
      if (this.bounces) this.world.enter()
      else this.world.place()
      if (this.used || this.busy) this.world.settle()
    }
    this.last = 0
    this.wake()
  }
  private wake() {
    if (!this.raf && !this.gone) this.raf = requestAnimationFrame((t) => this.tick(t))
  }
  private tick(now: number) {
    this.raf = 0
    if (this.gone || document.hidden) return
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60
    const w = this.world
    this.last = now
    if (!this.still) {
      w.step(dt)
      this.field.step(dt)
      for (const h of w.hits.splice(0)) if (this.bounces && h.speed > 200) this.field.ring(h.x, h.y, h.speed)
      if (this.joy && w.mode === 'sit') this.jump()
    }
    this.paint()
    const speed = Math.hypot(w.vx, w.vy)
    if (!this.still && w.mode !== 'sit' && w.mode !== 'held' && speed > 260) {
      this.orb.aim = { x: w.vx / speed, y: (w.vy / speed) * 0.8 }
      this.flew = true
    }
    if (w.mode === 'sit' && this.flew) {
      this.flew = false
      this.watch()
    }
    if (!this.still && (w.moving || this.field.moving)) return this.wake()
    this.last = 0
    this.later()
  }
  private paint() {
    const w = this.world
    const r = w.r
    const q = w.squash
    const c = Math.cos(q.angle)
    const s = Math.sin(q.angle)
    const n = Math.cos(q.normal)
    const m = Math.sin(q.normal)
    const f = q.fly
    const p = q.flat
    // Longer along the way it flies, times flatter against what it hit.
    const a = 1 + f * (c * c - s * s)
    const b = 2 * f * c * s
    const d = 1 - f * (c * c - s * s)
    const along = 1 - p
    const side = 1 + p * 0.75
    const e = along * n * n + side * m * m
    const g = (along - side) * n * m
    const h = along * m * m + side * n * n
    const M = [e * a + g * b, g * a + h * b, e * b + g * d, g * b + h * d]
    const x = w.x - r - n * r * p + Math.sin(w.shake * 45) * w.shake * 26
    const y = w.y - r - m * r * p + (w.mode === 'sit' ? w.dip : 0)
    const { drop, card } = this.el
    drop.style.transform = `matrix(${M.map((v) => v.toFixed(4)).join()},${x.toFixed(2)},${y.toFixed(2)})`
    // In front of the card it lets every click through to the form.
    const over = w.mode !== 'held' && w.y + r > w.card.y + 2 && w.y - r < w.card.y + w.card.h && w.x + r > w.card.x + 2 && w.x - r < w.card.x + w.card.w - 2
    drop.style.pointerEvents = over ? 'none' : ''
    card.style.transform = Math.abs(w.dip) > 0.05 ? `translateY(${w.dip.toFixed(2)}px)` : ''
    if (this.ink) this.field.draw(this.ink, this.W, this.H, { x: w.x, y: w.y, r, dark: this.dark, scale: this.scale })
  }

  /** Someone is on the form: it comes home and stays. */
  private use() {
    this.used = true
    clearTimeout(this.timer)
    this.world.settle()
  }
  /** Another trip, if nobody has started on the form. */
  private later() {
    clearTimeout(this.timer)
    const free = () => this.bounces && !this.still && !this.used && !this.busy
    if (!free() || this.world.mode !== 'sit' || this.world.trips >= TRIPS) return
    this.timer = setTimeout(() => {
      if (!free() || document.hidden || !this.world.trip()) return
      this.last = 0
      this.wake()
    }, TRIP_MS)
  }
  private look(x: number, y: number) {
    const dx = x - this.world.x
    const dy = y - this.world.y
    const d = Math.hypot(dx, dy) || 1
    const k = Math.min(1, d / 160)
    this.orb.aim = { x: (dx / d) * k, y: (dy / d) * k }
  }
  /** It watches the end of what you type. In the password it has its eyes closed, and looks nowhere. */
  private watch() {
    this.wake()
    if (this.still) return
    const el = document.activeElement
    if (this.busy || !isField(el) || !this.el.page.contains(el) || el.type === 'password') {
      this.orb.aim = null
      return
    }
    const a = this.el.page.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    this.rule ||= document.createElement('canvas').getContext('2d')
    if (this.rule) this.rule.font = getComputedStyle(el).font || '16px Inter'
    const w = this.rule?.measureText(el.value).width ?? 0
    this.look(b.left - a.left + 12 + Math.min(w, b.width - 24), b.top - a.top + b.height / 2)
  }
  /** The mail is on its way: one jump, on the card as it is now, and four rings. */
  private jump() {
    this.joy = false
    this.world.hop(760)
    this.rings = [0, 130, 260, 390].map((ms) =>
      setTimeout(() => {
        if (this.gone || this.still) return
        this.field.ring(this.world.x, this.world.card.y, 1100)
        this.wake()
      }, ms),
    )
  }
}

function isDark() {
  return document.documentElement.classList.contains('dark')
}
