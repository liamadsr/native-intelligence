/**
 * A computer's local models on the server side (models-and-jobs phase 2):
 * what a heartbeat may copy, what a page may ask for, and that the server
 * only queues an ask (the computer's native confirm decides).
 */
import { describe, expect, it, vi } from 'vitest'
import { chosenServerOnThisComputer, cleanLocalModels, isServerAddress, jobModelsOf, parseLocalModelChange, parseServerForJobs, requestBackgroundAgent, requestLocalModelChange, takeLocalModelRequests } from '../local-models'
import { LocalAgentError } from '../store'

vi.mock('../doorbell', () => ({ ringDoorbell: vi.fn(async () => undefined) }))

describe('isServerAddress', () => {
  it('takes http://host[:port] with nothing after it', () => {
    expect(isServerAddress('http://192.168.1.20:11434')).toBe(true)
    expect(isServerAddress('http://studio.local:1234/v1')).toBe(true)
    for (const bad of ['https://192.168.1.20', 'http://me:pw@192.168.1.20', 'http://192.168.1.20/api', 'http://192.168.1.20?x=1', 'ftp://x', 'nope', 42]) {
      expect(isServerAddress(bad), String(bad)).toBe(false)
    }
  })
})

describe('cleanLocalModels', () => {
  it('keeps servers in shape, model names only, and marks the one in use', () => {
    const out = cleanLocalModels({
      canRunLocal: true,
      servers: [
        { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'qwen3:32b', 'bad name'], addedByYou: false },
        { id: 'http://192.168.1.20:1234', kind: 'lmstudio', url: 'http://192.168.1.20:1234', running: false, models: [], addedByYou: true, refused: 'No tools' },
        // An id that is neither a fixed server nor its own address: dropped.
        { id: 'other', kind: 'ollama', url: 'http://10.0.0.2:11434', running: true, models: [] },
        { id: 'x', kind: 'vllm', url: 'http://10.0.0.3:8000' },
      ],
      chosen: { server: 'ollama', model: 'qwen3:32b' },
      extra: 'ignored',
    })
    expect(out).toEqual({
      canRunLocal: true,
      servers: [
        { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', kind: 'ollama', running: true, models: ['qwen3:32b'], addedByYou: false, onThisComputer: true, refused: null, installed: false, diskModels: [], allowed: false, contextWindows: {} },
        { id: 'http://192.168.1.20:1234', name: 'LM Studio', url: 'http://192.168.1.20:1234', kind: 'lmstudio', running: false, models: [], addedByYou: true, onThisComputer: false, refused: 'No tools', installed: false, diskModels: [], allowed: false, contextWindows: {} },
      ],
      chosen: { server: 'ollama', model: 'qwen3:32b' },
    })
    expect(cleanLocalModels({ servers: [], chosen: { server: null, model: null } })?.chosen).toEqual({ server: null, model: null })
    expect(cleanLocalModels(null)).toBeNull()
    expect(cleanLocalModels([1])).toBeNull()
  })
})

describe('local models found for you, one per job', () => {
  const report = cleanLocalModels({
    canRunLocal: true,
    servers: [
      { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: false, models: [], installed: true, diskModels: ['qwen3:1.7b', 'qwen3:1.7b', 'bad name'], allowed: true, contextWindows: { 'qwen3:1.7b': 40960, 'tiny:1b': 4096, 'bad name': 1, 'big:1b': 9_000_000 } },
      { id: 'lmstudio', kind: 'lmstudio', url: 'http://127.0.0.1:1234', running: true, models: ['qwen/qwen3-8b', 'qwen3:1.7b', 'tiny:1b'], allowed: false, contextWindows: { 'tiny:1b': 4096 } },
      { id: 'http://192.168.1.20:11434', kind: 'ollama', url: 'http://192.168.1.20:11434', running: true, models: ['far:7b'], addedByYou: true, allowed: true },
      { id: 'http://127.0.0.1:9000', kind: 'ollama', url: 'http://127.0.0.1:9000', running: true, models: ['refused:7b'], addedByYou: true, onThisComputer: true, allowed: true, refused: 'Not signed' },
    ],
    chosen: { server: null, model: null },
  })
  it('keeps what the app says of installed servers, their models on disk, the yes and the windows (in shape)', () => {
    const ollama = report!.servers[0]
    expect(ollama).toMatchObject({ installed: true, diskModels: ['qwen3:1.7b'], allowed: true, contextWindows: { 'qwen3:1.7b': 40960, 'tiny:1b': 4096 } })
    expect(report!.servers[1]).toMatchObject({ installed: false, diskModels: [], allowed: false })
  })
  it('every model on a server on the computer itself, not refused, once per name; a window too small says so', () => {
    expect(jobModelsOf(report).map((m) => [m.model, m.server, m.allowed, m.running, m.contextWindow])).toEqual([
      ['qwen3:1.7b', 'ollama', true, false, 40960],
      ['qwen/qwen3-8b', 'lmstudio', false, true, null],
      ['tiny:1b', 'lmstudio', false, true, 4096],
    ])
    expect(jobModelsOf(report)[2].problem).toMatch(/4,096 tokens; a job needs at least 32,768/)
    expect(jobModelsOf(null)).toEqual([])
  })
  it('a server’s yes for jobs, and its take-back', () => {
    expect(parseServerForJobs({ server: 'ollama', jobs: true })).toEqual({ server: 'ollama', model: null, serverForJobs: 'allow' })
    expect(parseServerForJobs({ server: 'http://127.0.0.1:9000/v1', jobs: false })).toEqual({ server: 'off:http://127.0.0.1:9000', model: null, serverForJobs: 'off' })
    for (const bad of [{}, { server: 'relay', jobs: true }, { server: 'ollama' }, { server: 'ollama', jobs: 'yes' }]) {
      expect(() => parseServerForJobs(bad), JSON.stringify(bad)).toThrow(LocalAgentError)
    }
  })
})

describe('a server on the computer itself (S1)', () => {
  const report = (chosenServer: string, onThisComputer?: boolean) =>
    cleanLocalModels({
      canRunLocal: true,
      servers: [
        { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] },
        { id: 'http://192.168.1.20:11434', kind: 'ollama', url: 'http://192.168.1.20:11434', running: true, models: ['qwen3:32b'], addedByYou: true, ...(onThisComputer === undefined ? {} : { onThisComputer }) },
      ],
      chosen: { server: chosenServer, model: 'qwen3:32b' },
    })
  it('Ollama and LM Studio always are; an added one only when the computer says so (missing: not)', () => {
    expect(report('ollama')?.servers[0].onThisComputer).toBe(true)
    expect(report('ollama')?.servers[1].onThisComputer).toBe(false)
    expect(report('ollama', true)?.servers[1].onThisComputer).toBe(true)
    expect(report('ollama', 'yes' as never)?.servers[1].onThisComputer).toBe(false)
  })
  it('the chosen model is on the computer only when its server is', () => {
    expect(chosenServerOnThisComputer(report('ollama'))).toBe(true)
    expect(chosenServerOnThisComputer(report('http://192.168.1.20:11434'))).toBe(false)
    expect(chosenServerOnThisComputer(report('http://192.168.1.20:11434', true))).toBe(true)
    expect(chosenServerOnThisComputer(report('http://10.0.0.9:11434'))).toBe(false)
    expect(chosenServerOnThisComputer(null)).toBe(false)
  })
})

describe('parseLocalModelChange', () => {
  it('relay, a found server with one of its models, or an address', () => {
    expect(parseLocalModelChange({ server: 'relay' })).toEqual({ server: 'relay', model: null })
    expect(parseLocalModelChange({ server: 'ollama', model: 'qwen3:32b' })).toEqual({ server: 'ollama', model: 'qwen3:32b' })
    expect(parseLocalModelChange({ server: 'http://192.168.1.20:11434/v1/', model: '' })).toEqual({ server: 'http://192.168.1.20:11434', model: null })
    // Ollama or LM Studio with no model: its yes for jobs (only an app with localModelPerJob is asked it).
    expect(parseLocalModelChange({ server: 'ollama' })).toEqual({ server: 'ollama', model: null, serverForJobs: 'allow' })
    for (const bad of [{}, { server: 'relay', model: 'x' }, { server: 'http://a:b@c' }, { server: 'ollama', model: 'a b' }]) {
      expect(() => parseLocalModelChange(bad), JSON.stringify(bad)).toThrow(LocalAgentError)
    }
  })
})

/** A tiny stand-in for the service client: one table each, the calls these functions make. */
function fakeSvc(device: Record<string, unknown> | null, requests: Array<Record<string, unknown>> = []) {
  const calls: string[] = []
  const svc = {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      let op = 'select'
      let patch: Record<string, unknown> = {}
      const rows = () => (table === 'user_device' ? (device ? [device] : []) : requests).filter((r) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : k === 'created_at' ? true : r[k] === v)))
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (k: string, v: unknown) => (filters.push([k, v]), b),
        in: (k: string, v: unknown[]) => (filters.push([k, v]), b),
        gte: (k: string, v: unknown) => (filters.push([k, v]), b),
        update: (p: Record<string, unknown>) => ((op = 'update'), (patch = p), b),
        insert: (p: Record<string, unknown>) => {
          calls.push(`insert ${table}`)
          const row = { id: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb', status: 'pending', message: null, created_at: new Date().toISOString(), answered_at: null, device_id: p.device_id, ...p }
          requests.push(row)
          return { select: () => ({ single: async () => ({ data: row, error: null }) }) }
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => {
          const hit = rows()
          if (op === 'update') {
            calls.push(`update ${table} ${JSON.stringify(patch)}`)
            for (const r of hit) Object.assign(r, patch)
          }
          resolve({ data: hit, error: null })
        },
      }
      return b
    },
  }
  return { svc: svc as never, calls, requests }
}

describe('requestLocalModelChange / takeLocalModelRequests', () => {
  const USER = '0a000000-0000-4000-8000-00000000000a'
  const DEVICE = 'aa000000-0000-4000-8000-0000000000a1'

  it('refuses a computer whose app can’t be asked, and one that isn’t the person’s', async () => {
    const old = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['baseBranch'], removed_at: null })
    await expect(requestLocalModelChange(old.svc, USER, DEVICE, { server: 'relay', model: null })).rejects.toMatchObject({ code: 'conflict', details: { code: 'APP_TOO_OLD' } })
    expect(old.calls).toEqual([])
    const none = fakeSvc(null)
    await expect(requestLocalModelChange(none.svc, USER, DEVICE, { server: 'relay', model: null })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a server’s yes for jobs is asked only of an app that knows it (an older one would read it as something else)', async () => {
    const older = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['localModels', 'localModelCalls'], removed_at: null })
    for (const change of [parseServerForJobs({ server: 'ollama', jobs: true }), parseServerForJobs({ server: 'ollama', jobs: false })]) {
      await expect(requestLocalModelChange(older.svc, USER, DEVICE, change)).rejects.toMatchObject({ code: 'conflict', details: { code: 'APP_TOO_OLD' } })
    }
    expect(older.calls).toEqual([])
    const newer = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['localModels', 'localModelCalls', 'localModelPerJob'], removed_at: null })
    const view = await requestLocalModelChange(newer.svc, USER, DEVICE, parseServerForJobs({ server: 'ollama', jobs: false }))
    expect(view).toMatchObject({ status: 'pending', server: 'off:ollama', model: null })
  })

  it('queues the ask (expiring an older open one), and hands it to the computer once', async () => {
    const f = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['localModels'], removed_at: null }, [
      { id: 'old', user_id: USER, device_id: DEVICE, kind: 'local_model', server: 'relay', model: null, status: 'pending', created_at: new Date().toISOString() },
    ])
    const view = await requestLocalModelChange(f.svc, USER, DEVICE, { server: 'ollama', model: 'qwen3:32b' })
    expect(view).toMatchObject({ status: 'pending', server: 'ollama', model: 'qwen3:32b' })
    expect(f.requests.find((r) => r.id === 'old')?.status).toBe('expired')
    const first = await takeLocalModelRequests(f.svc, USER, DEVICE)
    expect(first).toEqual([{ id: view.id, server: 'ollama', model: 'qwen3:32b', kind: 'local_model', allow: null }])
    expect(await takeLocalModelRequests(f.svc, USER, DEVICE)).toEqual([])
  })
})

describe('requestBackgroundAgent (phase 5): the page only asks; the computer’s own confirm writes the yes', () => {
  const USER = '0a000000-0000-4000-8000-00000000000a'
  const DEVICE = 'aa000000-0000-4000-8000-0000000000a1'

  it('refuses a computer whose app can’t run background jobs', async () => {
    const old = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['localModels'], removed_at: null })
    await expect(requestBackgroundAgent(old.svc, USER, DEVICE, { worker: 'claude-code', allow: true })).rejects.toMatchObject({ code: 'conflict', details: { code: 'APP_TOO_OLD' } })
    expect(old.calls).toEqual([])
  })

  it('queues a background ask (its own kind, never expiring a model change), naming the agent and the answer asked for', async () => {
    const f = fakeSvc({ id: DEVICE, user_id: USER, capabilities: ['backgroundJobs'], removed_at: null }, [
      { id: 'model-ask', user_id: USER, device_id: DEVICE, kind: 'local_model', server: 'relay', model: null, status: 'pending', created_at: new Date().toISOString() },
    ])
    const view = await requestBackgroundAgent(f.svc, USER, DEVICE, { worker: 'claude-code', allow: true })
    expect(view).toMatchObject({ status: 'pending' })
    expect(f.requests.at(-1)).toMatchObject({ kind: 'background_agent', server: 'claude-code', model: null, allow: true })
    expect(f.requests.find((r) => r.id === 'model-ask')?.status).toBe('pending')
  })

  it('Codex: asked on app 0.2.123; an older or unknown app is told to update, and nothing is queued; taking it back always works', async () => {
    const ok = fakeSvc({ id: DEVICE, user_id: USER, name: 'Birch Mac', app_version: '0.2.123', capabilities: ['backgroundJobs'], removed_at: null })
    await requestBackgroundAgent(ok.svc, USER, DEVICE, { worker: 'codex', allow: true })
    expect(ok.requests.at(-1)).toMatchObject({ kind: 'background_agent', server: 'codex', allow: true })
    for (const app_version of ['0.2.122', null]) {
      const old = fakeSvc({ id: DEVICE, user_id: USER, name: 'Birch Mac', app_version, capabilities: ['backgroundJobs'], removed_at: null })
      await expect(requestBackgroundAgent(old.svc, USER, DEVICE, { worker: 'codex', allow: true })).rejects.toMatchObject({
        code: 'conflict',
        message: 'Update the Native Intelligence app on Birch Mac to use Codex for these jobs.',
        details: { code: 'APP_TOO_OLD' },
      })
      expect(old.requests).toEqual([])
      await requestBackgroundAgent(old.svc, USER, DEVICE, { worker: 'codex', allow: false })
      expect(old.requests.at(-1)).toMatchObject({ server: 'codex', allow: false })
    }
  })

  it('GitHub Copilot: asked on app 0.2.125; an older or unknown app is told to update, and nothing is queued; taking it back always works', async () => {
    const ok = fakeSvc({ id: DEVICE, user_id: USER, name: 'Birch Mac', app_version: '0.2.125', capabilities: ['backgroundJobs'], removed_at: null })
    await requestBackgroundAgent(ok.svc, USER, DEVICE, { worker: 'copilot', allow: true })
    expect(ok.requests.at(-1)).toMatchObject({ kind: 'background_agent', server: 'copilot', allow: true })
    for (const app_version of ['0.2.124', null]) {
      const old = fakeSvc({ id: DEVICE, user_id: USER, name: 'Birch Mac', app_version, capabilities: ['backgroundJobs'], removed_at: null })
      await expect(requestBackgroundAgent(old.svc, USER, DEVICE, { worker: 'copilot', allow: true })).rejects.toMatchObject({
        code: 'conflict',
        message: 'Update the Native Intelligence app on Birch Mac to use GitHub Copilot for these jobs.',
        details: { code: 'APP_TOO_OLD' },
      })
      expect(old.requests).toEqual([])
      await requestBackgroundAgent(old.svc, USER, DEVICE, { worker: 'copilot', allow: false })
      expect(old.requests.at(-1)).toMatchObject({ server: 'copilot', allow: false })
    }
  })
})
