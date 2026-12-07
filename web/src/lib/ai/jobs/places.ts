/**
 * Every place a job could run besides our models, ready or not, for the Jobs
 * tab's picker (AiJobsResponse.places): the person's ChatGPT plan, and per
 * computer its local model and its Claude Code. A place that isn't set up yet
 * says what its setup needs (a model to pick, the computer's yes), or in one
 * sentence why it can't be (Windows, an app too old, nothing installed,
 * offline).
 *
 * Built from what the GET answer already reads: the computers as phase 5
 * reads them (own-agent-devices.ts, which also reads their local models),
 * the computers ready for a local model (readLocalComputers), the plan and
 * whether a ChatGPT plan is connected. No read of its own. Pure.
 */
import { BACKGROUND_WORKERS } from '@/lib/environments/types'
import { cleanLocalModels, jobModelsOf } from '@/lib/local-agent/local-models'
import type { ClaudeCodePlace, ComputerPlaceView, JobPlacesView, LocalComputerView, LocalModelFound, LocalModelPlace } from './api-types'
import { OWN_AGENT_WORKER } from './catalog'
import { ownAgentOffer, type OwnAgentDevice } from './own-agent'
import { chatgptPlace } from './view'
import type { JobUsagePlan } from './store'

export function placePlatform(raw: string | null | undefined): ComputerPlaceView['platform'] {
  const p = (raw ?? '').toLowerCase()
  if (p === '' || p.startsWith('mac') || p === 'darwin') return 'mac'
  if (p.startsWith('win')) return 'windows'
  return 'other'
}


const offline = (name: string) => `${name} is offline. Open the Native Intelligence app on it to set this up.`

/** A computer's local model as a place. Pure. */
export function localModelPlace(device: OwnAgentDevice, platform: ComputerPlaceView['platform'], ready: LocalComputerView | undefined): LocalModelPlace {
  const name = device.name || 'this computer'
  if (platform === 'windows') return { state: 'unavailable', reason: 'Local models run on macOS only for now.' }
  // One per job: every model found there is its own option, set up or not (an app that takes a job's own model).
  const caps = device.capabilities
  if (caps.includes('localModelPerJob') && caps.includes('localModelCalls')) {
    const report = cleanLocalModels(device.localModels ?? null)
    const models = jobModelsOf(report)
    if (models.length > 0) return { state: 'models', models, chosen: ready?.modelLabel || null }
    if (!device.online) return { state: 'unavailable', reason: offline(name) }
    return { state: 'unavailable', reason: `No local model was found on ${name}. Install Ollama or LM Studio there and download a model.` }
  }
  // Ready: readLocalComputers already checked everything (the app answers, a model on the computer itself, the queue there).
  if (ready && ready.modelLabel) return { state: 'ready', modelLabel: ready.modelLabel, contextWindow: null }
  if (!device.online) return { state: 'unavailable', reason: offline(name) }
  const report = cleanLocalModels(device.localModels ?? null)
  if (!report || report.canRunLocal !== true || !caps.includes('localModels') || !caps.includes('localModelCalls')) {
    return { state: 'unavailable', reason: `Update the Native Intelligence app on ${name} to use a local model there.` }
  }
  const found: LocalModelFound[] = report.servers
    .filter((s) => s.onThisComputer && !s.refused && s.models.length > 0)
    .map((s) => ({ server: s.id, serverName: s.name, models: [...s.models] }))
  if (found.length === 0) {
    return { state: 'unavailable', reason: `No local model was found on ${name}. Install Ollama or LM Studio there and download a model.` }
  }
  // A model picked on another machine on its network counts for nothing here (S1): only the ones on the computer are offered.
  return { state: 'needs_model', found }
}

/** A computer's Claude Code as a place. Pure. */
export function claudeCodePlace(device: OwnAgentDevice, platform: ComputerPlaceView['platform']): ClaudeCodePlace {
  const name = device.name || 'this computer'
  const worker = OWN_AGENT_WORKER.claude_code
  if (platform === 'windows') return { state: 'unavailable', reason: 'Claude Code runs here on macOS only for now.' }
  if (!device.capabilities.includes('backgroundJobs') || device.backgroundAgents === null || !BACKGROUND_WORKERS.includes(worker)) {
    return { state: 'unavailable', reason: `Update the Native Intelligence app on ${name} to use Claude Code from here.` }
  }
  if (device.offers !== null && !device.offers.some((o) => o.id === worker)) {
    // The computer's own agent on a local model keeps every coding agent off there (a coding agent sends the folder to
    // its maker), so its app offers none, installed and allowed or not: say that, not "isn't set up".
    if (cleanLocalModels(device.localModels ?? null)?.chosen?.model) {
      return {
        state: 'unavailable',
        reason: `${name}’s own agent is set to a local model, and coding agents stay off there while it is. To use Claude Code, pick Native Intelligence in the menu bar’s Local Agents → Model on ${name}. Jobs here can still use its local models.`,
      }
    }
    return { state: 'unavailable', reason: `Claude Code isn’t set up on ${name}. Install it, then allow it from the Native Intelligence menu bar icon there.` }
  }
  const offer = ownAgentOffer(device, 'claude_code')
  const models = (offer?.models ?? []).map((m) => ({ id: m.id, label: m.label }))
  const efforts = [...(offer?.efforts ?? [])]
  if (device.backgroundAgents.includes(worker)) return { state: 'on', models, efforts }
  if (!device.online) return { state: 'off', canAsk: false, reason: offline(name), models, efforts }
  return { state: 'off', canAsk: true, reason: null, models, efforts }
}

/** Every place besides our models. `devices`: own-agent-devices.ts; `ready`: readLocalComputers. Pure. */
export function buildJobPlaces(input: {
  plan: JobUsagePlan | null
  planConnected: boolean
  devices: readonly OwnAgentDevice[]
  ready: readonly LocalComputerView[]
}): JobPlacesView {
  return {
    chatgpt: chatgptPlace(input.plan, input.planConnected),
    computers: input.devices.map((d) => {
      const platform = placePlatform(d.platform)
      return {
        deviceId: d.deviceId,
        name: d.name || 'Your computer',
        online: d.online,
        platform,
        localModel: localModelPlace(d, platform, input.ready.find((c) => c.deviceId === d.deviceId)),
        claudeCode: claudeCodePlace(d, platform),
      }
    }),
  }
}
