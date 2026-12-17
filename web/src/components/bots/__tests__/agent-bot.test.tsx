// @vitest-environment jsdom
/**
 * The agent's face (agent-bot.tsx): `bot-avatars` in the person's look (the
 * default until they pick one), fabric; its box held while the renderer
 * loads; animated by the package only in bursts (a state change, a nudge) and
 * only while watched, else held; never following the mouse; idle, looking
 * round by itself now and then, the head eased frame by frame; a click on it
 * a hop (the package's own jump, from its real motion engine) that lands
 * facing forward; its canvas never takes the pointer; decorative. The renderer
 * is stubbed (jsdom has no canvas).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const watching = vi.hoisted(() => ({ value: true, calls: [] as unknown[][] }))
vi.mock('@/hooks/use-watched', () => ({
  useWatched: (active: boolean, opts?: unknown) => {
    watching.calls.push([active, opts])
    return active && watching.value
  },
}))
const draws = vi.hoisted(() => ({ n: 0 }))
vi.mock('bot-avatars', async (importActual) => {
  const { createElement } = await import('react')
  return {
    BotAvatarSim: (await importActual<typeof import('bot-avatars')>()).BotAvatarSim,
    // Each render of the package's BotAvatar is a frame drawn (its layout effect draws on every render).
    BotAvatar: (p: Record<string, unknown>) =>
      (draws.n++,
      createElement('canvas', {
        'data-stub-bot': p.type,
        'data-state': p.state,
        'data-paused': String(!!p.paused),
        'data-pose': p.pose ? JSON.stringify(p.pose) : undefined,
        'data-props': JSON.stringify(p),
      })),
  }
})

const { AGENT_BOT_MOVE_MS, AgentBot, GLANCE_EVERY_MS, GLANCE_FIRST_MS, GLANCE_FRAME_MS, GLANCE_HOLD_MS, GLANCE_LIMIT, GLANCE_SPREAD_MS, HOP_MS, REST_PITCH, easeGaze, glanceAway } = await import('../agent-bot')
const { DEFAULT_AGENT_LOOK } = await import('@/lib/bots/agent-look')
const { __resetAgentLookForTests, saveAgentLook } = await import('@/lib/bots/agent-look-store')

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  watching.value = true
  watching.calls = []
  draws.n = 0
  window.localStorage.clear()
  __resetAgentLookForTests()
  // The account takes every look saved (the profile PATCH).
  vi.stubGlobal('fetch', async () => new Response('{"success":true}'))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const canvas = () => host.querySelector<HTMLCanvasElement>('canvas[data-stub-bot]')
const props = () => JSON.parse(canvas()!.getAttribute('data-props')!) as Record<string, unknown>
const paused = () => canvas()!.getAttribute('data-paused')
async function render(el: React.ReactElement) {
  await act(async () => root.render(el))
  // The renderer's module, fetched on the first mount in this file: microtask ticks (fake timers can't stall them),
  // each its own act so React commits between them.
  for (let i = 0; i < 200 && !canvas(); i++) await act(async () => void (await Promise.resolve()))
  expect(canvas()).not.toBeNull()
}

describe('the agent’s bot', () => {
  it('wears the default look in fabric, decorative, in a box of its size, its canvas never taking the pointer', async () => {
    await render(<AgentBot state="default" active size={56} className="x" />)
    const face = host.querySelector<HTMLElement>('[data-agent-bot]')!
    expect(face.getAttribute('aria-hidden')).toBe('true')
    expect(face.style.width).toBe('56px')
    expect(face.style.height).toBe('56px')
    expect(face.className).toContain('x')
    // Drawn just over twice its box (the package's top texture) and scaled into it.
    expect(props()).toMatchObject({ ...DEFAULT_AGENT_LOOK, shading: 'fabric', size: 115, state: 'default', style: { pointerEvents: 'none' } })
    const drawn = canvas()!.parentElement!
    expect(drawn.style.width).toBe('115px')
    expect(drawn.style.transform).toBe(`scale(${56 / 115})`)
    expect(drawn.className).toContain('absolute')
    expect(DEFAULT_AGENT_LOOK).toMatchObject({ type: 'flower', color: '#EAA06F', face: 'mouth', glasses: 'shades', headphones: false, shading: 'fabric' })
  })

  it('wears the material picked', async () => {
    await act(async () => void (await saveAgentLook({ ...DEFAULT_AGENT_LOOK, shading: 'plastic' })))
    await render(<AgentBot state="default" active size={56} />)
    expect(props().shading).toBe('plastic')
  })

  it('wears the person’s saved look, live, or a look it’s given (the editor’s preview)', async () => {
    await render(<AgentBot state="default" active size={56} />)
    await act(async () => void (await saveAgentLook({ ...DEFAULT_AGENT_LOOK, type: 'cat', hat: 'crown' })))
    expect(props()).toMatchObject({ type: 'cat', hat: 'crown' })
    await render(<AgentBot state="default" active size={56} look={{ ...DEFAULT_AGENT_LOOK, type: 'ghost' }} />)
    expect(props().type).toBe('ghost')
  })

  it('wears the state it’s given', async () => {
    await render(<AgentBot state="working" active size={56} />)
    expect(canvas()!.getAttribute('data-state')).toBe('working')
    expect(host.querySelector('[data-agent-bot]')!.getAttribute('data-agent-bot')).toBe('working')
    await render(<AgentBot state="sleeping" active size={56} />)
    expect(canvas()!.getAttribute('data-state')).toBe('sleeping')
  })

  it('is still while nobody watches: its surface off screen, or the person away', async () => {
    await render(<AgentBot state="working" active={false} size={56} />)
    // No minute-without-input rule by default: its motion is bounded by events.
    expect(watching.calls.at(-1)).toEqual([false, { idle: false }])
    expect(paused()).toBe('true')
    await render(<AgentBot state="working" active size={56} />)
    expect(paused()).toBe('false')
    watching.value = false
    await render(<AgentBot state="sleeping" active size={56} />)
    expect(paused()).toBe('true')
  })

  it('takes the minute-without-input rule only when asked', async () => {
    await render(<AgentBot state="default" active size={48} watchIdle />)
    expect(watching.calls.at(-1)).toEqual([true, { idle: true }])
  })

  it('working, it moves in a burst when it appears, then holds still facing forward, its state keeping its own rest pitch and roll', async () => {
    vi.useFakeTimers()
    await render(<AgentBot state="working" active size={56} />)
    expect(paused()).toBe('false')
    expect(canvas()!.hasAttribute('data-pose')).toBe(false)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await act(async () => vi.advanceTimersByTime(AGENT_BOT_MOVE_MS))
    expect(paused()).toBe('true')
    expect(JSON.parse(canvas()!.getAttribute('data-pose')!)).toEqual({ yaw: 0 })
  })

  it('idle, the package never animates it: not when it appears, nor on a new look', async () => {
    vi.useFakeTimers()
    await render(<AgentBot state="default" active size={56} />)
    expect(paused()).toBe('true')
    await render(<AgentBot state="default" active size={56} look={{ ...DEFAULT_AGENT_LOOK, hat: 'beret' }} />)
    expect(paused()).toBe('true')
  })

  it('a state change or a nudge starts another burst; burstMs sets its length; a new look mid-burst doesn’t leave it running', async () => {
    vi.useFakeTimers()
    await render(<AgentBot state="default" active size={56} nudge={0} burstMs={1400} />)
    expect(paused()).toBe('true')
    await render(<AgentBot state="working" active size={56} nudge={0} burstMs={1400} />)
    expect(paused()).toBe('false')
    await act(async () => vi.advanceTimersByTime(1400))
    expect(paused()).toBe('true')
    // Back to idle: the package plays the change out.
    await render(<AgentBot state="default" active size={56} nudge={0} burstMs={1400} />)
    expect(paused()).toBe('false')
    await act(async () => vi.advanceTimersByTime(1400))
    expect(paused()).toBe('true')
    await render(<AgentBot state="default" active size={56} nudge={1} burstMs={1400} />)
    expect(paused()).toBe('false')
    await render(<AgentBot state="default" active size={56} nudge={1} burstMs={1400} look={{ ...DEFAULT_AGENT_LOOK, hat: 'beret' }} />)
    expect(paused()).toBe('true')
  })

  it('never moves unwatched, by itself or on a click, and holds no timer then', async () => {
    watching.value = false
    vi.useFakeTimers()
    await render(<AgentBot state="working" active size={56} />)
    expect(paused()).toBe('true')
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => host.querySelector<HTMLElement>('[data-agent-bot]')!.click())
    expect(paused()).toBe('true')
    expect(canvas()!.hasAttribute('data-pose') && JSON.parse(canvas()!.getAttribute('data-pose')!)).toEqual({ yaw: 0 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never moves under reduced motion, and holds no timer', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
    vi.useFakeTimers()
    await render(<AgentBot state="default" active size={56} />)
    expect(paused()).toBe('true')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('work that came and went while nobody watched leaves no burst running when the person comes back', async () => {
    watching.value = false
    vi.useFakeTimers()
    await render(<AgentBot state="working" active size={56} />)
    await render(<AgentBot state="default" active size={56} />)
    watching.value = true
    await render(<AgentBot state="default" active size={56} className="back" />)
    expect(paused()).toBe('true')
  })

  it('in a burst the package’s own idle turns and jumps are off: it would end mid-turn or mid-air', async () => {
    await render(<AgentBot state="working" active size={56} />)
    expect(props()).toMatchObject({ turn: 0, jumpEvery: 0 })
  })

  it('REST_PITCH is the package’s own', async () => {
    const { restPose } = await vi.importActual<typeof import('bot-avatars')>('bot-avatars')
    for (const state of ['default', 'working', 'sleeping'] as const) expect(REST_PITCH[state]).toBeCloseTo(restPose(state).pitch)
  })

  it('does not follow the mouse: nothing listens to it move, a move changes nothing, and the package is told to leave it alone', async () => {
    const listened = [vi.spyOn(document, 'addEventListener'), vi.spyOn(window, 'addEventListener')]
    vi.useFakeTimers()
    await render(<AgentBot state="working" active size={56} />)
    for (const add of listened) expect(add.mock.calls.map(([type]) => type).filter((type) => /move|over|enter/.test(type))).toEqual([])
    const move = (x: number, y: number) => act(async () => void document.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true })))
    // Mid-burst: it plays on, facing forward.
    await move(200, 600)
    expect(paused()).toBe('false')
    expect(props()).toMatchObject({ interactive: false, turn: 0 })
    await render(<AgentBot state="default" active={false} size={56} />)
    await render(<AgentBot state="default" active size={56} />)
    const start = draws.n
    await move(1500, 0)
    await move(10, 900)
    await act(async () => vi.advanceTimersByTime(GLANCE_FIRST_MS - 1))
    expect(draws.n).toBe(start)
    expect(pose()).toEqual({ yaw: 0 })
  })
})

const pose = () => JSON.parse(canvas()!.getAttribute('data-pose')!) as { yaw: number; pitch: number }
/** Time passing a frame at a time, each its own act: React commits, and so draws, between them. */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= GLANCE_FRAME_MS) await act(async () => vi.advanceTimersByTime(Math.min(left, GLANCE_FRAME_MS)))
}

describe('a click on it', () => {
  const bot = () => host.querySelector<HTMLElement>('[data-agent-bot]')!
  const click = () => act(async () => bot().click())
  const moving = () => bot().hasAttribute('data-moving')
  /** The drawn bot's matrix: [sx, 0, 0, sy, x, y]; null when it is only scaled into its box. */
  const matrix = () => /^matrix\((.*)\)$/.exec(canvas()!.parentElement!.style.transform)?.[1].split(',').map(Number) ?? null
  // Past the first glance, long before the next.
  const REST = GLANCE_FIRST_MS + GLANCE_HOLD_MS * 2 + 1500

  it('hops: crouches, jumps with a full turn, and lands where it stood, facing forward; the button around it hears the click once', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    const onClick = vi.fn()
    await render(
      <button type="button" onClick={onClick}>
        <AgentBot state="default" active size={56} />
      </button>,
    )
    await advance(REST)
    expect(moving()).toBe(false)
    expect(matrix()).toBeNull()
    await click()
    expect(onClick).toHaveBeenCalledTimes(1)
    const frames: { yaw: number; pitch: number; m: number[] }[] = []
    for (let t = 0; t < HOP_MS - 40; t += 16) {
      await act(async () => vi.advanceTimersByTime(16))
      expect(moving()).toBe(true)
      // Ours, not the package's own animation.
      expect(paused()).toBe('true')
      frames.push({ ...pose(), m: matrix()! })
    }
    const k = 56 / 115
    // Off the ground by a quarter of itself, squashed on it, once right round.
    expect(Math.min(...frames.map((f) => f.m[5]))).toBeLessThan(-0.2 * 56)
    expect(Math.min(...frames.map((f) => f.m[3] / k))).toBeLessThan(0.9)
    expect(Math.max(...frames.map((f) => Math.abs(f.yaw)))).toBeGreaterThan(Math.PI * 1.9)
    // It starts and ends within a pixel of rest: no jump cut.
    for (const f of [frames[0], frames.at(-1)!]) {
      expect(Math.abs(Math.sin(f.yaw))).toBeLessThan(0.01)
      expect(f.pitch).toBe(0)
      expect(Math.abs(f.m[5])).toBeLessThan(1)
      expect(Math.abs(f.m[0] / k - 1)).toBeLessThan(0.02)
    }
    await advance(200)
    expect(moving()).toBe(false)
    expect(matrix()).toBeNull()
    expect(pose()).toEqual({ yaw: 0 })
  })

  it('sets off from the way the head was turned, and the glance is over', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="default" active size={56} />)
    await advance(GLANCE_FIRST_MS + GLANCE_FRAME_MS * 10)
    const was = pose().yaw
    expect(Math.abs(was)).toBeGreaterThan(0.2)
    await click()
    expect(pose().yaw).toBeCloseTo(was)
    await act(async () => vi.advanceTimersByTime(16))
    expect(Math.abs(pose().yaw - was)).toBeLessThan(0.1)
    await advance(HOP_MS + GLANCE_FRAME_MS * 40)
    expect(pose().yaw).toBe(0)
  })

  it('a click while it is in the air leaves it be; one as it lands hops again', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    await render(<AgentBot state="default" active size={56} />)
    await advance(REST)
    await click()
    await advance(500)
    await click()
    await advance(HOP_MS - 400)
    expect(moving()).toBe(false)
    await click()
    await advance(1200)
    await click()
    await advance(HOP_MS - 100)
    expect(moving()).toBe(true)
    await advance(200)
    expect(moving()).toBe(false)
  })

  it('plays out when the click opens something over it (the side panel’s editor), then rests with no timer', async () => {
    vi.useFakeTimers()
    const { useState } = await import('react')
    function Opens() {
      const [open, setOpen] = useState(false)
      return (
        <button type="button" onClick={() => setOpen(true)}>
          <AgentBot state="default" active={!open} size={56} />
        </button>
      )
    }
    await render(<Opens />)
    await click()
    await advance(600)
    expect(moving()).toBe(true)
    expect(Math.abs(pose().yaw)).toBeGreaterThan(1)
    await advance(HOP_MS)
    expect(moving()).toBe(false)
    expect(pose()).toEqual({ yaw: 0 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gone mid-hop, it leaves no timer or frame behind', async () => {
    vi.useFakeTimers()
    await render(<AgentBot state="default" active size={56} />)
    await click()
    await advance(400)
    expect(moving()).toBe(true)
    await act(async () => root.render(null))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing under reduced motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
    await render(<AgentBot state="default" active size={56} />)
    await click()
    expect(moving()).toBe(false)
    expect(matrix()).toBeNull()
  })
})

describe('looking round', () => {
  // With random 0.5: the first glance after GLANCE_FIRST_MS, each held 1.5 × GLANCE_HOLD_MS, the next GLANCE_EVERY_MS + half the spread after it.
  const WAIT = GLANCE_EVERY_MS + GLANCE_SPREAD_MS / 2
  const HOLD = GLANCE_HOLD_MS * 1.5
  const SETTLE = GLANCE_FRAME_MS * 30
  const away = glanceAway(() => 0.5)

  it('soon after it appears, then now and then, it glances off, eased a frame at a time, holds it, and looks back, with no frames between', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="default" active size={56} />)
    for (const wait of [GLANCE_FIRST_MS, WAIT - SETTLE]) {
      const start = draws.n
      await advance(wait - 1)
      expect(draws.n).toBe(start)
      expect(pose().yaw).toBe(0)
      // (A zero timer is a millisecond to the fake clock.)
      await advance(1)
      await advance(1)
      expect(pose()).toEqual(easeGaze({ yaw: 0, pitch: 0 }, away))
      await advance(SETTLE)
      expect(pose()).toEqual(away)
      const there = draws.n
      expect(there - start).toBeGreaterThan(8)
      expect(there - start).toBeLessThanOrEqual(31)
      await advance(HOLD - SETTLE - 2)
      expect(draws.n).toBe(there)
      expect(pose()).toEqual(away)
      await advance(1)
      await advance(SETTLE)
      expect(pose()).toEqual({ yaw: 0, pitch: 0 })
    }
  })

  it('a glance that comes due during a burst starts as it ends; one a burst cut short does not come back', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    // Due at 800 ms, held till 2150: still on when a 1400 ms burst ends.
    await render(<AgentBot state="default" active size={56} nudge={0} burstMs={1400} />)
    await render(<AgentBot state="default" active size={56} nudge={1} burstMs={1400} />)
    await advance(1400)
    expect(pose().yaw).toBe(0)
    await advance(GLANCE_FRAME_MS * 10)
    expect(Math.abs(pose().yaw)).toBeGreaterThan(0.2)
    // The next one, cut short by a short burst well within its hold.
    await advance(GLANCE_FIRST_MS + HOLD + WAIT - 1400)
    expect(Math.abs(pose().yaw)).toBeGreaterThan(0.2)
    await render(<AgentBot state="default" active size={56} nudge={2} burstMs={200} />)
    await advance(200)
    for (let i = 0; i < 12; i++) {
      await advance(GLANCE_FRAME_MS)
      expect(pose().yaw).toBe(0)
    }
  })

  it('working, it glances from the state’s own rest pitch and back to it', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="working" active size={56} burstMs={100} />)
    await advance(GLANCE_FIRST_MS + SETTLE)
    expect(pose()).toEqual({ yaw: away.yaw, pitch: away.pitch + REST_PITCH.working })
    await advance(HOLD)
    expect(pose()).toEqual({ yaw: 0, pitch: REST_PITCH.working })
  })

  it('a new look gets its own early glance', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="default" active size={56} />)
    await advance(GLANCE_FIRST_MS + HOLD + SETTLE + 100)
    expect(pose().yaw).toBe(0)
    await render(<AgentBot state="default" active size={56} look={{ ...DEFAULT_AGENT_LOOK, hat: 'beret' }} />)
    await advance(GLANCE_FIRST_MS + SETTLE)
    expect(pose()).toEqual(away)
  })

  it('left mid-glance, it waits facing forward, with no timer', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="default" active size={56} />)
    await advance(GLANCE_FIRST_MS + GLANCE_FRAME_MS * 10)
    expect(Math.abs(pose().yaw)).toBeGreaterThan(0.2)
    await render(<AgentBot state="default" active={false} size={56} />)
    expect(pose()).toEqual({ yaw: 0 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('after GLANCE_LIMIT glances without input they stop, till a key, a click or a scroll', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    await render(<AgentBot state="default" active size={56} />)
    await advance((WAIT + HOLD) * (GLANCE_LIMIT + 2))
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => void document.dispatchEvent(new PointerEvent('pointermove', { clientX: 10, clientY: 10, bubbles: true })))
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })))
    expect(vi.getTimerCount()).toBe(1)
    // Input while one waits doesn't put it off.
    await advance(WAIT - 1)
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' })))
    await advance(1)
    await advance(SETTLE)
    expect(pose()).toEqual(away)
  })

  it('glances to either side, far enough to see, within reach', () => {
    expect(glanceAway(() => 0.2).yaw).toBeLessThan(0)
    expect(glanceAway(() => 0.8).yaw).toBeGreaterThan(0)
    for (const r of [0, 0.3, 0.7, 0.99]) {
      const g = glanceAway(() => r)
      expect(Math.abs(g.yaw)).toBeGreaterThanOrEqual(0.3)
      expect(Math.abs(g.yaw)).toBeLessThanOrEqual(0.6)
      expect(Math.abs(g.pitch)).toBeLessThanOrEqual(0.35)
    }
  })

  it('eases part of the way each frame, and lands exactly once close', () => {
    const to = { yaw: 0.5, pitch: -0.2 }
    const one = easeGaze({ yaw: 0, pitch: 0 }, to)
    expect(one.yaw).toBeGreaterThan(0)
    expect(one.yaw).toBeLessThan(0.5)
    let at = one
    for (let i = 0; i < 30 && at !== to; i++) at = easeGaze(at, to)
    expect(at).toBe(to)
  })
})
