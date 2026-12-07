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
    expect(bare.claudeCode).toMatchObject({ state: 'unavailable', reason: 'Claude Code isn’t set up on Birch Mac. Install it, then allow it from the Native Intelligence menu bar icon there.' })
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
