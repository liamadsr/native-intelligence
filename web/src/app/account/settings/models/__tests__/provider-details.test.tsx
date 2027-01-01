// @vitest-environment jsdom
/**
 * "Where work can run" (../providers-section.tsx) and what each opens
 * (../provider-details.tsx), from the real buildEnginesResponse over made-up
 * computers (./engines-fixtures.ts). What the Engines tab's cards did, each
 * still here:
 *  - our models' cost; the own-key warning for an admin only, behind Manage;
 *  - the ChatGPT plan: a row with Disconnect (a DELETE) when connected, one
 *    line for a free account, Add provider's connect link otherwise;
 *  - per computer, a row per configured model server (online or last seen,
 *    "Added by you", the model the computer's agent uses), and per coding
 *    agent whose background jobs are on;
 *  - picking a model, "Use our models", adding a server: each only ASKS the
 *    computer (a POST) and the row follows the answer;
 *  - Add provider: what isn't configured, with what picking it does, and
 *    why an entry can't be picked; "A computer of yours" with no computer;
 *    a search box past six entries; the pending ask in the list;
 *  - the add-a-server form's address checks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, useState } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// cmdk scrolls the picked entry into view; jsdom has no layout.
Element.prototype.scrollIntoView = function scrollIntoView() {}

import { addressProblem, CHATGPT_CONNECT_HREF, ENGINES_URL, LOCAL_MODELS_URL, seenLine } from '../provider-details'
import { ADD_SEARCH_AFTER, addEntries, DESKTOP_DOWNLOAD_HREF, NOTHING_TO_ADD, ProvidersSection, strandedModel, type EnginesLoad } from '../providers-section'
import { WINDOWS_NOTES, type EnginesResponse } from '@/lib/ai/jobs/engines'
import { DESKTOP_PC, LAPTOP, makeEngines, NOW, STUDIO } from './engines-fixtures'
import { backgroundWorkerUpdateWords, codexUpdateWords } from '@/lib/environments/types'
import { jobDefinition } from '@/lib/ai/jobs/catalog'

let container: HTMLDivElement
let root: Root
const calls: Array<{ url: string; method: string; body: unknown }> = []
let answer = 'confirmed'
/** What the section reads after a change. */
let enginesNext: () => EnginesResponse = () => makeEngines()
let changed = 0

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET'
  calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  if (url === LOCAL_MODELS_URL && method === 'POST') return json({ request: { id: 'r1', status: 'pending' } })
  if (url === `${LOCAL_MODELS_URL}/r1`) return json({ request: { id: 'r1', status: answer, message: null } })
  if (url === ENGINES_URL) return json(enginesNext())
  if (url === '/api/account/chatgpt-connection' && method === 'DELETE') return json({ ok: true })
  return json({}, 404)
})

/** The page's part: the providers it read, and a read again on a change (./models-view.tsx does the same). */
function Harness({ initial }: { initial: EnginesLoad }) {
  const [load, setLoad] = useState<EnginesLoad>(initial)
  const onChanged = () => {
    changed++
    void fetch(ENGINES_URL)
      .then((r) => r.json())
      .then((data: EnginesResponse) => setLoad({ kind: 'ready', data }))
  }
  return h(ProvidersSection, { load, onChanged })
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve()
  })
}

async function mount(initial: EnginesResponse | EnginesLoad) {
  const load: EnginesLoad = 'kind' in initial ? initial : { kind: 'ready', data: initial }
  await act(async () => root.render(h(Harness, { initial: load })))
  await flush()
}

async function remount(initial: EnginesResponse) {
  act(() => root.unmount())
  root = createRoot(container)
  await mount(initial)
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

const provider = (selector: string) => container.querySelector<HTMLElement>(`[data-providers-list] ${selector}`)
const serverRow = (deviceId: string, server: string) => provider(`[data-provider="server"][data-provider-device="${deviceId}"][data-provider-server="${server}"]`)
const agentRow = (deviceId: string, agent = 'claude-code') => provider(`[data-provider="agent"][data-provider-device="${deviceId}"][data-provider-agent="${agent}"]`)
const detail = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-provider-detail]')!

async function openMenu() {
  await click(container.querySelector('[data-provider-add]')!)
  return document.querySelector<HTMLElement>('[data-provider-add-menu]')!
}
const entry = (id: string) => document.querySelector<HTMLElement>(`[data-provider-add-entry="${id}"]`)

beforeEach(() => {
  calls.length = 0
  answer = 'confirmed'
  changed = 0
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

describe('Where work can run', () => {
  it('heading, one sentence and Add provider (24px); one quiet line when the providers can’t be read; a placeholder while they load', async () => {
    await mount(makeEngines())
    const section = container.querySelector('[data-providers]')!
    expect(section.querySelector('h2')?.textContent).toBe('Where work can run')
    expect(section.textContent).toContain('Your computers’ models and plans stay yours.')
    expect(container.querySelector('[data-provider-add]')?.className).toContain('h-6')
    act(() => root.unmount())
    root = createRoot(container)
    await mount({ kind: 'failed' })
    expect(container.querySelector('[data-providers-note="failed"]')?.textContent).toBe('Your providers can’t be shown right now.')
    expect(container.querySelector('[data-provider-add]')).toBeNull()
    expect(container.querySelector('[data-providers-list]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    await mount({ kind: 'loading' })
    expect(container.querySelector('[aria-label="Loading"]')).not.toBeNull()
    expect(container.querySelector<HTMLButtonElement>('[data-provider-add]')!.disabled).toBe(true)
  })

  it('the configured rows, from the engines answer: our models, then each computer’s servers in use', async () => {
    await mount(makeEngines())
    const rows = [...container.querySelectorAll('[data-providers-list] > li')].map((li) => li.querySelector('[data-provider-name]')?.textContent)
    expect(rows).toEqual(['Our models', 'Ollama on Studio computer', `${serverName()} on Studio computer`])
    // The laptop (offline, nothing found) and the Windows PC have no row: Add provider says why (below).
    expect(provider(`[data-provider-device="${LAPTOP}"]`)).toBeNull()
    expect(provider(`[data-provider-device="${DESKTOP_PC}"]`)).toBeNull()
  })

  it('our models: the cost; the own-key warning only for an admin, behind Manage', async () => {
    await mount(makeEngines())
    const ours = provider('[data-provider="ours"]')!
    expect(ours.querySelector('[data-engine-cost]')?.textContent).toBe('$4.12 in the last 30 days')
    expect(ours.querySelector('[data-provider-manage]')).toBeNull()
    expect(container.querySelector('[data-engine-own-key-warning]')).toBeNull()
    await remount(makeEngines({ admin: true }))
    const admin = provider('[data-provider="ours"]')!
    expect(detail(admin).hidden).toBe(true)
    await click(admin.querySelector('[data-provider-manage]')!)
    expect(detail(admin).hidden).toBe(false)
    expect(admin.querySelector('[data-provider-manage]')?.getAttribute('aria-expanded')).toBe('true')
    expect(detail(admin).querySelector('[data-engine-own-key-warning]')?.textContent).toContain('anthropic: 3 calls on credits')
  })

  it('ChatGPT: connected, a row with its email and Disconnect (a DELETE); not connected, Add provider’s connect link', async () => {
    await mount(makeEngines({ connected: true }))
    const chatgpt = provider('[data-provider="chatgpt"]')!
    expect(chatgpt.textContent).toContain('sam.rivera@example.com')
    expect(chatgpt.textContent).toContain('Connected')
    expect(detail(chatgpt).textContent).toContain('Coding can’t')
    await click(chatgpt.querySelector('[data-provider-manage]')!)
    await click(chatgpt.querySelector('[data-engine-chatgpt="disconnect"]')!)
    expect(calls.some((c) => c.url === '/api/account/chatgpt-connection' && c.method === 'DELETE')).toBe(true)
    expect(changed).toBe(1)
    await remount(makeEngines())
    expect(provider('[data-provider="chatgpt"]')).toBeNull()
    await openMenu()
    expect(entry('chatgpt')?.getAttribute('data-provider-add-href')).toBe(CHATGPT_CONNECT_HREF)
  })

  it('ChatGPT: a free account sees one line and nothing to manage; an account that can do neither sees nothing', async () => {
    await mount(makeEngines({ plan: 'chatgpt' }))
    const chatgpt = provider('[data-provider="chatgpt"]')!
    expect(chatgpt.textContent).toContain('runs on your ChatGPT plan')
    expect(chatgpt.querySelector('[data-provider-manage]')).toBeNull()
    expect(container.querySelector('[data-engine-chatgpt]')).toBeNull()
    await remount(makeEngines({ plan: 'free' as never }))
    expect(provider('[data-provider="chatgpt"]')).toBeNull()
    expect(addEntries(makeEngines({ plan: 'free' as never })).some((e) => e.id === 'chatgpt')).toBe(false)
  })

  it('a server row: online, its models; opened, "Added by you", the model the computer’s agent uses and Use our models', async () => {
    await mount(makeEngines())
    const ollama = serverRow(STUDIO, 'ollama')!
    expect(ollama.querySelector('[data-provider-line]')?.textContent).toBe('2 models · Online')
    const open = detail(ollama)
    expect(open.querySelector('[data-engine-local-in-use]')?.textContent).toBe('The agent on this computer: qwen3:32b on Ollama')
    expect(open.querySelector('[data-engine-model="qwen3:32b"]')?.getAttribute('data-in-use')).toBe('yes')
    expect(open.querySelector('[data-engine-use-ours]')).not.toBeNull()
    expect(open.querySelector('[data-engine-added-by-you]')).toBeNull()
    expect(open.querySelector('[data-engine-on-network]')).toBeNull()
    const added = detail(serverRow(STUDIO, 'http://192.168.1.20:11434')!)
    expect(added.querySelector('[data-engine-added-by-you]')?.textContent).toBe('Added by you')
    expect(added.querySelector('[data-engine-on-network]')?.textContent).toBe('On your network: for the agent on this computer only')
    // Said once: the agent's model is the Ollama row's.
    expect(added.querySelector('[data-engine-local-in-use]')).toBeNull()
    expect(container.querySelector('[data-engine-network-model]')).toBeNull()
  })

  it('the agent on a network server: one sentence why jobs can’t use it (S1)', async () => {
    const data = makeEngines()
    data.computers = data.computers.map((c) =>
      c.deviceId === STUDIO && c.localModels ? { ...c, localModels: { ...c.localModels, chosen: { server: 'http://192.168.1.20:11434', model: 'qwen3-coder:30b' } } } : c,
    )
    await mount(data)
    expect(detail(serverRow(STUDIO, 'http://192.168.1.20:11434')!).querySelector('[data-engine-network-model]')?.textContent).toMatch(/another machine on its network/)
  })

  it('the jobs thinking on a computer’s model are said on the server its agent uses (phase 4)', async () => {
    await mount(makeEngines({ localJobsOn: STUDIO }))
    const lines = [...container.querySelectorAll('[data-engine-local-jobs]')]
    expect(lines).toHaveLength(1)
    expect(serverRow(STUDIO, 'ollama')!.querySelector('[data-engine-local-jobs]')?.textContent).toMatch(/^Thinking on its model: .+, .+\.$/)
  })

  it('picking a model only asks the computer, then shows its answer', async () => {
    await mount(makeEngines())
    const ollama = serverRow(STUDIO, 'ollama')!
    await click(ollama.querySelector('[data-provider-manage]')!)
    await click(ollama.querySelector('[data-engine-model="gpt-oss:20b"]')!)
    expect(calls.find((c) => c.method === 'POST')).toEqual({ url: LOCAL_MODELS_URL, method: 'POST', body: { deviceId: STUDIO, server: 'ollama', model: 'gpt-oss:20b' } })
    await flush()
    expect(serverRow(STUDIO, 'ollama')!.querySelector('[data-engine-ask]')?.getAttribute('data-engine-ask')).toBe('confirmed')
    // A yes reads the providers (and, on the page, the jobs) again.
    expect(changed).toBe(1)
  })

  it('a no on the computer changes nothing and says so', async () => {
    answer = 'declined'
    await mount(makeEngines())
    await click(serverRow(STUDIO, 'ollama')!.querySelector('[data-engine-use-ours]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, server: 'relay', model: null })
    await flush()
    expect(serverRow(STUDIO, 'ollama')!.querySelector('[data-engine-ask]')?.textContent).toContain('said no')
    expect(changed).toBe(0)
  })

  it('a server jobs may use: Turn off asks the computer to take the yes back', async () => {
    const data = makeEngines()
    data.computers = data.computers.map((c) =>
      c.deviceId === STUDIO && c.localModels
        ? { ...c, localModelPerJob: true, localModels: { ...c.localModels, servers: c.localModels.servers.map((s) => (s.id === 'ollama' ? { ...s, allowed: true } : s)) } }
        : c,
    )
    await mount(data)
    const ollama = serverRow(STUDIO, 'ollama')!
    expect(ollama.textContent).toContain('For jobs')
    expect(ollama.querySelector('[data-engine-server-jobs]')?.getAttribute('data-engine-server-jobs')).toBe('allowed')
    await click(ollama.querySelector('[data-engine-server-jobs-off]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, serverForJobs: { server: 'ollama', jobs: false } })
  })
})

describe('Add provider', () => {
  it('lists what isn’t configured: the plan, a server by address, and why a computer has nothing to add', async () => {
    await mount(makeEngines())
    await openMenu()
    const ids = [...document.querySelectorAll('[data-provider-add-entry]')].map((e) => e.getAttribute('data-provider-add-entry'))
    expect(ids).toEqual([
      'chatgpt',
      `address:${STUDIO}`,
      `agent:${STUDIO}:copilot`,
      `computer:${LAPTOP}`,
      `agent:${LAPTOP}:claude-code`,
      `agent:${LAPTOP}:codex`,
      `agent:${LAPTOP}:copilot`,
      `computer:${DESKTOP_PC}`,
    ])
    // GitHub Copilot needs an app at least 0.2.127: the studio's (0.2.118) is too old for it.
    expect(entry(`agent:${STUDIO}:copilot`)?.getAttribute('data-disabled')).toBe('true')
    expect(entry(`agent:${STUDIO}:copilot`)?.textContent).toContain('GitHub Copilot on Studio computer')
    expect(entry(`agent:${STUDIO}:copilot`)?.textContent).toContain('Update the Native Intelligence app on Studio computer to use GitHub Copilot for these jobs.')
    expect(entry(`agent:${LAPTOP}:copilot`)?.textContent).toContain(backgroundWorkerUpdateWords('copilot', 'Travel laptop'))
    // A coding agent the laptop doesn't offer is listed all the same, not pickable, with how it gets there.
    expect(entry(`agent:${LAPTOP}:claude-code`)?.getAttribute('data-disabled')).toBe('true')
    expect(entry(`agent:${LAPTOP}:claude-code`)?.textContent).toContain('Claude Code on Travel laptop')
    expect(entry(`agent:${LAPTOP}:claude-code`)?.textContent).toContain('Update the Native Intelligence app on Travel laptop to use Claude Code from here.')
    expect(entry(`agent:${LAPTOP}:codex`)?.textContent).toContain(codexUpdateWords('Travel laptop'))
    expect(entry(`computer:${LAPTOP}`)?.getAttribute('data-disabled')).toBe('true')
    expect(entry(`computer:${LAPTOP}`)?.textContent).toMatch(/Last seen .+ Open the Native Intelligence app on it/)
    expect(entry(`computer:${DESKTOP_PC}`)?.getAttribute('data-disabled')).toBe('true')
    expect(entry(`computer:${DESKTOP_PC}`)?.textContent).toContain(WINDOWS_NOTES[0])
    expect(entry(`computer:${DESKTOP_PC}`)?.textContent).not.toMatch(/\bMac\b/)
    // Eight entries (past six): the search box shows.
    expect(document.querySelector('[data-provider-add-menu] input')).not.toBeNull()
  })

  it('a computer whose own agent is on a local model and offers no coding agent: Claude Code is listed with the app update it needs', () => {
    const base = makeEngines()
    const studio = base.computers.find((c) => c.deviceId === STUDIO)!
    const onLocal = {
      ...studio,
      codingAgents: studio.codingAgents.map((a) => ({ ...a, allowed: false })),
      backgroundAgents: [],
      localModels: { ...studio.localModels!, chosen: { server: 'ollama', model: 'qwen3:32b' } },
    }
    const claude = addEntries({ ...base, computers: [onLocal] }).find((e) => e.id === `agent:${STUDIO}:claude-code`)!
    expect(claude).toMatchObject({ name: 'Claude Code on Studio computer', disabled: true, action: null })
    // An app that still wants a tick in its menu (or keeps agents off on a local model): update it.
    expect(claude.description).toBe('Update the Native Intelligence app on Studio computer to use Claude Code from here.')
    for (const appVersion of ['0.2.121', null]) {
      expect(addEntries({ ...base, computers: [{ ...onLocal, appVersion }] }).find((e) => e.id === `agent:${STUDIO}:claude-code`)!.description).toBe(claude.description)
    }
    // An app that offers whatever is installed: it isn't installed there.
    const updated = addEntries({ ...base, computers: [{ ...onLocal, appVersion: '0.2.122' }] }).find((e) => e.id === `agent:${STUDIO}:claude-code`)!
    expect(updated.description).toBe('Claude Code isn’t installed on Studio computer. Install it and sign in there, then add it here.')
  })

  it('no computer at all: one entry, the desktop app', async () => {
    const data = { ...makeEngines({ connected: true }), computers: [] }
    await mount(data)
    await openMenu()
    const ids = [...document.querySelectorAll('[data-provider-add-entry]')].map((e) => e.getAttribute('data-provider-add-entry'))
    expect(ids).toEqual(['computer'])
    expect(entry('computer')?.textContent).toContain('A computer of yours')
    expect(entry('computer')?.getAttribute('data-provider-add-href')).toBe(DESKTOP_DOWNLOAD_HREF)
  })

  it('a server found but not allowed for jobs: picking it asks the computer, and the list shows “Confirm on …” then the answer', async () => {
    answer = 'pending'
    const data = makeEngines()
    data.computers = data.computers.map((c) => (c.deviceId === STUDIO ? { ...c, localModelPerJob: true } : c))
    await mount(data)
    await openMenu()
    const ollama = entry(`server:${STUDIO}:ollama`)!
    expect(ollama.textContent).toContain('Ollama on Studio computer')
    expect(ollama.textContent).toContain('Let jobs use its 2 models. Studio computer asks you to confirm.')
    await click(ollama)
    expect(calls.find((c) => c.method === 'POST')).toEqual({ url: LOCAL_MODELS_URL, method: 'POST', body: { deviceId: STUDIO, serverForJobs: { server: 'ollama', jobs: true } } })
    const pending = container.querySelector('[data-provider-pending]')!
    expect(pending.textContent).toContain('Ollama on Studio computer')
    expect(pending.querySelector('[data-engine-ask]')?.textContent?.trim()).toBe('Confirm on Studio computer…')
    // Nothing else can be added meanwhile.
    expect(container.querySelector<HTMLButtonElement>('[data-provider-add]')!.disabled).toBe(true)
  })

  it('Claude Code with background jobs off: listed with its confirm; Codex on an older app listed, not pickable, with the update sentence', async () => {
    answer = 'pending'
    await mount(makeEngines({ background: 'off' }))
    expect(agentRow(STUDIO)).toBeNull()
    await openMenu()
    const claude = entry(`agent:${STUDIO}:claude-code`)!
    expect(claude.textContent).toContain('Claude Code on Studio computer')
    expect(claude.textContent).toContain('Studio computer asks you to confirm, then checks it is signed in and sends a test message.')
    const codex = entry(`agent:${STUDIO}:codex`)!
    expect(codex.getAttribute('data-disabled')).toBe('true')
    expect(codex.textContent).toContain(codexUpdateWords('Studio computer'))
    await click(codex)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await click(claude)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, backgroundAgent: { worker: 'claude-code', allow: true } })
    expect(container.querySelector('[data-provider-pending] [data-engine-ask]')?.getAttribute('data-engine-ask')).toBe('waiting')
  })

  it.each([
    ['declined', 'Your computer said no, so nothing changed.'],
    ['expired', 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?'],
    ['failed', 'Your computer couldn’t make that change.'],
  ])('an ask from the menu answered %s says so in the list', async (status, words) => {
    answer = status
    await mount(makeEngines({ background: 'off' }))
    await openMenu()
    await click(entry(`agent:${STUDIO}:claude-code`)!)
    await flush()
    const line = container.querySelector('[data-provider-pending] [data-engine-ask]')!
    expect(line.getAttribute('data-engine-ask')).toBe(status)
    expect(line.textContent).toBe(words)
    expect(changed).toBe(0)
  })

  it('an ask from the menu answered yes: the providers are read again and the new row takes the pending one’s place', async () => {
    enginesNext = () => makeEngines({ background: 'on' })
    await mount(makeEngines({ background: 'off' }))
    await openMenu()
    await click(entry(`agent:${STUDIO}:claude-code`)!)
    await flush()
    expect(changed).toBe(1)
    expect(calls.some((c) => c.url === ENGINES_URL)).toBe(true)
    expect(container.querySelector('[data-provider-pending]')).toBeNull()
    expect(agentRow(STUDIO)!.querySelector('[data-provider-name]')?.textContent).toBe('Claude Code on Studio computer')
  })

  it('a model server by address: the form opens in the list; a bad address is refused on the page, a good one is asked for', async () => {
    await mount(makeEngines())
    await openMenu()
    await click(entry(`address:${STUDIO}`)!)
    const form = container.querySelector<HTMLFormElement>(`[data-provider-adding="${STUDIO}"] [data-engine-add-form]`)!
    type(form.querySelector<HTMLInputElement>('[data-engine-add-url]')!, 'https://models.example.com')
    await click(form.querySelector('[data-engine-add-submit]')!)
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('http://')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    type(form.querySelector<HTMLInputElement>('[data-engine-add-url]')!, 'http://192.168.1.30:1234/v1/')
    type(form.querySelector<HTMLInputElement>('[data-engine-add-model]')!, 'mistral-small')
    await click(form.querySelector('[data-engine-add-submit]')!)
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ deviceId: STUDIO, server: 'http://192.168.1.30:1234', model: 'mistral-small' })
  })

  it('past six entries, a search box that narrows them', async () => {
    const base = makeEngines({ background: 'off' })
    const studio = base.computers.find((c) => c.deviceId === STUDIO)!
    const copies = [1, 2, 3].map((n) => ({ ...studio, deviceId: `${STUDIO}-${n}`, name: `Studio ${n}` }))
    const data = { ...base, computers: [...base.computers, ...copies] }
    expect(addEntries(data).length).toBeGreaterThan(ADD_SEARCH_AFTER)
    await mount(data)
    await openMenu()
    const search = document.querySelector<HTMLInputElement>('[data-provider-add-menu] input')!
    expect(search).not.toBeNull()
    type(search, 'Studio 2')
    await flush()
    const shown = [...document.querySelectorAll('[data-provider-add-entry]')].map((e) => e.getAttribute('data-provider-add-entry'))
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.every((id) => id!.includes(`${STUDIO}-2`))).toBe(true)
  })

  it('nothing left to add: one line', async () => {
    // The plan connected; one computer, offline, whose servers are all in use: nothing to add, and it has its rows.
    const base = makeEngines({ connected: true })
    // Every coding agent we know is offered there.
    const data = {
      ...base,
      computers: base.computers.filter((c) => c.deviceId === STUDIO).map((c) => ({ ...c, online: false, codingAgents: c.codingAgents.map((a) => ({ ...a, allowed: true })) })),
    }
    expect(addEntries(data)).toEqual([])
    await mount(data)
    await openMenu()
    expect(document.querySelector('[data-provider-add-empty]')?.textContent).toBe(NOTHING_TO_ADD)
    expect(document.querySelector('[data-provider-add-entry]')).toBeNull()
  })
})

describe('Background jobs on a computer’s own agent (phase 5)', () => {
  const askLine = () => agentRow(STUDIO)!.querySelector('[data-engine-background-agent="claude-code"] [data-engine-ask]')

  it('On: a row “Claude Code on <computer>” with the jobs using it; opened, Turn off (no confirm there), followed until it’s done', async () => {
    enginesNext = () => makeEngines({ background: 'off' })
    await mount(makeEngines({ background: 'on' }))
    const row = agentRow(STUDIO)!
    expect(row.querySelector('[data-provider-line]')?.textContent).toBe(`Used by ${jobDefinition('dreamer').label}, ${jobDefinition('helpers').label} · Online`)
    const agent = row.querySelector('[data-engine-background-agent="claude-code"]')!
    expect(agent.textContent).toContain('Claude Code · Background jobs: On')
    expect(agent.querySelector('[data-engine-background-jobs]')?.textContent).toBe(`Used by: ${jobDefinition('dreamer').label}, ${jobDefinition('helpers').label}`)
    // Its coding agents, as the computer reports them.
    expect(row.querySelector('[data-engine-agent="claude-code"]')?.textContent).toContain('starts new coding')
    expect(row.querySelector('[data-engine-agent="codex"]')?.getAttribute('data-allowed')).toBe('yes')
    await click(row.querySelector('[data-provider-manage]')!)
    await click(agent.querySelector('[data-engine-background-off]')!)
    expect(calls.find((c) => c.method === 'POST')).toEqual({
      url: LOCAL_MODELS_URL,
      method: 'POST',
      body: { deviceId: STUDIO, backgroundAgent: { worker: 'claude-code', allow: false } },
    })
    await flush()
    expect(calls.some((c) => c.url === `${LOCAL_MODELS_URL}/r1`)).toBe(true)
    // A yes reads the providers again: now Off, so the row is gone (Add provider lists it).
    expect(calls.some((c) => c.url === ENGINES_URL)).toBe(true)
    expect(agentRow(STUDIO)).toBeNull()
  })

  it('turning it off, while the computer answers: “Turning it off on …”', async () => {
    answer = 'pending'
    await mount(makeEngines({ background: 'on' }))
    await click(agentRow(STUDIO)!.querySelector('[data-engine-background-off]')!)
    expect(askLine()?.textContent?.trim()).toBe('Turning it off on Studio computer…')
    expect(agentRow(STUDIO)!.querySelector<HTMLButtonElement>('[data-engine-background-off]')!.disabled).toBe(true)
  })

  it('an agent that can’t run background jobs there (Codex on an older app) shows its reason only', async () => {
    await mount(makeEngines({ background: 'on' }))
    const codex = agentRow(STUDIO)!.querySelector('[data-engine-background-agent="codex"]')!
    expect(codex.textContent).toBe(codexUpdateWords('Studio computer'))
    expect(codex.querySelector('button')).toBeNull()
  })

  it('nothing to say: no agent row and no Background jobs anywhere', async () => {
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

/** The added server's name, as the computer's app reports it (cleanLocalModels names an added server). */
function serverName(): string {
  const studio = makeEngines().computers.find((c) => c.deviceId === STUDIO)!
  return studio.localModels!.servers.find((s) => s.id === 'http://192.168.1.20:11434')!.name
}

describe('a computer whose agent’s model is gone or unreadable', () => {
  const withChosen = (chosen: { server: string | null; model: string | null } | null) => {
    const data = makeEngines()
    return {
      ...data,
      computers: data.computers.map((c) => (c.deviceId === STUDIO ? { ...c, localModels: { ...c.localModels!, servers: [], chosen } } : c)),
    } as EnginesResponse
  }
  const line = (chosen: Parameters<typeof withChosen>[0]) => strandedModel(withChosen(chosen).computers.find((c) => c.deviceId === STUDIO)!)

  it('says which model, and that its app is gone; nothing when a server row shows it or our models are used', () => {
    expect(line({ server: 'ollama', model: 'qwen3:14b' })).toBe('Its agent uses qwen3:14b, and Ollama isn’t on this Mac any more')
    expect(line(null)).toBe('The model its agent uses can’t be read any more')
    expect(line({ server: null, model: null })).toBeNull()
    expect(makeEngines().computers.map(strandedModel)).toEqual([null, null, null])
  })

  it('Use our models asks the computer, and a yes takes the row away', async () => {
    await mount(withChosen({ server: 'ollama', model: 'qwen3:14b' }))
    const row = provider('[data-provider="stranded"]')!
    expect(row.querySelector('[data-provider-name]')!.textContent).toBe('Studio computer')
    calls.length = 0
    answer = 'confirmed'
    enginesNext = () => withChosen({ server: null, model: null })
    await click(row.querySelector('[data-engine-use-ours]')!)
    expect(calls[0]).toMatchObject({ url: LOCAL_MODELS_URL, method: 'POST', body: { deviceId: STUDIO, server: 'relay', model: null } })
  })
})
