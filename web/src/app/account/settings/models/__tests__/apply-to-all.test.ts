/**
 * "Everything" (../apply-to-all.ts): which jobs take one choice and with what
 * setting, what undo puts back, and the line that says what happened. On the
 * real catalog's jobs (./fixtures.ts), with made-up computers.
 */
import { describe, expect, it } from 'vitest'
import type { AiJobView, AiJobsResponse, JobPlacesView } from '@/lib/ai/jobs/api-types'
import { ANA_LAPTOP, ANA_LAPTOP_CODEX, ANA_STUDIO, makeResponse } from './fixtures'
import { configurableJobs, fixedJobNames, listNames, planEverything, sharedChoice, staysOn, summarize, undoItemFor } from '../apply-to-all'

const keys = (xs: Array<{ key: string }>) => xs.map((x) => x.key)
const STUDIO = ANA_STUDIO.deviceId
const LAPTOP = ANA_LAPTOP.deviceId
const MAPLE = 'aa000000-0000-4000-8000-0000000000a9'

/** A paid account with Ana's Studio (a model picked there), her MacBook's Claude Code, and a connected ChatGPT plan. */
const everywhere = () => makeResponse({ localComputers: [ANA_STUDIO], ownAgentDevices: [ANA_LAPTOP], planConnected: true })

/** Maple Mac, whose app runs a model per job: two models allowed, one waiting for a yes. */
function withMaple(data: AiJobsResponse): { data: AiJobsResponse; places: JobPlacesView } {
  const places: JobPlacesView = {
    ...data.places,
    computers: [
      {
        deviceId: MAPLE,
        name: 'Maple Mac',
        online: true,
        platform: 'mac',
        localModel: {
          state: 'models',
          chosen: null,
          models: [
            { model: 'qwen3:32b', server: 'ollama', serverName: 'Ollama', allowed: true, running: true, contextWindow: 40_960, problem: null },
            { model: 'gemma4:12b', server: 'lmstudio', serverName: 'LM Studio', allowed: false, running: true, contextWindow: null, problem: null },
          ],
        },
        claudeCode: { state: 'unavailable', reason: 'Claude Code isn’t installed on Maple Mac.' },
        codex: { state: 'unavailable', reason: 'Codex isn’t installed on Maple Mac.' },
        copilot: { state: 'unavailable', reason: 'GitHub Copilot isn’t installed on Maple Mac.' },
      },
    ],
  }
  // The jobs that can think on a local model can now (Maple Mac is ready for them).
  const ready = (j: AiJobView): AiJobView => ({ ...j, engines: j.engines.map((e) => (e.id === 'local' && e.jobTakes !== false ? { ...e, selectable: true, reason: null } : e)) })
  return { data: { ...data, places, groups: data.groups.map((g) => ({ ...g, jobs: g.jobs.map(ready) })) }, places }
}

describe('configurableJobs', () => {
  it('every job whose row has pickers; none on a free ChatGPT account; only the main agent before the database holds settings', () => {
    const data = makeResponse()
    const jobs = configurableJobs(data)
    expect(jobs.length).toBeGreaterThan(5)
    expect(jobs.every((j) => !j.locked)).toBe(true)
    expect(keys(jobs)).not.toContain('knowledge')
    expect(configurableJobs(makeResponse({ plan: 'chatgpt' }))).toEqual([])
    expect(keys(configurableJobs(makeResponse({ settingsAvailable: false })))).toEqual(['main_messages'])
  })
})

describe('planEverything', () => {
  it('our models on Auto: every job’s engine part is reset, none left', () => {
    const data = everywhere()
    const jobs = configurableJobs(data)
    const plan = planEverything(jobs, data.places, { place: 'ours', model: null })
    expect(plan.skipped).toEqual([])
    expect(plan.items.map((i) => i.item)).toEqual(jobs.map((j) => ({ key: j.key, reset: 'engine' })))
    expect(plan.items.some((i) => i.defaultInstead)).toBe(false)
  })

  it('our models on one model: that model where the job’s list has it, Auto (a reset) where it doesn’t', () => {
    const data = everywhere()
    const plan = planEverything(configurableJobs(data), data.places, { place: 'ours', model: 'claude-opus-5-5' })
    const meetings = plan.items.find((i) => i.key === 'meetings')!
    expect(meetings).toMatchObject({ item: { key: 'meetings', reset: 'engine' }, defaultInstead: true })
    expect(plan.items.find((i) => i.key === 'dreamer')).toMatchObject({ item: { key: 'dreamer', setting: { engine: 'ours', model: 'claude-opus-5-5', effort: null } }, defaultInstead: false })
    expect(plan.skipped).toEqual([])
  })

  it('a premium model on an unpaid plan: every job gets Auto instead', () => {
    const data = makeResponse({ plan: 'unpaid' })
    const plan = planEverything(configurableJobs(data), data.places, { place: 'ours', model: 'claude-opus-5-5' })
    expect(plan.items.every((i) => 'reset' in i.item && i.defaultInstead)).toBe(true)
  })

  it('the ChatGPT plan: the jobs it is wired for; the rest stay', () => {
    const data = everywhere()
    const plan = planEverything(configurableJobs(data), data.places, { place: 'chatgpt_plan' })
    expect(keys(plan.items)).toEqual(['dreamer', 'helpers', 'briefings', 'memory', 'recording_notes', 'drafts'])
    expect(plan.items[0].item).toEqual({ key: 'dreamer', setting: { engine: 'chatgpt_plan', model: null, effort: null } })
    expect(keys(plan.skipped)).toEqual(['main_messages', 'main_scheduled', 'meetings', 'skills', 'cloud_coding'])
  })

  it('a computer whose model is picked there: that computer, its model, for every job that can think on it', () => {
    const data = everywhere()
    const plan = planEverything(configurableJobs(data), data.places, { place: 'local', deviceId: STUDIO, model: null })
    expect(keys(plan.skipped)).toEqual(['skills', 'cloud_coding'])
    expect(plan.items.find((i) => i.key === 'memory')!.item).toEqual({ key: 'memory', setting: { engine: 'local', model: null, effort: null, deviceId: STUDIO } })
  })

  it('a model on a computer that runs one per job: that model there; a computer no job can take: every job stays', () => {
    const { data, places } = withMaple(makeResponse())
    const plan = planEverything(configurableJobs(data), places, { place: 'local', deviceId: MAPLE, model: 'qwen3:32b' })
    expect(keys(plan.skipped)).toEqual(['skills', 'cloud_coding'])
    expect(plan.items.find((i) => i.key === 'main_messages')!.item).toEqual({ key: 'main_messages', setting: { engine: 'local', model: 'qwen3:32b', effort: null, deviceId: MAPLE } })
    const nowhere = planEverything(configurableJobs(data), places, { place: 'local', deviceId: 'not-a-computer', model: 'qwen3:32b' })
    expect(nowhere.items).toEqual([])
  })

  it('Claude Code on a computer: the jobs that hand work to it, the model where it is offered, else its default', () => {
    const data = everywhere()
    const jobs = configurableJobs(data)
    const plan = planEverything(jobs, data.places, { place: 'own', engine: 'claude_code', deviceId: LAPTOP, model: 'opus' })
    expect(keys(plan.items)).toEqual(['main_messages', 'main_scheduled', 'meetings', 'dreamer', 'helpers', 'briefings', 'memory', 'recording_notes', 'drafts'])
    expect(plan.items[3].item).toEqual({ key: 'dreamer', setting: { engine: 'claude_code', model: 'opus', effort: null, deviceId: LAPTOP } })
    // What can't go there, each with where it still runs.
    expect(plan.skipped.map((s) => [s.key, s.stays.split(' (')[0]])).toEqual([['skills', 'our models'], ['cloud_coding', 'our models']])
    const unknown = planEverything(jobs, data.places, { place: 'own', engine: 'claude_code', deviceId: LAPTOP, model: 'made-up' })
    expect(unknown.items[0]).toMatchObject({ item: { setting: { model: null } }, defaultInstead: true })
  })

  it('Codex on a computer on 0.2.123: the same jobs, saved as Codex; on an older app, none', () => {
    const data = makeResponse({ ownAgentDevices: [ANA_LAPTOP_CODEX] })
    const plan = planEverything(configurableJobs(data), data.places, { place: 'own', engine: 'codex', deviceId: LAPTOP, model: null })
    expect(keys(plan.items)).toEqual(['main_messages', 'main_scheduled', 'meetings', 'dreamer', 'helpers', 'briefings', 'memory', 'recording_notes', 'drafts'])
    expect(plan.items[3].item).toEqual({ key: 'dreamer', setting: { engine: 'codex', model: null, effort: null, deviceId: LAPTOP } })
    const old = makeResponse({ ownAgentDevices: [{ ...ANA_LAPTOP_CODEX, appVersion: '0.2.122' }] })
    expect(planEverything(configurableJobs(old), old.places, { place: 'own', engine: 'codex', deviceId: LAPTOP, model: null }).items).toEqual([])
  })
})

describe('staysOn', () => {
  it('names where a job runs now: our model, a model on a computer, the person’s own agent, the plan', () => {
    const data = makeResponse({
      localComputers: [ANA_STUDIO],
      ownAgentDevices: [ANA_LAPTOP],
      planConnected: true,
      settings: { memory: { engine: 'local', deviceId: STUDIO }, drafts: { engine: 'claude_code', deviceId: LAPTOP, model: 'opus' }, briefings: { engine: 'chatgpt_plan' } },
    })
    const job = (k: string) => data.groups.flatMap((g) => g.jobs).find((j) => j.key === k)!
    expect(staysOn(job('skills'))).toBe(`our models (${job('skills').resolved.modelLabel})`)
    expect(staysOn(job('memory'))).toBe('qwen3:32b on Ana’s Studio')
    expect(staysOn(job('drafts'))).toBe('your Claude Code on Ana’s MacBook')
    expect(staysOn(job('briefings'))).toBe('your ChatGPT plan')
    expect(fixedJobNames(data)).toEqual(expect.arrayContaining(['Quick asks and guests', 'Knowledge', 'Coding on a computer']))
    expect(fixedJobNames(data)).not.toContain('Memory')
  })
})

describe('undoItemFor', () => {
  it('Auto is a reset; a saved place is saved again, with its computer', () => {
    const data = makeResponse({ settings: { dreamer: { engine: 'local', deviceId: STUDIO, model: 'qwen3:32b' }, helpers: { model: 'gpt-5.6-luna' } }, localComputers: [ANA_STUDIO] })
    const job = (k: string) => data.groups.flatMap((g) => g.jobs).find((j) => j.key === k)!
    expect(undoItemFor(job('memory'))).toEqual({ key: 'memory', reset: 'engine' })
    expect(undoItemFor(job('dreamer'))).toEqual({ key: 'dreamer', setting: expect.objectContaining({ engine: 'local', model: 'qwen3:32b', effort: null, deviceId: STUDIO }) })
    // Its rule goes back with it: the move off the computer cleared it.
    const undo = undoItemFor(job('dreamer')) as unknown as { setting: Record<string, unknown> }
    expect(Object.keys(undo.setting)).toEqual(expect.arrayContaining(['ifUnavailable', 'waitMinutes', 'waitThen']))
    expect(undoItemFor(job('helpers'))).toEqual({ key: 'helpers', setting: { engine: 'ours', model: 'gpt-5.6-luna', effort: null } })
  })
})

describe('sharedChoice', () => {
  it('names the one choice every job shares, else nothing', () => {
    expect(sharedChoice(configurableJobs(makeResponse()))).toEqual({ place: 'ours', model: null })
    expect(sharedChoice(configurableJobs(makeResponse({ settings: { helpers: { model: 'gpt-5.6-luna' } } })))).toBeNull()
    expect(sharedChoice([])).toBeNull()
  })
})

describe('summarize', () => {
  it('says how many now run there, which stayed and why, in one line', () => {
    const saved = Array.from({ length: 12 }, (_, i) => ({ label: `Job ${i}`, defaultInstead: false }))
    expect(summarize({ target: 'qwen3:32b on Maple Mac', saved, skipped: [{ label: 'Skills and flows', stays: 'our models (Auto)' }, { label: 'Memory', stays: 'your Claude Code on Maple Mac' }], failed: [] })).toEqual({
      done: '12 jobs now run on qwen3:32b on Maple Mac. 2 stay as they were, as they can’t run there.',
      stayed: [{ label: 'Skills and flows', stays: 'our models (Auto)' }, { label: 'Memory', stays: 'your Claude Code on Maple Mac' }],
      failed: null,
    })
    expect(
      summarize({ target: 'Claude Opus 5.5', saved: [{ label: 'Dreamer', defaultInstead: false }, { label: 'Meetings', defaultInstead: true }], skipped: [], failed: [{ label: 'Drafts', message: 'That model needs a paid plan.' }], instead: 'Auto', modelLabel: 'Claude Opus 5.5' }),
    ).toEqual({
      done: '1 job now runs on Claude Opus 5.5. 1 uses Auto instead, as it can’t run Claude Opus 5.5: Meetings.',
      stayed: [],
      failed: '1 couldn’t be saved and keeps its setting: Drafts (That model needs a paid plan).',
    })
    expect(summarize({ target: 'x', saved: [], skipped: [{ label: 'Skills and flows', stays: 'our models' }], failed: [] }).done).toBe('1 stays as it was, as it can’t run there.')
  })

  it('lists names plainly', () => {
    expect(listNames(['Memory'])).toBe('Memory')
    expect(listNames(['Memory', 'Drafts'])).toBe('Memory and Drafts')
    expect(listNames(['A', 'B', 'C', 'D'])).toBe('A, B, C and 1 more')
  })
})
