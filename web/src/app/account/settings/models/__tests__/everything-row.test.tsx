// @vitest-environment jsdom
/**
 * "Everything" at the top of Settings › Models › Jobs (../everything-row.tsx)
 * on the whole page (../models-view.tsx), against a stubbed
 * /api/account/ai-jobs and its bulk save. The jobs are the real catalog's
 * (./fixtures.ts); the computers are made up.
 *  - one bulk save for every job that can take the choice; the rows below
 *    show their new settings at once; one line says what happened;
 *  - our models: the model is a second step, and nothing is saved before it;
 *  - a refused job is named with why; Undo puts the saved ones back;
 *  - not there on a free ChatGPT account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => h('a', { href, ...rest }, children),
}))

import { ModelsView } from '../models-view'
import type { AiJobsBulkItem, AiJobsBulkResult, AiJobsResponse } from '@/lib/ai/jobs/api-types'
import type { JobKey } from '@/lib/ai/jobs/catalog'
import { ANA_LAPTOP, ANA_STUDIO, jobAfterReset, jobAfterSave, makeResponse } from './fixtures'
import { EVERYTHING_LINE, EVERYTHING_PROMPT, EVERYTHING_SHORT } from '../everything-row'
import { readAbout } from './info'

let container: HTMLDivElement
let root: Root
const state: { get: AiJobsResponse; refuse: Set<string>; calls: Array<{ url: string; method: string; body: { items: AiJobsBulkItem[] } }> } = {
  get: makeResponse(),
  refuse: new Set(),
  calls: [],
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** The bulk save's answer: each item's row as the server builds it, or a refusal for the jobs in `refuse`. */
function bulk(items: AiJobsBulkItem[]): Response {
  const results: AiJobsBulkResult[] = items.map((item) => {
    if (state.refuse.has(item.key)) return { key: item.key, ok: false, error: 'That computer can’t run this job.', code: 'DEVICE_NOT_READY' }
    const key = item.key as JobKey
    const job = 'reset' in item ? jobAfterReset(key) : jobAfterSave(key, { engine: item.setting.engine as never, model: item.setting.model ?? null, effort: item.setting.effort ?? null, deviceId: item.setting.deviceId ?? null }, 'paid', true, [ANA_STUDIO], [ANA_LAPTOP])
    return { key: item.key, ok: true, job }
  })
  return json({ results })
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  state.get = makeResponse({ localComputers: [ANA_STUDIO], ownAgentDevices: [ANA_LAPTOP], planConnected: true })
  state.refuse = new Set()
  state.calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      state.calls.push({ url, method, body })
      if (url === '/api/account/ai-jobs' && method === 'GET') return json(state.get)
      if (url === '/api/account/ai-jobs/bulk' && method === 'PUT') return bulk(body.items)
      return json({}, 404)
    }),
  )
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function flush() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}
async function mount() {
  await act(async () => root.render(h(ModelsView, {})))
  await flush()
}
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const settle = () => act(async () => new Promise((r) => setTimeout(r, 50)))
const trigger = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => document.getElementById((b.getAttribute('aria-labelledby') || '').split(' ')[0])?.textContent === name)
const options = () => [...document.querySelectorAll('[role="option"]')] as HTMLElement[]
const option = (label: string) => options().find((o) => o.textContent?.startsWith(label))!
const section = () => container.querySelector('[data-everything]')
/** Where a job runs, as its info button says it. */
const where = async (key: string) => (await readAbout(container.querySelector(`[data-job-row="${key}"]`)!))?.querySelector('[data-job-where]')?.textContent
const bulkCalls = () => state.calls.filter((c) => c.url === '/api/account/ai-jobs/bulk')

describe('Everything', () => {
  it('sits above the groups with its heading, its line and a neutral trigger when the jobs differ', async () => {
    state.get = makeResponse({ localComputers: [ANA_STUDIO], ownAgentDevices: [ANA_LAPTOP], planConnected: true, settings: { helpers: { model: 'gpt-5.6-luna' } } })
    await mount()
    const s = section()!
    expect(s.querySelector('h3')?.textContent).toBe('Everything')
    // One short line on the row; the whole sentence behind its info button.
    expect(s.textContent).toContain(EVERYTHING_SHORT)
    expect(s.textContent).not.toContain(EVERYTHING_LINE)
    expect((await readAbout(s))!.querySelector('[data-everything-about]')?.textContent).toBe(EVERYTHING_LINE)
    expect(s.compareDocumentPosition(container.querySelector('[data-job-group]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(trigger('Everything engine')!.textContent).toContain(EVERYTHING_PROMPT)
    expect(trigger('Everything model')).toBeUndefined()
  })

  it('every job on Auto: the trigger says so', async () => {
    await mount()
    expect(trigger('Everything engine')!.textContent).toContain('Our models')
    expect(trigger('Everything model')!.textContent).toContain('Auto')
  })

  it('a computer with its model picked: one bulk save, the rows show it at once, and one line says what happened', async () => {
    await mount()
    await click(trigger('Everything engine')!)
    const studio = option('A local model on Ana’s Studio')
    expect(studio.textContent).toContain('9 of 11 jobs can run there')
    await click(studio)
    expect(bulkCalls()).toHaveLength(1)
    const items = bulkCalls()[0].body.items
    expect(items).toHaveLength(9)
    expect(items.find((i) => i.key === 'dreamer')).toEqual({ key: 'dreamer', setting: expect.objectContaining({ engine: 'local', model: null, effort: null, deviceId: ANA_STUDIO.deviceId }) })
    expect(items.some((i) => i.key === 'skills')).toBe(false)
    expect(await where('dreamer')).toBe('Runs on qwen3:32b on Ana’s Studio')
    expect(await where('memory')).toBe('Runs on qwen3:32b on Ana’s Studio')
    expect(await where('skills')).not.toContain('Ana’s Studio')
    expect(section()!.querySelector('[data-everything-done]')?.textContent).toContain(
      '9 jobs now run on qwen3:32b on Ana’s Studio. 2 stay as they were, as they can’t run there.',
    )
    // Each of them by name, with where it still runs.
    const stayed = [...section()!.querySelectorAll('[data-everything-stayed] li')].map((li) => li.textContent)
    expect(stayed).toHaveLength(2)
    expect(stayed[0]).toMatch(/^Skills and flows stays on our models \(.+\)\.$/)
    expect(stayed[1]).toMatch(/^Cloud coding runs stays on our models \(.+\)\.$/)
    // Two stayed elsewhere, so the jobs share no one choice: the trigger is neutral again.
    expect(trigger('Everything engine')!.textContent).toContain(EVERYTHING_PROMPT)
  })

  it('the person’s own Claude Code takes nine of the eleven jobs; the info button names the jobs that never move', async () => {
    await mount()
    expect((await readAbout(section()!))!.querySelector('[data-everything-fixed]')?.textContent).toContain('Quick asks and guests')
    await click(trigger('Everything engine')!)
    expect(option('Your Claude Code on Ana’s MacBook').textContent).toContain('9 of 11 jobs can run there')
    await click(option('Your Claude Code on Ana’s MacBook'))
    await settle()
    await click(trigger('Everything model')!)
    await click(option('Opus'))
    const items = bulkCalls()[0].body.items
    expect(items.map((i) => i.key)).toEqual(['main_messages', 'main_scheduled', 'meetings', 'dreamer', 'helpers', 'briefings', 'memory', 'recording_notes', 'drafts'])
    expect(items.every((i) => 'setting' in i && i.setting.engine === 'claude_code' && i.setting.model === 'opus' && i.setting.deviceId === ANA_LAPTOP.deviceId)).toBe(true)
    expect(section()!.querySelector('[data-everything-done]')?.textContent).toContain('9 jobs now run on Opus in your Claude Code on Ana’s MacBook.')
    // Meetings and drafts say what of them stays on our models.
    const note = async (key: string) => (await readAbout(container.querySelector(`[data-job-row="${key}"]`)!))?.querySelector('[data-job-own-note]')?.textContent
    expect(await note('meetings')).toContain('stay on our models')
    expect(await note('drafts')).toContain('Text for a web form stays on our models')
    expect(await note('memory')).not.toContain('stays on our models')
  })

  it('our models: the model is a second step; a refused job is named; Undo puts the saved ones back', async () => {
    state.get = makeResponse({ localComputers: [ANA_STUDIO], ownAgentDevices: [ANA_LAPTOP], planConnected: true, settings: { dreamer: { engine: 'local', deviceId: ANA_STUDIO.deviceId } } })
    state.refuse = new Set(['drafts'])
    await mount()
    await click(trigger('Everything engine')!)
    await click(option('Our models'))
    expect(bulkCalls()).toHaveLength(0)
    expect(section()!.querySelector('[data-everything-choose-model]')?.textContent).toContain('Nothing changes until you do.')
    await settle()
    await click(trigger('Everything model')!)
    await click(option('Claude Opus 5.5'))
    expect(bulkCalls()).toHaveLength(1)
    const items = bulkCalls()[0].body.items
    expect(items.find((i) => i.key === 'dreamer')).toEqual({ key: 'dreamer', setting: { engine: 'ours', model: 'claude-opus-5-5', effort: null } })
    expect(items.find((i) => i.key === 'meetings')).toEqual({ key: 'meetings', reset: 'engine' })
    expect(await where('dreamer')).toBe('Runs on our models')
    expect(trigger('Dreamer model')!.textContent).toContain('Claude Opus 5.5')
    const done = section()!.querySelector('[data-everything-done]')!.textContent!
    expect(done).toBe('9 jobs now run on Claude Opus 5.5. 1 uses Auto instead, as it can’t run Claude Opus 5.5: Meeting copilot and replies. Undo')
    expect(section()!.querySelector('[data-everything-failed]')?.textContent).toBe(
      '1 couldn’t be saved and keeps its setting: Drafts and writing help (That computer can’t run this job. Add a local model on it under Configured providers first).',
    )

    state.refuse = new Set()
    await click([...section()!.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!)
    expect(bulkCalls()).toHaveLength(2)
    const undo = bulkCalls()[1].body.items
    expect(undo.find((i) => i.key === 'dreamer')).toEqual({ key: 'dreamer', setting: expect.objectContaining({ engine: 'local', model: null, effort: null, deviceId: ANA_STUDIO.deviceId }) })
    expect(undo.find((i) => i.key === 'memory')).toEqual({ key: 'memory', reset: 'engine' })
    expect(undo.some((i) => i.key === 'drafts')).toBe(false)
    expect(await where('dreamer')).toBe('Runs on qwen3:32b on Ana’s Studio')
    expect(section()!.querySelector('[data-everything-done]')?.textContent).toContain('Put back as they were.')
  })

  it('is not there on a free ChatGPT account', async () => {
    state.get = makeResponse({ plan: 'chatgpt' })
    await mount()
    expect(section()).toBeNull()
  })
})
