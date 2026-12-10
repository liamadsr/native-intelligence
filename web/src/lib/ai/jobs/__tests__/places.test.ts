/**
 * The places a job could run besides our models (places.ts): per computer
 * its local model and its Claude Code, each ready, needing setup, or not
 * possible with one sentence; and the ChatGPT plan. Made-up data.
 */
import { describe, expect, it } from 'vitest'
import { buildJobPlaces, placePlatform } from '../places'
import type { OwnAgentDevice } from '../own-agent'

const ID = 'ff000000-0000-4000-8000-0000000000f1'
const MODELS = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'gemma4:12b'], onThisComputer: true }], chosen: null }

const device = (fields: Partial<OwnAgentDevice> = {}): OwnAgentDevice => ({
  deviceId: ID,
  name: 'Birch Mac',
  online: true,
  platform: 'macos',
  capabilities: ['localModels', 'localModelCalls', 'backgroundJobs'],
  backgroundAgents: [],
  offers: [{ id: 'claude-code', label: 'Claude Code' }],
  localModels: MODELS,
  ...fields,
})
const places = (d: OwnAgentDevice, ready = false, plan: 'paid' | 'unpaid' | 'chatgpt' | null = 'paid', planConnected = false) =>
  buildJobPlaces({ plan, planConnected, devices: [d], ready: ready ? [{ deviceId: ID, name: d.name, modelLabel: 'qwen3:32b', online: d.online }] : [] })

describe('buildJobPlaces', () => {
  it('a ready local model and Claude Code switched on', () => {
    const p = places(device({ backgroundAgents: ['claude-code'] }), true).computers[0]
    expect(p).toMatchObject({ deviceId: ID, name: 'Birch Mac', online: true, platform: 'mac', localModel: { state: 'ready', modelLabel: 'qwen3:32b', contextWindow: null }, claudeCode: { state: 'on' } })
  })
  it('needs setup: models found but none picked; Claude Code not yet allowed (askable while online)', () => {
    const p = places(device()).computers[0]
    expect(p.localModel).toEqual({ state: 'needs_model', found: [{ server: 'ollama', serverName: expect.any(String), models: ['qwen3:32b', 'gemma4:12b'] }] })
    expect(p.claudeCode).toMatchObject({ state: 'off', canAsk: true, reason: null })
  })
  it('offline: neither can be set up now, and says so', () => {
    const p = places(device({ online: false })).computers[0]
    expect(p.localModel).toEqual({ state: 'unavailable', reason: 'Birch Mac is offline. Open the Native Intelligence app on it to set this up.' })
    expect(p.claudeCode).toMatchObject({ state: 'off', canAsk: false, reason: 'Birch Mac is offline. Open the Native Intelligence app on it to set this up.' })
  })
  it('one sentence each when it can’t be: Windows, an old app, nothing installed', () => {
    const win = places(device({ platform: 'windows' })).computers[0]
    expect(win.localModel).toMatchObject({ state: 'unavailable', reason: 'Local models run on macOS only for now.' })
    expect(win.claudeCode).toMatchObject({ state: 'unavailable' })
    const old = places(device({ capabilities: [], backgroundAgents: null })).computers[0]
    expect(old.localModel).toMatchObject({ state: 'unavailable', reason: 'Update the Native Intelligence app on Birch Mac to use a local model there.' })
    expect(old.claudeCode).toMatchObject({ state: 'unavailable', reason: 'Update the Native Intelligence app on Birch Mac to use Claude Code from here.' })
    const bare = places(device({ offers: [], localModels: { ...MODELS, servers: [] } })).computers[0]
    expect(bare.localModel).toMatchObject({ state: 'unavailable', reason: 'No local model was found on Birch Mac. Install Ollama or LM Studio there and download a model.' })
    expect(bare.claudeCode).toMatchObject({ state: 'unavailable', reason: 'Update the Native Intelligence app on Birch Mac to use Claude Code from here.' })
    expect(places(device({ appVersion: '0.2.122', offers: [], localModels: { ...MODELS, servers: [] } })).computers[0].claudeCode).toMatchObject({ state: 'unavailable', reason: 'Claude Code isn’t installed on Birch Mac. Install it and sign in there, then add it here.' })
  })
  it('Codex: on app 0.2.123 as Claude Code is (on with its yes, askable without it); older or unknown: the update sentence', () => {
    const offers = [{ id: 'claude-code', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }]
    expect(places(device({ appVersion: '0.2.123', offers, backgroundAgents: ['codex'] })).computers[0].codex).toMatchObject({ state: 'on' })
    expect(places(device({ appVersion: '0.2.123', offers })).computers[0].codex).toMatchObject({ state: 'off', canAsk: true, reason: null })
    const update = { state: 'unavailable', reason: 'Update the Native Intelligence app on Birch Mac to use Codex for these jobs.' }
    for (const appVersion of ['0.2.122', null]) {
      const p = places(device({ appVersion, offers, backgroundAgents: ['claude-code', 'codex'] })).computers[0]
      expect(p.codex).toEqual(update)
      expect(p.claudeCode).toMatchObject({ state: 'on' })
    }
  })
  it('a coding agent the computer doesn’t offer: update an older app, else install it, whatever model its own agent is on', () => {
    for (const chosen of [{ server: 'ollama', model: 'qwen3:32b' }, { server: null, model: null }]) {
      for (const [appVersion, installIt] of [['0.2.122', true], ['0.3.0', true], ['0.2.121', false], [null, false]] as const) {
        const p = places(device({ appVersion, offers: [], localModels: { ...MODELS, chosen } })).computers[0]
        expect(p.claudeCode).toEqual({
          state: 'unavailable',
          reason: installIt
            ? 'Claude Code isn’t installed on Birch Mac. Install it and sign in there, then add it here.'
            : 'Update the Native Intelligence app on Birch Mac to use Claude Code from here.',
        })
      }
    }
  })
  it('one per job: every model found, running or on disk, each its own option, allowed or not', () => {
    const models = {
      canRunLocal: true,
      servers: [
        { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: false, models: [], installed: true, diskModels: ['qwen3:1.7b'], allowed: true },
        { id: 'lmstudio', kind: 'lmstudio', url: 'http://127.0.0.1:1234', running: true, models: ['qwen/qwen3-8b'], allowed: false },
      ],
      chosen: { server: null, model: null },
    }
    const caps = ['localModels', 'localModelCalls', 'localModelPerJob']
    const p = places(device({ capabilities: caps, localModels: models })).computers[0]
    expect(p.localModel).toMatchObject({ state: 'models', chosen: null })
    expect(p.localModel.state === 'models' && p.localModel.models.map((m) => [m.model, m.serverName, m.allowed, m.running])).toEqual([
      ['qwen3:1.7b', 'Ollama', true, false],
      ['qwen/qwen3-8b', 'LM Studio', false, true],
    ])
    // Nothing found: the same sentence as before.
    const bare = places(device({ capabilities: caps, localModels: { ...models, servers: [] } })).computers[0]
    expect(bare.localModel).toMatchObject({ state: 'unavailable', reason: 'No local model was found on Birch Mac. Install Ollama or LM Studio there and download a model.' })
    // Windows: as before.
    expect(places(device({ capabilities: caps, localModels: models, platform: 'windows' })).computers[0].localModel).toMatchObject({ reason: 'Local models run on macOS only for now.' })
  })
  it('one per job, a model chosen on the computer before: that model is ready, the server’s others ask for its yes', () => {
    const caps = ['localModels', 'localModelCalls', 'localModelPerJob']
    const models = {
      canRunLocal: true,
      servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'gemma4:12b'], allowed: false }],
      chosen: { server: 'ollama', model: 'qwen3:32b' },
    }
    const p = places(device({ capabilities: caps, localModels: models })).computers[0]
    expect(p.localModel.state === 'models' && p.localModel.models.map((m) => [m.model, m.allowed])).toEqual([
      ['qwen3:32b', true],
      ['gemma4:12b', false],
    ])
  })
  it('the ChatGPT plan: on it, connected, can connect, or needs a paid plan', () => {
    expect(places(device(), false, 'chatgpt').chatgpt).toBe('already_on_plan')
    expect(places(device(), false, 'paid', true).chatgpt).toBe('connected')
    expect(places(device(), false, 'paid').chatgpt).toBe('can_connect')
    expect(places(device(), false, 'unpaid').chatgpt).toBe('needs_paid_plan')
  })
  it('platforms', () => {
    expect(placePlatform('macOS')).toBe('mac')
    expect(placePlatform('Windows 11')).toBe('windows')
    expect(placePlatform('linux')).toBe('other')
  })
})
