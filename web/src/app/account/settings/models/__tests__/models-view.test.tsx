// @vitest-environment jsdom
/**
 * Settings › Models (../models-view.tsx) against a stubbed /api/account/ai-jobs
 * and its activity route. The jobs are the real catalog's, built by the real
 * buildAiJobsResponse (./fixtures.ts); only the plan, settings and costs are
 * made up.
 *  - every group in order, a group with nothing left out, the cost when known;
 *  - a pick saves at once (PUT with the job's body) and shows; a refused save
 *    puts the old pick back and says why; Reset is a DELETE;
 *  - a locked job and a fixed service show their value, with no control;
 *  - before the database holds settings, only the main agent can be saved;
 *  - on the ChatGPT free tier, the plan's model and no picker;
 *  - Activity: its rows, an empty line, a quiet line when the route fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => h('a', { href, ...rest }, children),
}))

import { ModelsView } from '../models-view'
import type { AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { JOB_CATALOG, jobDefinition, type JobKey } from '@/lib/ai/jobs/catalog'
import { ANA_LAPTOP, ANA_STUDIO, CODEX_BACKGROUND_REASON, jobAfterReset, jobAfterSave, makeActivity, makeResponse, makeWaiting, modelId, type FixturePick } from './fixtures'
import { LOCAL_MODEL_NOTE, OWN_AGENT_NOTE } from '../job-row'

let container: HTMLDivElement
let root: Root

interface Call {
  url: string
  method: string
  body: unknown
}

const state: {
  get: AiJobsResponse
  put: (key: JobKey, body: { model: string | null; effort: string | null }) => Response
  activity: () => Response
  wait: (id: string, action: string) => Response
  /** A DELETE's answer, by the part it cleared (null: all of it). */
  del: ((key: JobKey, part: string | null) => Response) | null
  calls: Call[]
} = { get: makeResponse(), put: () => new Response('{}'), activity: () => new Response('{}'), wait: () => new Response('{}'), del: null, calls: [] }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET'
  state.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  if (url === '/api/account/ai-jobs/activity') return state.activity()
  if (url === '/api/account/ai-jobs') return json(state.get)
  const waitCall = /^\/api\/account\/ai-jobs\/waits\/([^/]+)\/(run-now|cancel)$/.exec(url)
  if (waitCall && method === 'POST') return state.wait(waitCall[1], waitCall[2])
  const [path, query] = url.replace('/api/account/ai-jobs/', '').split('?')
  const key = path as JobKey
  if (method === 'PUT') return state.put(key, JSON.parse(String(init!.body)))
  if (method === 'DELETE') return state.del ? state.del(key, new URLSearchParams(query ?? '').get('part')) : json({ job: jobAfterReset(key) })
  return json({}, 404)
})

async function flush() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}

async function mount(props: Record<string, unknown> = {}) {
  await act(async () => root.render(h(ModelsView, props)))
  await flush()
}

const row = (key: string) => container.querySelector<HTMLElement>(`[data-job-row="${key}"]`)!
/** A row's picker: the effort one first when it has one, the model one last. */
const trigger = (key: string, what: 'model' | 'effort' = 'model'): HTMLButtonElement | null => {
  const all = [...row(key).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')]
  if (what === 'model') return all.at(-1) ?? null
  return all.length > 1 ? all[0] : null
}
/** What a picker shows (its value, without its screen-reader name). */
const valueOf = (el: Element) => el.querySelector('[data-select-value]')?.textContent ?? ''
/** A control's accessible name, from its aria-labelledby. */
const nameOf = (el: Element) =>
  (el.getAttribute('aria-labelledby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
    .join(', ')
const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
const option = (label: string) => options().find((o) => o.querySelector('[data-option-label]')?.textContent === label)!

async function click(el: HTMLElement) {
  await act(async () => el.click())
  await flush()
}

const MAIN = jobDefinition('main_messages')

beforeEach(() => {
  state.get = makeResponse()
  state.calls = []
  state.put = (key, body) => json({ job: jobAfterSave(key, body) })
  state.activity = () => json(makeActivity())
  state.wait = () => json({ ok: true, status: 'cancelled' })
  state.del = null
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

describe('Jobs', () => {
  it('shows every catalogued job in its group, in order, and the cost when known', async () => {
    await mount()
    const groups = [...container.querySelectorAll('[data-job-group]')].map((g) => g.getAttribute('data-job-group'))
    expect(groups).toEqual(['conversations', 'background', 'skills', 'coding', 'fixed'])
    const rows = [...container.querySelectorAll('[data-job-row]')].map((r) => r.getAttribute('data-job-row'))
    expect(rows).toEqual(JOB_CATALOG.map((j) => j.key))
    expect(row('main_messages').querySelector('[data-job-cost]')?.textContent).toBe('$4.12 in the last 30 days')
    expect(row('main_scheduled').querySelector('[data-job-cost]')?.textContent).toBe('under $0.01 in the last 30 days')
    // No cost known: nothing, not $0.00.
    expect(row('memory').querySelector('[data-job-cost]')).toBeNull()
    expect(valueOf(trigger('dreamer')!)).toBe('Auto · DeepSeek V4 Flash')
    expect(valueOf(trigger('main_messages')!)).toBe('Auto · Claude Haiku 5.5')
  })

  it('each row says where it runs', async () => {
    await mount()
    expect(row('main_messages').querySelector('[data-job-where]')?.textContent).toMatch(/^Runs on /)
    expect(row('dreamer').querySelector('[data-job-where]')?.textContent).toMatch(/^Runs on /)
  })

  it('the engine picker only where more than one engine can really be chosen', async () => {
    const engineTrigger = (key: string) =>
      [...row(key).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find((b) => nameOf(b).includes('engine')) ?? null
    // No plan connected: one engine, no picker anywhere.
    await mount()
    expect(container.querySelectorAll('[data-job-row] button[aria-haspopup="listbox"]').length).toBeGreaterThan(0)
    expect(JOB_CATALOG.some((j) => row(j.key) && engineTrigger(j.key))).toBe(false)
    act(() => root.unmount())
    root = createRoot(container)
    // Connected: drafts can go on the plan, the main agent and coding can't.
    state.get = makeResponse({ planConnected: true })
    await mount()
    expect(engineTrigger('drafts')).not.toBeNull()
    expect(valueOf(engineTrigger('drafts')!)).toBe('Our models')
    expect(engineTrigger('main_messages')).toBeNull()
    expect(JOB_CATALOG.filter((j) => j.group === 'coding').some((j) => engineTrigger(j.key))).toBe(false)
  })

  it('choosing the ChatGPT plan saves the engine, and the plan’s model replaces the pickers', async () => {
    state.get = makeResponse({ planConnected: true })
    state.put = (key, body) => json({ job: jobAfterSave(key, body as never, 'paid', true) })
    await mount()
    const engine = [...row('drafts').querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find((b) => nameOf(b).includes('engine'))!
    await click(engine)
    await click(option('Your ChatGPT plan'))
    const put = state.calls.find((c) => c.method === 'PUT')
    expect(put).toEqual({ url: '/api/account/ai-jobs/drafts', method: 'PUT', body: { engine: 'chatgpt_plan', model: null, effort: null } })
    expect(row('drafts').querySelector('[data-job-value]')).not.toBeNull()
    expect(row('drafts').querySelector('[data-job-where]')?.textContent).toContain('ChatGPT')
  })

  it('leaves out a group with nothing in it', async () => {
    const data = makeResponse()
    state.get = { ...data, groups: data.groups.map((g) => (g.key === 'skills' ? { ...g, jobs: [] } : g)) }
    await mount()
    expect(container.querySelector('[data-job-group="skills"]')).toBeNull()
  })

  it('lists Auto first, then the models; on an unpaid plan the premium ones carry a badge and can’t be picked', async () => {
    state.get = makeResponse({ plan: 'unpaid' })
    await mount()
    await click(trigger('main_messages')!)
    expect(options().map((o) => o.querySelector('[data-option-label]')?.textContent)).toEqual([
      'Auto',
      'Claude Haiku 5.5',
      'Claude Opus 5.5',
      'Claude Sonnet 5.5',
      'GPT-5.6 Terra',
      'GPT-5.6 Luna',
      'DeepSeek V4 Flash',
    ])
    expect(options()[0].textContent).toContain('Claude Haiku 5.5')
    const opus = option('Claude Opus 5.5')
    expect(opus.disabled).toBe(true)
    expect(opus.textContent).toContain('Paid plans')
    expect(option('GPT-5.6 Luna').disabled).toBe(false)
    await click(opus)
    expect(state.calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
  })

  it('saves a pick at once with the job’s body, and marks the row changed', async () => {
    await mount()
    await click(trigger('main_messages')!)
    await click(option('Claude Sonnet 5.5'))
    const put = state.calls.find((c) => c.method === 'PUT')!
    expect(put.url).toBe('/api/account/ai-jobs/main_messages')
    expect(put.body).toEqual({ engine: 'ours', model: modelId('main_messages', 'Claude Sonnet 5.5'), effort: null })
    expect(valueOf(trigger('main_messages')!)).toBe('Claude Sonnet 5.5')
    expect(row('main_messages').querySelector('[data-job-changed]')).not.toBeNull()
    expect(row('main_messages').textContent).toContain('Saved. Its next run uses Claude Sonnet 5.5.')
  })

  it('puts the old pick back when the save is refused, and says why', async () => {
    state.put = () => json({ error: 'nope', code: 'PLAN_REQUIRED' }, 403)
    await mount()
    await click(trigger('main_messages')!)
    await click(option('Claude Opus 5.5'))
    expect(valueOf(trigger('main_messages')!)).toBe('Auto · Claude Haiku 5.5')
    expect(row('main_messages').querySelector('[data-job-changed]')).toBeNull()
    expect(row('main_messages').querySelector('[role="alert"]')?.textContent).toBe('That model needs a paid plan.')
  })

  it('a network failure rolls back too', async () => {
    state.put = () => {
      throw new Error('offline')
    }
    await mount()
    await click(trigger('main_messages')!)
    await click(option('GPT-5.6 Luna'))
    expect(valueOf(trigger('main_messages')!)).toBe('Auto · Claude Haiku 5.5')
    expect(row('main_messages').querySelector('[role="alert"]')?.textContent).toContain('Couldn’t save')
  })

  it('each picker is named by its label and its value together', async () => {
    await mount()
    expect(nameOf(trigger('main_messages')!)).toBe(`${MAIN.label} model, Auto · Claude Haiku 5.5`)
    expect(nameOf(trigger('dreamer', 'effort')!)).toBe(`${jobDefinition('dreamer').label} effort, Auto`)
    expect(trigger('main_messages')!.hasAttribute('aria-label')).toBe(false)
  })

  it('a job that spent nothing in 30 days shows no cost line', async () => {
    state.get = makeResponse({ costs: { main_messages: 0 } })
    await mount()
    expect(row('main_messages').querySelector('[data-job-cost]')).toBeNull()
  })

  it('earlier spend no job can be named for is one line, only when there is some', async () => {
    await mount()
    expect(container.querySelector('[data-models-note="earlier-cost"]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(container)
    state.get = makeResponse({ earlierCost: 2.5 })
    await mount()
    expect(container.querySelector('[data-models-note="earlier-cost"]')?.textContent).toBe('Earlier work, before costs were split by job: $2.50')
  })

  it('the effort offered is the chosen model’s: a model with one level offers only it', async () => {
    state.get = makeResponse({ settings: { helpers: { model: modelId('helpers', 'Claude Haiku 5.5'), effort: 'light' } } })
    await mount()
    await click(trigger('helpers', 'effort')!)
    expect(options().map((o) => o.querySelector('[data-option-label]')?.textContent)).toEqual(['Auto', 'Fast'])
  })

  it('a switch of model drops an effort the new model can’t run', async () => {
    const sonnet = modelId('helpers', 'Claude Sonnet 5.5')
    state.get = makeResponse({ settings: { helpers: { model: modelId('helpers', 'Claude Haiku 5.5'), effort: 'light' } } })
    await mount()
    await click(trigger('helpers')!)
    await click(option('Claude Sonnet 5.5'))
    expect(state.calls.find((c) => c.method === 'PUT')!.body).toEqual({ engine: 'ours', model: sonnet, effort: null })
  })

  it('a saved effort the model can’t run shows Auto (the run uses Auto’s), never a blank control', async () => {
    state.get = makeResponse({ settings: { dreamer: { model: modelId('dreamer', 'Claude Sonnet 5.5'), effort: 'light' } } })
    await mount()
    expect(valueOf(trigger('dreamer', 'effort')!)).toBe('Auto')
  })

  it('a Strong pick says it counts toward the daily Strong limit; a cheaper one says nothing', async () => {
    state.get = makeResponse({ settings: { helpers: { model: modelId('helpers', 'Claude Opus 5.5') }, dreamer: { model: modelId('dreamer', 'Claude Haiku 5.5') } } })
    await mount()
    expect(row('helpers').querySelector('[data-job-cap-note]')?.textContent).toBe(jobDefinition('helpers').dailyCapNote)
    expect(row('dreamer').querySelector('[data-job-cap-note]')).toBeNull()
    expect(row('main_messages').querySelector('[data-job-cap-note]')).toBeNull()
  })

  it('effort is a second control where the job has levels, and saves with the model kept', async () => {
    await mount()
    expect(trigger('main_messages', 'effort')).toBeNull()
    await click(trigger('dreamer', 'effort')!)
    expect(options().map((o) => o.querySelector('[data-option-label]')?.textContent)).toEqual(['Auto', 'Fast', 'Think'])
    await click(option('Fast'))
    expect(state.calls.find((c) => c.method === 'PUT')!.body).toEqual({ engine: 'ours', model: null, effort: 'light' })
  })

  it('Reset on a changed row is a DELETE of the engine part, back to Auto', async () => {
    state.get = makeResponse({ settings: { main_messages: { model: modelId('main_messages', 'Claude Sonnet 5.5') } } })
    await mount()
    expect(valueOf(trigger('main_messages')!)).toBe('Claude Sonnet 5.5')
    const reset = row('main_messages').querySelector<HTMLButtonElement>(`button[aria-label="Reset ${MAIN.label} to Auto"]`)!
    await click(reset)
    const del = state.calls.find((c) => c.method === 'DELETE')!
    expect(del.url).toBe('/api/account/ai-jobs/main_messages?part=engine')
    expect(valueOf(trigger('main_messages')!)).toBe('Auto · Claude Haiku 5.5')
    expect(row('main_messages').querySelector('[data-job-changed]')).toBeNull()
  })

  it('a locked job and a fixed service show their value and reason, with no control', async () => {
    await mount()
    const knowledge = jobDefinition('knowledge')
    expect(trigger('knowledge')).toBeNull()
    expect(row('knowledge').querySelector('[data-job-value]')?.textContent).toBe('DeepSeek V4 Flash')
    expect(row('knowledge').textContent).toContain(knowledge.lockedReason!)
    const services = [...container.querySelectorAll<HTMLElement>('[data-fixed-service]')]
    expect(services.length).toBeGreaterThan(0)
    for (const s of services) expect(s.querySelector('button')).toBeNull()
    expect(container.querySelector('[data-fixed-service="transcription"]')!.textContent).toContain('Deepgram')
  })

  it('a computer with a model picked is offered as “A local model on <computer>” to background jobs only (phase 4)', async () => {
    const engineTrigger = (key: string) =>
      [...row(key).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find((b) => nameOf(b).includes('engine')) ?? null
    state.get = makeResponse({ localComputers: [ANA_STUDIO] })
    state.put = (key, body) => json({ job: jobAfterSave(key, body as never, 'paid', false, [ANA_STUDIO]) })
    await mount()
    // The main agent, meetings, quick asks and coding are never offered it.
    for (const key of ['main_messages', 'main_scheduled', 'meetings', 'quick_asks', 'skills'] as const) if (row(key)) expect(engineTrigger(key)).toBeNull()
    expect(JOB_CATALOG.filter((j) => j.group === 'coding').some((j) => row(j.key) && engineTrigger(j.key))).toBe(false)
    await click(engineTrigger('dreamer')!)
    const local = option('A local model on Ana’s Studio')
    expect(local.textContent).toContain('qwen3:32b')
    await click(local)
    expect(state.calls.find((c) => c.method === 'PUT')).toEqual({
      url: '/api/account/ai-jobs/dreamer',
      method: 'PUT',
      body: { engine: 'local', model: null, effort: null, deviceId: ANA_STUDIO.deviceId },
    })
    // The model and computer replace the pickers; the rule and the one sentence show.
    expect(row('dreamer').querySelector('[data-job-local]')?.textContent).toBe('qwen3:32b')
    expect(row('dreamer').querySelector('[data-job-where]')?.textContent).toBe('Runs on qwen3:32b on Ana’s Studio')
    expect(row('dreamer').querySelector('[data-job-local-note]')?.textContent).toBe(LOCAL_MODEL_NOTE)
    expect(row('dreamer').querySelector('[data-job-rule]')).not.toBeNull()
  })

  describe('the person’s own Claude Code (phase 5)', () => {
    const AGENTS = [ANA_LAPTOP]
    const ON_AGENT: FixturePick = { engine: 'claude_code', deviceId: ANA_LAPTOP.deviceId }
    const DREAMER = jobDefinition('dreamer')
    const engineTrigger = (key: string) =>
      [...row(key).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find((b) => nameOf(b).includes('engine')) ?? null
    const named = (key: string, what: string) =>
      [...row(key).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find((b) => nameOf(b).startsWith(`${jobDefinition(key as JobKey).label} ${what}`))!
    const putAgent = () => (state.put = (key, body) => json({ job: jobAfterSave(key, body as never, 'paid', false, undefined, AGENTS) }))

    it('the engine picker offers “Your Claude Code on <computer>”, Codex shown with its reason and not pickable; choosing saves the agent and its computer', async () => {
      state.get = makeResponse({ ownAgentDevices: AGENTS })
      putAgent()
      await mount()
      for (const key of ['main_messages', 'meetings', 'quick_asks'] as const) if (row(key)) expect(engineTrigger(key)).toBeNull()
      await click(engineTrigger('dreamer')!)
      const own = option('Your Claude Code on Ana’s MacBook')
      expect(own).toBeDefined()
      const codex = option('Codex')
      expect(codex.hasAttribute('disabled')).toBe(true)
      expect(codex.textContent).toContain(CODEX_BACKGROUND_REASON)
      await click(own)
      expect(state.calls.find((c) => c.method === 'PUT')).toEqual({
        url: '/api/account/ai-jobs/dreamer',
        method: 'PUT',
        body: { engine: 'claude_code', model: null, effort: null, deviceId: ANA_LAPTOP.deviceId },
      })
      expect(row('dreamer').querySelector('[data-job-where]')?.textContent).toBe('Runs on your Claude Code on Ana’s MacBook')
      expect(valueOf(named('dreamer', 'model'))).toBe('Claude Code’s default')
      expect(valueOf(named('dreamer', 'effort'))).toBe('Auto')
      expect(row('dreamer').querySelector('[data-job-own-note]')?.textContent).toBe(OWN_AGENT_NOTE)
      expect(OWN_AGENT_NOTE).toBe('Runs with your Claude subscription, with Native Intelligence’s tools only: it can’t send, share or post anything, or reach the web.')
      expect(LOCAL_MODEL_NOTE).toMatch(/can’t send, share or post anything, or reach the web\.$/)
      expect(row('dreamer').querySelector('[data-job-rule]')).not.toBeNull()
    })

    it('no computer said yes: no own-agent option, no Codex line, nothing said about it', async () => {
      await mount()
      expect(container.textContent).not.toContain('Your Claude Code on')
      expect(container.querySelector('[data-job-own-note]')).toBeNull()
      expect(engineTrigger('dreamer')).toBeNull()
    })

    it('a chosen agent: its model from that computer (null is its default) and its effort; each change saves the agent kept', async () => {
      state.get = makeResponse({ ownAgentDevices: AGENTS, settings: { dreamer: { ...ON_AGENT, model: 'sonnet', effort: 'high' } } })
      putAgent()
      await mount()
      expect(valueOf(named('dreamer', 'model'))).toBe('Sonnet')
      expect(valueOf(named('dreamer', 'effort'))).toBe('High')
      await click(named('dreamer', 'model'))
      expect(options().map((o) => o.querySelector('[data-option-label]')?.textContent)).toEqual(['Claude Code’s default', 'Opus', 'Sonnet', 'Haiku'])
      await click(option('Opus'))
      expect(state.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ engine: 'claude_code', model: 'opus', effort: 'high', deviceId: ANA_LAPTOP.deviceId })
      await click(named('dreamer', 'model'))
      await click(option('Claude Code’s default'))
      expect(state.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ engine: 'claude_code', model: null, effort: 'high', deviceId: ANA_LAPTOP.deviceId })
      await click(named('dreamer', 'effort'))
      await click(option('Auto'))
      expect(state.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ engine: 'claude_code', model: null, effort: null, deviceId: ANA_LAPTOP.deviceId })
    })

    it('a problem with the agent is said plainly', async () => {
      const data = makeResponse({ ownAgentDevices: AGENTS, settings: { dreamer: ON_AGENT } })
      const problem = 'Ana’s MacBook took back its yes for background jobs, so the next run follows the rule below.'
      state.get = {
        ...data,
        groups: data.groups.map((g) => ({ ...g, jobs: g.jobs.map((j) => (j.key === 'dreamer' ? { ...j, ownAgent: { ...j.ownAgent!, problem } } : j)) })),
      }
      await mount()
      expect(row('dreamer').querySelector('[data-job-own-problem]')?.textContent).toBe(problem)
      expect(row('dreamer').querySelector('[data-job-own-note]')?.textContent).toBe(OWN_AGENT_NOTE)
    })

    it('a save the computer hasn’t allowed shows the server’s sentence, and the old pick comes back', async () => {
      state.get = makeResponse({ ownAgentDevices: AGENTS })
      const message = 'Claude Code on Ana’s MacBook hasn’t said yes to background jobs. Ask it on the Engines tab.'
      state.put = () => json({ error: message, code: 'AGENT_NOT_ALLOWED' }, 403)
      await mount()
      await click(engineTrigger('dreamer')!)
      await click(option('Your Claude Code on Ana’s MacBook'))
      expect(row('dreamer').querySelector('[role="alert"]')?.textContent).toBe(message)
      expect(row('dreamer').querySelector('[data-job-own-note]')).toBeNull()
    })

    it('engine and rule both set: the row’s Reset clears the engine (?part=engine), the rule control’s own button clears the rule (?part=rule)', async () => {
      const withRule: FixturePick = { ...ON_AGENT, rule: { ifUnavailable: 'skip' } }
      state.get = makeResponse({ ownAgentDevices: AGENTS, settings: { dreamer: withRule } })
      state.del = (key, part) => json({ job: part === 'rule' ? jobAfterReset(key, 'paid', ON_AGENT, AGENTS) : jobAfterReset(key, 'paid', undefined, AGENTS) })
      await mount()
      const rowReset = () => row('dreamer').querySelector<HTMLButtonElement>(`button[aria-label="Reset ${DREAMER.label} to Auto"]`)
      const ruleReset = () => row('dreamer').querySelector<HTMLButtonElement>('[data-job-rule-reset]')
      expect(rowReset()).not.toBeNull()
      expect(ruleReset()?.textContent).toBe('Use the job’s own rule')
      // Never two buttons that say the same thing.
      expect([...row('dreamer').querySelectorAll('button')].filter((b) => b.textContent === 'Reset')).toHaveLength(1)
      await click(ruleReset()!)
      expect(state.calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/account/ai-jobs/dreamer?part=rule' })
      expect(ruleReset()).toBeNull()
      expect(row('dreamer').querySelector('[data-job-where]')?.textContent).toBe('Runs on your Claude Code on Ana’s MacBook')
      await click(rowReset()!)
      expect(state.calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/account/ai-jobs/dreamer?part=engine' })
      expect(row('dreamer').querySelector('[data-job-rule]')).toBeNull()
    })

    it('only the engine set: one Reset, the row’s; the rule control offers none', async () => {
      state.get = makeResponse({ ownAgentDevices: AGENTS, settings: { dreamer: ON_AGENT } })
      await mount()
      expect(row('dreamer').querySelector(`button[aria-label="Reset ${DREAMER.label} to Auto"]`)).not.toBeNull()
      expect(row('dreamer').querySelector('[data-job-rule-reset]')).toBeNull()
    })

    it('a rule change sends only the rule: the server keeps the agent (a PUT changes only the parts it names)', async () => {
      state.get = makeResponse({ ownAgentDevices: AGENTS, settings: { dreamer: { ...ON_AGENT, model: 'opus' } } })
      putAgent()
      await mount()
      const kind = row('dreamer').querySelector<HTMLButtonElement>('[data-job-rule] button[aria-haspopup="listbox"]')!
      await click(kind)
      await click(option('Skip this run'))
      expect(state.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({
        ifUnavailable: 'skip',
        waitMinutes: null,
        waitThen: null,
      })
    })
  })

  it('no computer with a model picked: no local option, and nothing said about it (phase 4)', async () => {
    await mount()
    expect(container.textContent).not.toContain('A local model on')
    expect(container.querySelector('[data-job-local-note]')).toBeNull()
  })

  it('a job on a computer has its rule for when that computer isn’t available, preselected and said in plain words (phase 3)', async () => {
    await mount()
    const rule = row('computer_coding').querySelector<HTMLElement>('[data-job-rule]')!
    expect(rule.textContent).toContain('If that computer isn’t available:')
    const pickers = [...rule.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')]
    expect(pickers.map(valueOf)).toEqual(['Wait up to', '6 hours', 'then skip this run'])
    expect(rule.querySelector('[data-job-rule-default]')?.textContent).toBe(
      'Its default. When you start it: wait up to 6 hours for it, then skip this run. From an action or a loop: skip this run.',
    )
    // Only a job on a computer: nothing on our servers' jobs.
    expect(container.querySelectorAll('[data-job-rule]')).toHaveLength(1)
    expect(container.textContent).not.toMatch(/\bMac\b/)
  })

  it('a pick saves the rule alone at once; a coding fall back is an offer; Reset is a DELETE of the rule part', async () => {
    state.put = (key, body) =>
      json({ job: jobAfterSave(key, { rule: body as unknown as { ifUnavailable: 'wait'; waitMinutes: number; waitThen: 'fallback' } }) })
    await mount()
    const pickers = () => [...row('computer_coding').querySelectorAll<HTMLButtonElement>('[data-job-rule] button[aria-haspopup="listbox"]')]
    await click(pickers()[1])
    await click(option('1 hour'))
    expect(state.calls.find((c) => c.method === 'PUT')).toMatchObject({ url: '/api/account/ai-jobs/computer_coding', body: { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'skip' } })
    await click(pickers()[2])
    expect(options().map((o) => o.querySelector('[data-option-label]')?.textContent)).toEqual(['then offer our models', 'then skip this run'])
    await click(option('then offer our models'))
    expect(state.calls.filter((c) => c.method === 'PUT').at(-1)!.body).toEqual({ ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'fallback' })
    expect(pickers().map(valueOf)).toEqual(['Wait up to', '1 hour', 'then offer our models'])
    const reset = row('computer_coding').querySelector<HTMLButtonElement>('[data-job-rule] button[aria-label^="Reset"]')!
    await click(reset)
    expect(state.calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/account/ai-jobs/computer_coding?part=rule' })
    // Only the rule was set: one Reset, the rule control's, and none on the row.
    expect(row('computer_coding').querySelector(`button[aria-label="Reset ${jobDefinition('computer_coding').label} to Auto"]`)).toBeNull()
    expect(pickers().map(valueOf)).toEqual(['Wait up to', '6 hours', 'then skip this run'])
  })

  it('before settings can be saved, the rule is words, with no control', async () => {
    state.get = makeResponse({ settingsAvailable: false })
    await mount()
    const rule = row('computer_coding').querySelector<HTMLElement>('[data-job-rule]')!
    expect(rule.querySelector('button')).toBeNull()
    expect(rule.querySelector('[data-job-rule-words]')?.textContent).toBe('If that computer isn’t available: wait up to 6 hours, then skip this run.')
  })

  it('the Auto row’s line explains a rule when Auto follows one', async () => {
    await mount()
    await click(trigger('helpers')!)
    expect(option('Auto').closest('[role="option"]')!.textContent).toContain(jobDefinition('helpers').autoNote!)
  })

  it('before settings can be saved, only the main agent has a control, said once', async () => {
    state.get = makeResponse({ settingsAvailable: false })
    await mount()
    expect(container.querySelectorAll('[data-models-note="unavailable"]')).toHaveLength(1)
    expect(trigger('main_messages')).not.toBeNull()
    expect(trigger('dreamer')).toBeNull()
    expect(row('dreamer').querySelector('[data-job-value]')?.textContent).toBe('DeepSeek V4 Flash')
  })

  it('on the ChatGPT free tier, the plan’s model and no picker', async () => {
    state.get = makeResponse({ plan: 'chatgpt' })
    const planModel = state.get.chatgptPlanModel!.label
    await mount()
    expect(container.querySelectorAll('button[aria-haspopup="listbox"]')).toHaveLength(0)
    expect(container.querySelector('[data-models-note="plan"]')?.textContent).toContain(planModel)
    expect(row('main_messages').querySelector('[data-job-value]')?.textContent).toContain(planModel)
    expect(row('main_messages').querySelector('[data-job-on-plan]')).not.toBeNull()
  })

  it('on the ChatGPT free tier, a job the plan does not include says so; jobs that run on it are marked', async () => {
    state.get = makeResponse({ plan: 'chatgpt' })
    await mount()
    for (const key of ['cloud_coding', 'code_review', 'coding_precheck']) {
      expect(row(key).querySelector('[data-job-value]')?.textContent, key).toBe('Not on your ChatGPT plan')
      expect(row(key).querySelector('[data-job-plan-unavailable]')?.textContent, key).toContain('Coding agents aren')
      expect(row(key).querySelector('[data-job-on-plan]'), key).toBeNull()
    }
    for (const key of ['draft_review', 'computer_coding', 'helpers', 'dreamer']) {
      expect(row(key).querySelector('[data-job-on-plan]'), key).not.toBeNull()
      expect(row(key).querySelector('[data-job-value]')?.textContent, key).toMatch(/^GPT-6/)
    }
  })

  it('a failed load says so in one line', async () => {
    fetchMock.mockImplementationOnce(async () => json({ error: 'x' }, 500))
    await mount()
    expect(container.querySelector('[data-models-note="failed"]')).not.toBeNull()
    expect(container.querySelector('[data-job-group]')).toBeNull()
  })

  it('the picker moves with the arrow keys', async () => {
    await mount()
    await click(trigger('main_messages')!)
    expect(document.activeElement).toBe(option('Auto'))
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!
    await act(async () => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(document.activeElement).toBe(option('Claude Haiku 5.5'))
    await act(async () => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    })
    expect(document.activeElement).toBe(option('DeepSeek V4 Flash'))
  })
})

describe('Activity', () => {
  async function openActivity() {
    await mount({ initialTab: 'activity' })
  }

  it('shows running and recent rows, the fallback mark and a link', async () => {
    await openActivity()
    expect(container.querySelector('[data-activity-section="running"]')).not.toBeNull()
    const recent = container.querySelector<HTMLElement>('[data-activity-section="recent"]')!
    expect(recent.textContent).toContain(MAIN.label)
    // Billed as usual: no payer said.
    expect(recent.querySelector('[data-activity-row="run-2"]')?.textContent).toContain('Claude Sonnet 5.5 · Our server')
    expect(recent.textContent).not.toMatch(/credits|Included/)
    expect(recent.textContent).toContain('$0.31')
    expect(container.querySelector<HTMLAnchorElement>('a[data-activity-row="run-2"]')!.getAttribute('href')).toBe('/account/chat/example-thread')
    expect(container.querySelector('[data-activity-row="run-3"] [data-activity-fallback]')?.textContent).toBe('Fell back from Local model')
  })

  it('names who paid only where it is news: the ChatGPT plan, their own subscription, their computer', async () => {
    const base = makeActivity()
    const [first] = base.recent
    state.activity = () =>
      json(
        makeActivity({
          running: [],
          recent: [
            { ...first, id: 'plan', payer: 'chatgpt_plan' },
            { ...first, id: 'own', payer: 'own_agent' },
            { ...first, id: 'mac', payer: 'local' },
            { ...first, id: 'key', payer: 'own_key' },
          ],
        }),
      )
    await openActivity()
    const text = (id: string) => container.querySelector(`[data-activity-row="${id}"]`)?.textContent ?? ''
    expect(text('plan')).toContain('Your ChatGPT plan')
    expect(text('own')).toContain('Your own subscription')
    expect(text('mac')).toContain('Your computer')
    expect(text('key')).not.toMatch(/Included|credits/)
  })

  it('Waiting for a computer: each job, its computer, since and until; Run now only where something else can run it', async () => {
    state.activity = () => json(makeActivity({ waiting: makeWaiting() }))
    await openActivity()
    const section = container.querySelector<HTMLElement>('[data-activity-section="waiting"]')!
    expect(section.querySelector('h3')?.textContent).toBe('Waiting for a computer')
    const [a, b] = makeWaiting()
    const first = section.querySelector<HTMLElement>(`[data-waiting-row="${a.id}"]`)!
    expect(first.textContent).toContain('Fix the broken links in the site footer')
    expect(first.textContent).toContain('on Studio iMac')
    expect(first.textContent).toMatch(/Waiting since 12 min ago · until .+, then offers our models/)
    const second = section.querySelector<HTMLElement>(`[data-waiting-row="${b.id}"]`)!
    expect([...second.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['Cancel'])
    // Run now: one POST, and the row says it started.
    state.wait = () => json({ ok: true, status: 'fell_back', agentRunId: 'run-9' })
    const runNow = [...first.querySelectorAll('button')].find((x) => x.textContent === 'Run now on our models')!
    await click(runNow)
    expect(state.calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([`/api/account/ai-jobs/waits/${a.id}/run-now`])
    expect(first.querySelector('[data-waiting-note]')?.textContent).toBe('Started on our models. It reports in its chat.')
    expect(first.querySelector('button')).toBeNull()
  })

  it('a lost race says what happened, and the row settles', async () => {
    state.activity = () => json(makeActivity({ waiting: makeWaiting() }))
    state.wait = () => json({ error: 'Your computer just picked it up, so it runs there.', code: 'COMPUTER_TOOK_IT' }, 409)
    await openActivity()
    const [, b] = makeWaiting()
    const r = container.querySelector<HTMLElement>(`[data-waiting-row="${b.id}"]`)!
    await click(r.querySelector('button')!)
    expect(r.querySelector('[data-waiting-note]')?.textContent).toBe('Your computer just picked it up, so it runs there.')
    expect(r.querySelector('button')).toBeNull()
  })

  it('no section when nothing waits; a computer’s fall back is marked as from your computer', async () => {
    const base = makeActivity()
    state.activity = () => json({ ...base, recent: [{ ...base.recent[0], fellBackFrom: 'ours' }] })
    await openActivity()
    expect(container.querySelector('[data-activity-section="waiting"]')).toBeNull()
    expect(container.querySelector('[data-activity-fallback]')?.textContent).toBe('Fell back from your computer')
  })

  it('hides Running now when nothing runs', async () => {
    state.activity = () => json(makeActivity({ running: [] }))
    await openActivity()
    expect(container.querySelector('[data-activity-section="running"]')).toBeNull()
    expect(container.querySelector('[data-activity-section="recent"]')).not.toBeNull()
  })

  it('one short line when nothing has run', async () => {
    state.activity = () => json(makeActivity({ running: [], recent: [] }))
    await openActivity()
    expect(container.querySelector('[data-activity-note="empty"]')).not.toBeNull()
    expect(container.querySelector('[data-activity-section]')).toBeNull()
  })

  it('one quiet line when the route is missing', async () => {
    state.activity = () => json({ error: 'Not found' }, 404)
    await openActivity()
    expect(container.querySelector('[data-activity-note="failed"]')).not.toBeNull()
    expect(container.querySelector('[data-activity-section]')).toBeNull()
  })

  it('switching tabs reads activity only when it opens', async () => {
    await mount()
    expect(state.calls.some((c) => c.url.endsWith('/activity'))).toBe(false)
    await click(container.querySelector<HTMLButtonElement>('[role="tab"][data-detail-tab="activity"]')!)
    expect(state.calls.some((c) => c.url.endsWith('/activity'))).toBe(true)
  })
})
