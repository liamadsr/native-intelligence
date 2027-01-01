// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_RUN_LIVE_STATUSES, AGENT_RUN_TERMINAL_STATUSES } from '@/lib/agent-run/types'

const made: Array<Record<string, unknown> & { options: Record<string, unknown>; pose: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }> = []
vi.mock('../ni-orb', async (original) => ({
  ...(await original<typeof import('../ni-orb')>()),
  Orb: class {
    options: Record<string, unknown>
    pose = vi.fn()
    remove = vi.fn()
    poke = vi.fn()
    constructor(_canvas: HTMLCanvasElement, options: Record<string, unknown>) {
      this.options = options
      Object.assign(this, options)
      made.push(this as never)
    }
  },
}))

import { DEFAULT_ORB_LOOK } from '@/lib/agent-orb/orb-look'
import { __resetOrbLookForTests } from '@/lib/agent-orb/orb-look-store'
import { AgentOrb, AgentThinking } from '../agent-orb'
import { EYES_FROM, HAT_FROM, STATES } from '../ni-orb'
import { botOrbState, interactiveOrbState, localAgentOrbState, runOrbState, talkOrbState, voiceOrbState } from '../orb-state'

let host: HTMLDivElement
let root: Root
const show = (node: React.ReactNode) => act(async () => root.render(node))
const nextFrame = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => done(null))) })

beforeEach(() => {
  made.length = 0
  localStorage.clear()
  __resetOrbLookForTests()
  document.documentElement.classList.remove('dark')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('AgentOrb', () => {
  it('is a square of its size, hidden from screen readers, that says its state', async () => {
    await show(h(AgentOrb, { state: 'needs', size: 40 }))
    const square = host.querySelector<HTMLElement>('[data-agent-orb="needs"]')!
    expect(square.getAttribute('aria-hidden')).toBe('true')
    expect([square.style.width, square.style.height]).toEqual(['40px', '40px'])
    expect(square.querySelectorAll('canvas')).toHaveLength(1)
  })

  it('renders on a server', () => {
    expect(renderToString(h(AgentOrb, { state: 'working' }))).toContain('data-agent-orb="working"')
    expect(made).toHaveLength(0)
  })

  it('stays one orb through every change, and goes with its square', async () => {
    await show(h(AgentOrb, { state: 'working' }))
    await show(h(AgentOrb, { state: 'done', size: 28 }))
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ state: 'done', size: 28 })
    await show(null)
    expect(made[0].remove).toHaveBeenCalledOnce()
  })

  it('leaves no orb behind when effects run twice', async () => {
    await show(h(StrictMode, null, h(AgentOrb, { state: 'working' })))
    expect(made.filter((orb) => orb.remove.mock.calls.length === 0)).toHaveLength(1)
  })

  it('follows the theme as it switches', async () => {
    await show(h(AgentOrb, { state: 'resting' }))
    expect(made[0].dark).toBe(false)
    await act(async () => document.documentElement.classList.add('dark'))
    expect(made[0].dark).toBe(true)
  })

  it('reads the latest level each frame', async () => {
    await show(h(AgentOrb, { state: 'listening', level: () => 0.2 }))
    await show(h(AgentOrb, { state: 'listening', level: () => 0.7 }))
    expect((made[0].options.level as () => number)()).toBe(0.7)
  })

  it('shows a still picture on a closed surface, again when its state changes', async () => {
    await show(h(AgentOrb, { state: 'working', watched: false }))
    await nextFrame()
    expect(made[0].pose).toHaveBeenCalledTimes(1)
    await show(h(AgentOrb, { state: 'done', watched: false }))
    await nextFrame()
    expect(made[0].pose).toHaveBeenCalledTimes(2)
  })

  it('is alive wherever it shows, in a window without the focus too', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    await show(h(AgentOrb, { state: 'resting' }))
    await nextFrame()
    expect(made[0].watched).toBe(true)
    expect(made[0].pose).not.toHaveBeenCalled()
  })

  it('has words beside it while the agent works on a reply', async () => {
    await show(h(AgentThinking, { size: 40 }))
    expect(host.textContent).toBe('Thinking')
    expect(host.querySelector('[data-agent-orb="working"]')).toBeTruthy()
  })
})

describe('its look', () => {
  const save = (look: unknown) => localStorage.setItem('ni:agent-orb', JSON.stringify(look))

  it('is white with no hat until its person picks one', async () => {
    await show(h(AgentOrb, { state: 'resting' }))
    expect(made[0].options.look).toEqual({ color: 'white', hat: 'none', wear: 'black' })
  })

  it('is what they picked, from the first picture', async () => {
    save({ color: 'violet', hat: 'beret', wear: 'teal' })
    await show(h(AgentOrb, { state: 'resting' }))
    expect(made[0].look).toEqual({ color: 'violet', hat: 'beret', wear: 'teal' })
  })

  it('changes on the same orb when another window saves one', async () => {
    await show(h(AgentOrb, { state: 'resting' }))
    save({ color: 'coral' })
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'ni:agent-orb' })))
    expect(made).toHaveLength(1)
    expect(made[0].look).toEqual({ color: 'coral', hat: 'none', wear: 'black' })
  })

  it('stays white on the website, whatever they picked', async () => {
    save({ color: 'violet' })
    await show(h(AgentOrb, { state: 'resting', look: DEFAULT_ORB_LOOK }))
    expect(made[0].look).toEqual(DEFAULT_ORB_LOOK)
    // Every orb the website draws itself passes it, or makes its own, which is white.
    for (const file of ['src/app/workspace-page.tsx', ...['context-package-demo', 'hud-tips-demo', 'intelligence-loop-demo'].map((f) => `src/components/landing/${f}.tsx`)]) {
      const orbs = readFileSync(join(process.cwd(), file), 'utf8').match(/<AgentOrb\b[^>]*/g) ?? []
      expect(orbs.length, file).toBeGreaterThan(0)
      for (const orb of orbs) expect(orb, file).toContain('look={DEFAULT_ORB_LOOK}')
    }
  })

  it('hops when it is poked, not as it appears', async () => {
    await show(h(AgentOrb, { state: 'resting' }))
    expect(made[0].poke).not.toHaveBeenCalled()
    await show(h(AgentOrb, { state: 'resting', pokes: 1 }))
    expect(made[0].poke).toHaveBeenCalledOnce()
  })
})

describe('the states', () => {
  it('has the eight, with eyes from 14px and a hat from 28', () => {
    expect(STATES).toEqual(['resting', 'working', 'listening', 'speaking', 'needs', 'done', 'failed', 'paused'])
    expect([EYES_FROM, HAT_FROM]).toEqual([14, 28])
  })

  it('shows a cloud run', () => {
    const all = Object.fromEntries([...AGENT_RUN_LIVE_STATUSES, ...AGENT_RUN_TERMINAL_STATUSES].map((s) => [s, runOrbState(s)]))
    expect(all).toEqual({ queued: 'working', running: 'working', needs_input: 'needs', canceling: 'working', completed: 'done', pr_open: 'done', failed: 'failed', canceled: 'resting' })
  })

  it("shows a run on the person's computer", () => {
    expect((['queued', 'starting', 'running'] as const).map(localAgentOrbState)).toEqual(['working', 'working', 'working'])
    expect(localAgentOrbState('waiting')).toBe('needs')
    expect((['failed', 'interrupted', 'expired'] as const).map(localAgentOrbState)).toEqual(['failed', 'failed', 'failed'])
    expect(localAgentOrbState('cancelled')).toBe('resting')
  })

  it('shows an agent, the talk circle and voice', () => {
    expect((['working', 'asleep', 'awake'] as const).map(botOrbState)).toEqual(['working', 'paused', 'resting'])
    expect((['listening', 'thinking', 'speaking', 'waiting'] as const).map(talkOrbState)).toEqual(['listening', 'working', 'speaking', 'resting'])
    expect((['starting', 'listening', 'thinking', 'speaking', 'muted'] as const).map(voiceOrbState)).toEqual(['resting', 'listening', 'working', 'speaking', 'resting'])
    expect(interactiveOrbState('answering')).toBe('speaking')
  })

  it('rests for a status it does not know', () => {
    expect(runOrbState('something new' as never)).toBe('resting')
  })
})

describe('the iPhone copy', () => {
  it('was built from the drawing as it is now (node scripts/build-ios-orb.mjs)', () => {
    const source = readFileSync(join(process.cwd(), 'src/components/agent-orb/ni-orb.ts'), 'utf8')
    const page = readFileSync(join(process.cwd(), '../ios/App/Resources/AgentOrb.html'), 'utf8')
    expect(page).toContain(`ni-orb.ts ${createHash('sha256').update(source).digest('hex')}`)
  })
})
