/**
 * A computer's local models on the server side (models-and-jobs phase 2):
 * what a heartbeat may copy, what a page may ask for, and that the server
 * only queues an ask (the computer's native confirm decides).
 */
import { describe, expect, it, vi } from 'vitest'
import { chosenServerOnThisComputer, cleanLocalModels, isServerAddress, parseLocalModelChange, requestBackgroundAgent, requestLocalModelChange, takeLocalModelRequests } from '../local-models'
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
        { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', kind: 'ollama', running: true, models: ['qwen3:32b'], addedByYou: false, onThisComputer: true, refused: null },
        { id: 'http://192.168.1.20:1234', name: 'LM Studio', url: 'http://192.168.1.20:1234', kind: 'lmstudio', running: false, models: [], addedByYou: true, onThisComputer: false, refused: 'No tools' },
      ],
      chosen: { server: 'ollama', model: 'qwen3:32b' },
    })
    expect(cleanLocalModels({ servers: [], chosen: { server: null, model: null } })?.chosen).toEqual({ server: null, model: null })
    expect(cleanLocalModels(null)).toBeNull()
    expect(cleanLocalModels([1])).toBeNull()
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
    for (const bad of [{}, { server: 'ollama' }, { server: 'relay', model: 'x' }, { server: 'http://a:b@c' }, { server: 'ollama', model: 'a b' }]) {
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
})
