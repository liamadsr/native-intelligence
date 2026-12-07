/**
 * The "Runs on" picker with local models found for you, one per job
 * (./place-options.ts): each model on a computer its own option under the
 * computer, one whose server has the yes saved at once, one whose server
 * doesn't starting that yes, one that can't run a job saying why. Made-up
 * computers.
 */
import { describe, expect, it } from 'vitest'
import type { AiJobView, JobPlacesView } from '@/lib/ai/jobs/api-types'
import type { LocalJobModel } from '@/lib/local-agent/local-models-view'
import { localModelValue, placeChoice, placeOptions } from '../place-options'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const model = (m: Partial<LocalJobModel> & { model: string }): LocalJobModel => ({
  server: 'ollama',
  serverName: 'Ollama',
  allowed: true,
  running: true,
  contextWindow: null,
  problem: null,
  ...m,
})
const job = {
  key: 'dreamer',
  engines: [
    { id: 'ours', label: 'Our models', selectable: true, reason: null },
    { id: 'local', label: 'A local model', selectable: true, reason: null },
  ],
  otherEngines: [],
  localComputers: [],
  ownAgentComputers: [],
  setting: null,
} as unknown as AiJobView
const places = (online: boolean, models: LocalJobModel[]): JobPlacesView => ({
  chatgpt: 'already_on_plan',
  computers: [
    {
      deviceId: MAC,
      name: 'Birch Mac',
      online,
      platform: 'mac',
      localModel: { state: 'models', models, chosen: null },
      claudeCode: { state: 'unavailable', reason: 'n/a' },
    },
  ],
})

describe('one option per local model', () => {
  const models = [
    model({ model: 'qwen3:1.7b', running: false, contextWindow: 40_960 }),
    model({ model: 'qwen/qwen3-8b', server: 'lmstudio', serverName: 'LM Studio', allowed: false }),
    model({ model: 'tiny:1b', problem: 'Its context window is 4,096 tokens.' }),
  ]
  it('labels "<model> on <computer>", the server on the line under it, grouped under the computer', () => {
    const opts = placeOptions(job, places(true, models)).filter((o) => o.group === 'Birch Mac')
    expect(opts.map((o) => [o.label, o.disabled ?? false, o.badge ?? null])).toEqual([
      ['qwen3:1.7b on Birch Mac', false, null],
      ['qwen/qwen3-8b on Birch Mac', false, 'Set up'],
      ['tiny:1b on Birch Mac', true, null],
    ])
    expect(opts[0].description).toBe('Ollama · Birch Mac starts it for a job · 40K window')
    expect(opts[1].description).toBe('LM Studio · Birch Mac asks you to allow LM Studio first')
    expect(opts[2].description).toBe('Its context window is 4,096 tokens.')
  })
  it('picking an allowed one saves it; one that needs its server’s yes starts that yes', () => {
    const p = places(true, models)
    expect(placeChoice(localModelValue(MAC, 'qwen3:1.7b'), p)).toEqual({ kind: 'local_model', deviceId: MAC, model: 'qwen3:1.7b' })
    expect(placeChoice(localModelValue(MAC, 'qwen/qwen3-8b', true), p)).toEqual({
      kind: 'setup_local_model',
      deviceId: MAC,
      name: 'Birch Mac',
      model: 'qwen/qwen3-8b',
      server: 'lmstudio',
      serverName: 'LM Studio',
    })
  })
  it('an offline computer can’t be asked for a yes: that model says why', () => {
    const opts = placeOptions(job, places(false, models)).filter((o) => o.group === 'Birch Mac')
    expect(opts[1]).toMatchObject({ disabled: true, description: 'Birch Mac is offline. Open the Native Intelligence app on it to allow LM Studio.' })
    expect(opts[0].disabled).toBeFalsy()
  })
})
