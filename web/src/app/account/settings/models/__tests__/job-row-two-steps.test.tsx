// @vitest-environment jsdom
/**
 * The job row's two steps (../job-row.tsx): the first picker says where, the
 * second which model there. Picking a computer saves nothing; picking one of
 * its models saves the job to it. Made-up data on the real catalog's job.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { JobRow } from '../job-row'
import type { AiJobView, JobPlacesView } from '@/lib/ai/jobs/api-types'
import { makeResponse } from './fixtures'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const places: JobPlacesView = {
  chatgpt: 'already_on_plan',
  computers: [
    {
      deviceId: MAC,
      name: 'Birch Mac',
      online: true,
      platform: 'mac',
      localModel: {
        state: 'models',
        chosen: null,
        models: [
          { model: 'qwen3:32b', server: 'ollama', serverName: 'Ollama', allowed: true, running: true, contextWindow: 40_960, problem: null },
          { model: 'gemma4:12b', server: 'ollama', serverName: 'Ollama', allowed: true, running: true, contextWindow: null, problem: null },
        ],
      },
      claudeCode: { state: 'unavailable', reason: 'n/a' },
      codex: { state: 'unavailable', reason: 'n/a' },
      copilot: { state: 'unavailable', reason: 'n/a' },
    },
  ],
}

function dreamer(setting: AiJobView['setting'] = null): AiJobView {
  const job = makeResponse().groups.flatMap((g) => g.jobs).find((j) => j.key === 'dreamer')!
  return {
    ...job,
    setting,
    engines: [
      { id: 'ours', label: 'Our models', selectable: true, reason: null },
      { id: 'local', label: 'A local model', selectable: true, reason: null },
    ],
    otherEngines: [],
  } as AiJobView
}

let container: HTMLDivElement
let root: Root
const calls: Array<{ url: string; method: string; body: unknown }> = []

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ url, method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify({ job: dreamer({ engine: 'local', deviceId: MAC, model: body?.model ?? null, effort: null } as AiJobView['setting']) }), { status: 200 })
    }),
  )
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const click = async (el: Element) => act(async () => (el as HTMLElement).click())
const trigger = (name: string) => [...container.querySelectorAll('button')].find((b) => (b.getAttribute('aria-labelledby') || '').length > 0 && b.textContent !== null && document.getElementById((b.getAttribute('aria-labelledby') || '').split(' ')[0])?.textContent === name)
const options = () => [...document.querySelectorAll('[role="option"]')] as HTMLElement[]
const option = (label: string) => options().find((o) => o.textContent?.includes(label))!

async function render(job: AiJobView, onReplace = vi.fn()) {
  await act(async () => root.render(h(JobRow, { job, mode: 'edit', onReplace, places })))
  return onReplace
}

describe('the job row, in two steps', () => {
  it('the place picker lists the computer, not its models', async () => {
    await render(dreamer())
    await click(trigger('Dreamer engine')!)
    const labels = options().map((o) => o.textContent ?? '')
    expect(labels.some((l) => l.includes('A local model on Birch Mac'))).toBe(true)
    expect(labels.some((l) => l.includes('qwen3:32b'))).toBe(false)
  })

  it('picking the computer saves nothing and asks for a model; picking a model saves the job to it', async () => {
    const onReplace = await render(dreamer())
    await click(trigger('Dreamer engine')!)
    await click(option('A local model on Birch Mac'))
    expect(calls).toEqual([])
    expect(container.querySelector('[data-job-choose-model]')?.textContent).toContain('Choose a model on Birch Mac. Nothing changes until you do.')
    expect(trigger('Dreamer model')!.textContent).toContain('Choose a model')

    // The first picker hands focus back to its trigger as it closes: let that settle, as a person's next click would.
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    await click(trigger('Dreamer model')!)
    expect(options().map((o) => o.textContent ?? '').filter((l) => l.includes('qwen3:32b') || l.includes('gemma4:12b'))).toHaveLength(2)
    expect(option('qwen3:32b').textContent).not.toContain('on Birch Mac')
    await click(option('gemma4:12b'))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'PUT', body: { engine: 'local', model: 'gemma4:12b', deviceId: MAC } })
    expect(onReplace).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-job-choose-model]')).toBeNull()
  })

  it('Cancel puts the row back as it was, with nothing saved', async () => {
    await render(dreamer())
    await click(trigger('Dreamer engine')!)
    await click(option('A local model on Birch Mac'))
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!)
    expect(container.querySelector('[data-job-choose-model]')).toBeNull()
    expect(trigger('Dreamer engine')!.textContent).toContain('Our models')
    expect(calls).toEqual([])
  })

  it('a job saved to a model there shows the computer in the first picker and the model in the second', async () => {
    await render(dreamer({ engine: 'local', deviceId: MAC, model: 'qwen3:32b', effort: null } as AiJobView['setting']))
    expect(trigger('Dreamer engine')!.textContent).toContain('Local model · Birch Mac')
    expect(trigger('Dreamer model')!.textContent).toContain('qwen3:32b')
    expect(trigger('Dreamer model')!.textContent).not.toContain('Birch Mac')
  })
})
