// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSetup } from '@/lib/agent-setup/state'
import { PLANS } from '@/test/plans'
import { AgentConnect } from '../connect'
import { ChatAgentState, HomeBeforeSetup } from '../home-setup'
import { resetAgentSetupForTests } from '../use-agent-setup'

vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))

let root: Root | null = null
let host: HTMLElement
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const render = (node: ReactNode) => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}
const named = (tag: string, name: string) => [...host.querySelectorAll<HTMLElement>(tag)].find((e) => e.textContent?.trim() === name) ?? null
const until = async <T,>(read: () => T | null | false | undefined): Promise<T> => {
  for (let i = 0; i < 100; i++) {
    const got = read()
    if (got) return got
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))
  }
  throw new Error(`never came; the page says: ${host.textContent}`)
}
const says = (words: string) => until(() => host.textContent?.includes(words))
const press = (el: HTMLElement) => act(async () => el.click())

const setup = (o: Partial<AgentSetup> = {}): AgentSetup => ({ free: true, email: 'alex@fernhill.example', firstName: 'Alex', step: 'allow', computer: { deviceId: 'd1', name: 'Alex’s MacBook', online: true }, allowed: false, held: null, ...o })
let now: AgentSetup
const calls: Array<{ url: string; body: Record<string, unknown> | null }> = []
let ask = 'confirmed'

beforeEach(() => {
  resetAgentSetupForTests()
  calls.length = 0
  ask = 'confirmed'
  now = setup()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    if (url === '/api/plans') return Response.json(PLANS)
    calls.push({ url, body })
    if (url === '/api/account/local-models') return Response.json({ request: { id: 'r1' } })
    if (url.startsWith('/api/account/local-models/')) return Response.json({ request: { status: ask, message: ask === 'failed' ? "Claude Code isn't signed in on this Mac." : null } })
    if (body?.action === 'finish') now = setup({ step: 'done', allowed: true })
    if (body) return Response.json({ ok: true })
    return Response.json(now)
  }))
})
afterEach(() => {
  act(() => root?.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('the setup page', () => {
  it('asks the Mac, and only after its yes sets the jobs', async () => {
    render(<AgentConnect onLeave={() => {}} />)
    await press(await until(() => named('button', 'Allow on this Mac')))
    await says('Your agent is on')
    const posts = calls.filter((c) => c.body)
    expect(posts.map((p) => p.body)).toEqual([{ deviceId: 'd1', backgroundAgent: { worker: 'claude-code', allow: true } }, { action: 'finish', deviceId: 'd1' }])
  })
  it('sets nothing on a no, and says so', async () => {
    ask = 'declined'
    render(<AgentConnect onLeave={() => {}} />)
    await press(await until(() => named('button', 'Allow on this Mac')))
    await says('Alex’s MacBook said no. Nothing changed.')
    expect(calls.some((c) => c.body?.action === 'finish')).toBe(false)
  })
  it('names what is wrong when Claude Code is signed out', async () => {
    ask = 'failed'
    render(<AgentConnect onLeave={() => {}} />)
    await press(await until(() => named('button', 'Allow on this Mac')))
    await says('Claude Code is signed out on Alex’s MacBook. Open it and sign in, then try again.')
  })
  it('emails the link from a phone', async () => {
    render(<AgentConnect onLeave={() => {}} />)
    await says('alex@fernhill.example')
    await press(named('button', 'Email me the link')!)
    await says('The link is on its way to')
    expect(calls.some((c) => c.body?.action === 'email_link')).toBe(true)
  })
})

describe('Home', () => {
  it('greets the person and offers the setup', () => {
    render(<HomeBeforeSetup setup={setup({ step: 'app', computer: null })} onConnectCalendar={() => {}} />)
    expect(named('h1', 'Your workspace is ready, Alex')).toBeTruthy()
    expect(named('a', 'Set up Claude Code')?.getAttribute('href')).toBe('/account/setup-agent')
  })
  it('asks for the yes when that is all that is left, and goes back on Not now', async () => {
    render(<HomeBeforeSetup setup={setup()} onConnectCalendar={() => {}} />)
    await press(named('button', 'Not now')!)
    expect(named('a', 'Set up Claude Code')).toBeTruthy()
  })
})

describe('under the chat', () => {
  const chat = (s: AgentSetup | null, waiting = false) => render(<ChatAgentState setup={s} waiting={waiting} onStop={() => {}} />)
  it('draws nothing for anyone else', () => {
    expect(chat(setup({ free: false, step: 'done' })).innerHTML).toBe('')
  })
  it('draws nothing when the agent is on and nothing waits', () => {
    expect(chat(setup({ step: 'done' })).innerHTML).toBe('')
  })
  it('says the Mac is asleep, and tries again', async () => {
    chat(setup({ step: 'done', held: { why: 'asleep', computer: 'Alex’s MacBook', problem: null } }))
    expect(host.textContent).toContain('Alex’s MacBook is asleep')
    await press(named('button', 'Try again')!)
    expect(calls.some((c) => c.body?.action === 'retry')).toBe(true)
  })
  it('says where it is working', () => {
    chat(setup({ step: 'done' }), true)
    expect(host.textContent).toContain('On your Claude, on Alex’s MacBook')
  })
})
