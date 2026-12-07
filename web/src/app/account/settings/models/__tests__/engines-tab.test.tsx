// @vitest-environment jsdom
/**
 * Settings › Models › Engines (../engines-tab.tsx), from the real
 * buildEnginesResponse over made-up computers (./engines-fixtures.ts):
 *  - our models' cost; the own-key warning for an admin only;
 *  - the ChatGPT card: Connect / Disconnect for a paid account, one line for a
 *    free one, nothing for an account that can do neither;
 *  - each computer: online or last seen, its coding agents, its servers with
 *    "Added by you" and the model in use, Windows' notes;
 *  - picking a model or adding a server only ASKS the computer (a POST), and
 *    the card follows the answer;
 *  - the add-a-server form's address checks;
 *  - phase 5: each coding agent's background jobs, On or Off, asked for on
 *    the computer and turned off from here, followed like a model change;
 *    an agent that can't shows its reason only; nothing when nothing to say.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { addressProblem, CHATGPT_CONNECT_HREF, EnginesTab, LOCAL_MODELS_URL, seenLine } from '../engines-tab'
import { WINDOWS_NOTES, type EnginesResponse } from '@/lib/ai/jobs/engines'
import { DESKTOP_PC, LAPTOP, makeEngines, NOW, STUDIO } from './engines-fixtures'
import { CODEX_BACKGROUND_REASON } from './fixtures'
import { jobDefinition } from '@/lib/ai/jobs/catalog'

let container: HTMLDivElement
let root: Root
const calls: Array<{ url: string; method: string; body: unknown }> = []
let answer = 'confirmed'
/** What the tab reads after a change. */
let enginesNext: () => EnginesResponse = () => makeEngines()

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET'
  calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  if (url === LOCAL_MODELS_URL && method === 'POST') return json({ request: { id: 'r1', status: 'pending' } })
  if (url === `${LOCAL_MODELS_URL}/r1`) return json({ request: { id: 'r1', status: answer, message: null } })
  if (url === '/api/account/ai-jobs/engines') return json(enginesNext())
  if (url === '/api/account/chatgpt-connection' && method === 'DELETE') return json({ ok: true })
  return json({}, 404)
})

async function flush() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}

async function mount(initial: EnginesResponse) {
  await act(async () => root.render(h(EnginesTab, { initial })))
  await flush()
}

async function click(el: Element) {
  await act(async () => (el as HTMLElement).click())
  await flush()
}

function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const card = (deviceId: string) => container.querySelector<HTMLElement>(`[data-engine-computer="${deviceId}"]`)!

beforeEach(() => {
  calls.length = 0
  answer = 'confirmed'
  enginesNext = () => makeEngines()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('Engines tab', () => {
  it('our models: the cost; the own-key warning only for an admin', async () => {
    await mount(makeEngines())
    const ours = container.querySelector('[data-engine-card="ours"]')!
    expect(ours.querySelector('[data-engine-cost]')?.textContent).toContain('$4.12')
    expect(ours.querySelector('[data-engine-own-key-warning]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    await mount(makeEngines({ admin: true }))
    expect(container.querySelector('[data-engine-own-key-warning]')?.textContent).toContain('anthropic: 3 calls on credits')
  })

  it('ChatGPT: Connect for a paid account; Disconnect when connected (a DELETE)', async () => {
    await mount(makeEngines())
    expect(container.querySelector('[data-engine-chatgpt="connect"]')?.getAttribute('href')).toBe(CHATGPT_CONNECT_HREF)
    act(() => root.unmount())
    root = createRoot(container)
    await mount(makeEngines({ connected: true }))
    const chatgpt = container.querySelector('[data-engine-card="chatgpt"]')!
    expect(chatgpt.textContent).toContain('Connected')
    expect(chatgpt.textContent).toContain('Coding can’t')
    await click(container.querySelector('[data-engine-chatgpt="disconnect"]')!)
    expect(calls.some((c) => c.url === '/api/account/chatgpt-connection' && c.method === 'DELETE')).toBe(true)
  })

  it('ChatGPT: a free account sees one line and no button; an account that can do neither sees no card', async () => {
    await mount(makeEngines({ plan: 'chatgpt' }))
    const chatgpt = container.querySelector('[data-engine-card="chatgpt"]')!
    expect(chatgpt.textContent).toContain('runs on your ChatGPT plan')
    expect(chatgpt.querySelector('[data-engine-chatgpt]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    await mount(makeEngines({ plan: 'free' as never }))
    expect(container.querySelector('[data-engine-card="chatgpt"]')).toBeNull()
  })

  it('a computer: online, its agents, its servers with "Added by you" and the model in use', async () => {
    await mount(makeEngines())
    const studio = card(STUDIO)
    expect(studio.querySelector('[data-engine-seen]')?.textContent).toBe('Online')
    expect(studio.querySelector('[data-engine-agent="claude-code"]')?.getAttribute('data-allowed')).toBe('yes')
    expect(studio.querySelector('[data-engine-agent="claude-code"]')?.textContent).toContain('starts new coding')
    expect(studio.querySelector('[data-engine-agent="codex"]')?.getAttribute('data-allowed')).toBe('yes')
    expect(card(LAPTOP).querySelector('[data-engine-agent="codex"]')?.getAttribute('data-allowed')).toBe('no')
    expect(card(LAPTOP).querySelector('[data-engine-agent="codex"]')?.textContent).toContain('not set up')
    expect(studio.querySelector('[data-engine-local-in-use]')?.textContent).toBe('The agent on this computer: qwen3:32b on Ollama')
    const added = studio.querySelector('[data-engine-server="http://192.168.1.20:11434"]')!
    expect(added.querySelector('[data-engine-added-by-you]')?.textContent).toBe('Added by you')
    expect(studio.querySelector('[data-engine-server="ollama"] [data-engine-added-by-you]')).toBeNull()
    expect(studio.querySelector('[data-engine-model="qwen3:32b"]')?.getAttribute('data-in-use')).toBe('yes')
    expect(studio.querySelector('[data-engine-use-ours]')).not.toBeNull()
    expect(studio.querySelector('[data-engine-notes]')).toBeNull()
  })

  it('a server on another machine is labelled for the agent on this computer only; picked there, one sentence why jobs can’t use it (S1)', async () => {
    await mount(makeEngines())
    let studio = card(STUDIO)
    expect(studio.querySelector('[data-engine-server="http://192.168.1.20:11434"] [data-engine-on-network]')?.textContent).toBe('On your network: for the agent on this computer only')
    expect(studio.querySelector('[data-engine-server="ollama"] [data-engine-on-network]')).toBeNull()
    expect(studio.querySelector('[data-engine-network-model]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    const data = makeEngines()
    data.computers = data.computers.map((c) =>
      c.deviceId === STUDIO && c.localModels ? { ...c, localModels: { ...c.localModels, chosen: { server: 'http://192.168.1.20:11434', model: 'qwen3-coder:30b' } } } : c,
    )
    await mount(data)
    studio = card(STUDIO)
    expect(studio.querySelector('[data-engine-network-model]')?.textContent).toMatch(/another machine on its network/)
  })

  it('an offline computer: when it was seen, and no change offered', async () => {
    await mount(makeEngines())
    const laptop = card(LAPTOP)
    expect(laptop.querySelector('[data-engine-seen]')?.textContent).toMatch(/^Last seen /)
    expect(laptop.querySelector('[data-engine-add-server]')).toBeNull()
    expect(laptop.querySelector('[data-engine-use-ours]')).toBeNull()
  })

  it('a computer lists the jobs thinking on its model; the others say nothing about it (phase 4)', async () => {
    await mount(makeEngines({ localJobsOn: STUDIO }))
    const line = card(STUDIO).querySelector('[data-engine-local-jobs]')
    expect(line?.textContent).toMatch(/^Thinking on its model: .+, .+\.$/)
    expect(card(LAPTOP).querySelector('[data-engine-local-jobs]')).toBeNull()
  })

  it('a Windows computer says what isn’t available, in plain words', async () => {
    await mount(makeEngines())
    const pc = card(DESKTOP_PC)
    expect(pc.textContent).toContain('Windows')
    expect([...pc.querySelectorAll('[data-engine-notes] li')].map((l) => l.textContent)).toEqual([...WINDOWS_NOTES])
    expect(pc.textContent).not.toMatch(/\bMac\b/)
    // C11: nothing it can't do is offered there (its local agent is off on Windows).
    expect(pc.querySelector('[data-engine-add-server]')).toBeNull()
    expect(pc.querySelector('[data-engine-model]')).toBeNull()
    expect(pc.querySelector('[data-engine-use-ours]')).toBeNull()
    expect(pc.querySelector('[data-engine-agent]')).toBeNull()
    expect(pc.querySelector('[data-engine-background]')).toBeNull()
  })

  it('picking a model only asks the computer, then shows its answer', async () => {
    await mount(makeEngines())
    await click(card(STUDIO).querySelector('[data-engine-model="gpt-oss:20b"]')!)
    const post = calls.find((c) => c.method === 'POST')
    expect(post).toEqual({ url: LOCAL_MODELS_URL, method: 'POST', body: { deviceId: STUDIO, server: 'ollama', model: 'gpt-oss:20b' } })
    await flush()
    expect(card(STUDIO).querySelector('[data-engine-ask]')?.getAttribute('data-engine-ask')).toBe('confirmed')
  })

  it('a no on the computer changes nothing and says so', async () => {
    answer = 'declined'
    await mount(makeEngines())
    await click(card(STUDIO).querySelector('[data-engine-use-ours]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, server: 'relay', model: null })
    await flush()
    expect(card(STUDIO).querySelector('[data-engine-ask]')?.textContent).toContain('said no')
  })

  it('adding a server: a bad address is refused on the page; a good one is asked for', async () => {
    await mount(makeEngines())
    await click(card(STUDIO).querySelector('[data-engine-add-server]')!)
    const form = card(STUDIO).querySelector<HTMLFormElement>('[data-engine-add-form]')!
    type(form.querySelector<HTMLInputElement>('[data-engine-add-url]')!, 'https://models.example.com')
    await click(form.querySelector('[data-engine-add-submit]')!)
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('http://')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    type(form.querySelector<HTMLInputElement>('[data-engine-add-url]')!, 'http://192.168.1.30:1234/v1/')
    type(form.querySelector<HTMLInputElement>('[data-engine-add-model]')!, 'mistral-small')
    await click(form.querySelector('[data-engine-add-submit]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, server: 'http://192.168.1.30:1234', model: 'mistral-small' })
  })
})

describe('Background jobs on a computer’s own agent (phase 5)', () => {
  const agentRow = (deviceId: string, id: string) => card(deviceId).querySelector<HTMLElement>(`[data-engine-background-agent="${id}"]`)
  const askLine = () => agentRow(STUDIO, 'claude-code')!.querySelector('[data-engine-ask]')

  it('On: the jobs using it, and Turn off (no confirm there), followed until it’s done', async () => {
    enginesNext = () => makeEngines({ background: 'off' })
    await mount(makeEngines({ background: 'on' }))
    const row = agentRow(STUDIO, 'claude-code')!
    expect(row.textContent).toContain('Claude Code · Background jobs: On')
    expect(row.querySelector('[data-engine-background-jobs]')?.textContent).toBe(`Used by: ${jobDefinition('dreamer').label}, ${jobDefinition('helpers').label}`)
    expect(row.querySelector('[data-engine-background-ask]')).toBeNull()
    await click(row.querySelector('[data-engine-background-off]')!)
    expect(calls.find((c) => c.method === 'POST')).toEqual({
      url: LOCAL_MODELS_URL,
      method: 'POST',
      body: { deviceId: STUDIO, backgroundAgent: { worker: 'claude-code', allow: false } },
    })
    await flush()
    expect(calls.some((c) => c.url === `${LOCAL_MODELS_URL}/r1`)).toBe(true)
    expect(askLine()?.textContent).toBe('Turned off.')
    // A yes re-reads the tab: now Off, with Ask.
    expect(calls.some((c) => c.url === '/api/account/ai-jobs/engines')).toBe(true)
    expect(agentRow(STUDIO, 'claude-code')!.textContent).toContain('Background jobs: Off')
  })

  it('Off: Ask asks the computer (“Confirm on <computer>…”), then says its answer', async () => {
    answer = 'pending'
    await mount(makeEngines({ background: 'off' }))
    const row = agentRow(STUDIO, 'claude-code')!
    expect(row.textContent).toContain('Background jobs: Off')
    expect(row.querySelector('[data-engine-background-jobs]')).toBeNull()
    await click(row.querySelector('[data-engine-background-ask]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, backgroundAgent: { worker: 'claude-code', allow: true } })
    expect(askLine()?.getAttribute('data-engine-ask')).toBe('waiting')
    expect(askLine()?.textContent?.trim()).toBe('Confirm on Studio computer…')
    // Nothing else can be asked meanwhile.
    expect(row.querySelector<HTMLButtonElement>('[data-engine-background-ask]')!.disabled).toBe(true)
  })

  it.each([
    ['confirmed', 'Done. Your computer said yes.'],
    ['declined', 'Your computer said no, so nothing changed.'],
    ['expired', 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?'],
    ['failed', 'Your computer couldn’t make that change.'],
  ])('an Ask answered %s says so', async (status, words) => {
    answer = status
    enginesNext = () => makeEngines({ background: 'on' })
    await mount(makeEngines({ background: 'off' }))
    await click(agentRow(STUDIO, 'claude-code')!.querySelector('[data-engine-background-ask]')!)
    await flush()
    expect(askLine()?.getAttribute('data-engine-ask')).toBe(status)
    expect(askLine()?.textContent).toBe(words)
  })

  it('an agent that can’t run background jobs shows its reason only', async () => {
    await mount(makeEngines({ background: 'on' }))
    const codex = agentRow(STUDIO, 'codex')!
    expect(codex.textContent).toBe(CODEX_BACKGROUND_REASON)
    expect(codex.querySelector('button')).toBeNull()
  })

  it('nothing to say: no Background jobs section at all', async () => {
    await mount(makeEngines({ background: 'on' }))
    expect(card(LAPTOP).querySelector('[data-engine-background]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    await mount(makeEngines({ background: 'none' }))
    expect(container.querySelector('[data-engine-background]')).toBeNull()
    expect(container.textContent).not.toContain('Background jobs')
  })
})

describe('seenLine', () => {
  it('online, last seen, or not yet', () => {
    expect(seenLine({ online: true, lastSeenAt: null }, NOW)).toBe('Online')
    expect(seenLine({ online: false, lastSeenAt: null }, NOW)).toBe('Not seen yet')
    expect(seenLine({ online: false, lastSeenAt: new Date(NOW - 3 * 3600_000).toISOString() }, NOW)).toMatch(/^Last seen /)
  })
})

describe('addressProblem', () => {
  it('takes an http address with a port, nothing after it', () => {
    expect(addressProblem('http://192.168.1.20:11434')).toBeNull()
    expect(addressProblem('http://127.0.0.1:1234/v1')).toBeNull()
    expect(addressProblem('')).toMatch(/Type/)
    expect(addressProblem('not an address')).toMatch(/isn’t an address/)
    expect(addressProblem('https://192.168.1.20:11434')).toMatch(/http:\/\//)
    expect(addressProblem('http://me:secret@192.168.1.20:11434')).toMatch(/password/)
    expect(addressProblem('http://192.168.1.20:11434/api/chat')).toMatch(/nothing after/)
    expect(addressProblem('http://192.168.1.20:11434/?x=1')).toMatch(/nothing after/)
  })
})
