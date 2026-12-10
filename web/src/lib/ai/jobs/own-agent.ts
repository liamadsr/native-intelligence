/**
 * The person's own coding agent as a job's engine (docs/plans/models-and-jobs.md,
 * phase 5): which of their computers can take a background job on it, and
 * what a setting may name.
 *
 * A computer can run a background job on Claude Code, Codex or GitHub Copilot
 * when, all at once:
 *   - it is the person's own and not removed;
 *   - its app says `backgroundJobs` (user_device.capabilities): it starts the
 *     agent restricted to our tools, with no folder of the person's;
 *   - for Codex, its app is at least 0.2.123, for GitHub Copilot 0.2.125
 *     (CODING_AGENTS' minBackgroundVersion, backgroundWorkerVersionRefusal):
 *     older apps can't start them restricted;
 *   - it offers the agent now (environment.offered_workers);
 *   - the person said yes to that agent for background jobs ON THAT COMPUTER
 *     (user_device.background_agents, migration 734). Only the computer's own
 *     confirm writes that; the page can only ask.
 * Whether it is online is not part of it: a job may be set to a computer
 * that sleeps, and its rule says what happens then.
 *
 * Coding agents run on macOS only.
 *
 * Pure (the reader is src/lib/local-agent/own-agent-devices.ts).
 *
 * Nothing here handles a Claude, Codex or GitHub sign-in: the agent's own sign-in
 * stays on the person's computer, and our server never calls it.
 */
import registry from '../../../../agents/local-agent/workers/registry.json'
import {
  BACKGROUND_WORKERS,
  codingAgentSpec,
  backgroundWorkerVersionRefusal,
  modelChoiceRefusal,
  codingAgentMissingWords,
  type MacWorkerOffer,
} from '@/lib/environments/types'
import type { OwnAgentChoiceView, OwnAgentComputerView, OwnAgentEngine } from './api-types'
import { OWN_AGENT_JOB_ENGINES, OWN_AGENT_WORKER } from './catalog'

/** The agent's name for people. */
export const OWN_AGENT_LABELS = Object.fromEntries(
  OWN_AGENT_JOB_ENGINES.map((e) => [e, codingAgentSpec(OWN_AGENT_WORKER[e])?.label ?? OWN_AGENT_WORKER[e]]),
) as Record<OwnAgentEngine, string>

type RegistryEntry = { label?: string; backgroundJobs?: boolean; models?: Array<{ id: string; label: string; efforts?: string[] }>; efforts?: string[] }

/**
 * The agent's own models and efforts from the app's registry (the same file
 * the worker and the desktop read), as an offer that takes a model. Used to
 * check a saved setting when the computer's own offer isn't known.
 */
export function registryOffer(worker: string): MacWorkerOffer | null {
  const entry = (registry as Record<string, RegistryEntry>)[worker]
  if (!entry) return null
  return {
    id: worker,
    label: entry.label ?? worker,
    takesModel: true,
    models: (entry.models ?? []).map((m) => ({ id: m.id, label: m.label, efforts: [...(m.efforts ?? [])] })),
    efforts: [...(entry.efforts ?? [])],
  }
}

/** Whether the registry lets this agent run background jobs (`backgroundJobs: true`). Pure. */
export function registryAllowsBackground(worker: string): boolean {
  return (registry as Record<string, RegistryEntry>)[worker]?.backgroundJobs === true && BACKGROUND_WORKERS.includes(worker)
}

/**
 * Whether a setting's model and effort fit the agent: null (its default)
 * always; else one its registry lists (and an effort that model takes).
 * 'model' / 'effort' saying which is off, or null. Pure.
 */
export function ownAgentChoiceProblem(engine: OwnAgentEngine, choice: { model: string | null; effort: string | null }): 'model' | 'effort' | null {
  const offer = registryOffer(OWN_AGENT_WORKER[engine])
  if (choice.model === null && choice.effort === null) return null
  if (!offer) return 'model'
  if (choice.model !== null && !offer.models?.some((m) => m.id === choice.model)) return 'model'
  if (modelChoiceRefusal(offer, choice, OWN_AGENT_LABELS[engine])) return 'effort'
  return null
}

/** One of the person's computers, as phase 5 reads it. */
export interface OwnAgentDevice {
  deviceId: string
  name: string
  online: boolean
  platform: string
  /** Its app's version, as it last said; absent or null: not known. */
  appVersion?: string | null
  capabilities: string[]
  /** The agents allowed there for background jobs; null: not said (or before 734). */
  backgroundAgents: string[] | null
  /** Its coding agents' offers (environment.offered_workers); null: not known. */
  offers: MacWorkerOffer[] | null
  /** What its app last said of its local models (user_device.local_models, raw); absent or null: nothing said. Read for the Jobs tab's places. */
  localModels?: unknown
}

/** Why a computer can't take a background job on an agent now, or null when it can. */
export interface OwnAgentRefusal {
  code: 'DEVICE_NOT_READY' | 'AGENT_NOT_ALLOWED'
  problem: string
}

const isWindows = (platform: string) => platform.toLowerCase().startsWith('win')

/**
 * Whether `device` can run a background job on `engine`'s agent (online or
 * not). Null when it can; else the code and the sentence the page shows.
 * Pure.
 */
export function ownAgentRefusal(device: OwnAgentDevice | null, engine: OwnAgentEngine): OwnAgentRefusal | null {
  const label = OWN_AGENT_LABELS[engine]
  if (!device) return { code: 'DEVICE_NOT_READY', problem: 'That computer was removed, so this job runs as the rule below says.' }
  const name = device.name || 'that computer'
  if (isWindows(device.platform)) return { code: 'DEVICE_NOT_READY', problem: `Coding agents run on macOS only, so ${name} can’t run background jobs.` }
  if (!device.capabilities.includes('backgroundJobs') || device.backgroundAgents === null) {
    return { code: 'DEVICE_NOT_READY', problem: `The Native Intelligence app on ${name} can’t run background jobs yet. Update the app.` }
  }
  const worker = OWN_AGENT_WORKER[engine]
  const tooOld = backgroundWorkerVersionRefusal(worker, name, device.appVersion)
  if (tooOld) return { code: 'DEVICE_NOT_READY', problem: tooOld }
  if (device.offers !== null && !device.offers.some((o) => o.id === worker)) {
    return { code: 'AGENT_NOT_ALLOWED', problem: codingAgentMissingWords(name, label, device.appVersion, worker) }
  }
  if (!device.backgroundAgents.includes(worker)) {
    return { code: 'AGENT_NOT_ALLOWED', problem: `${name} hasn’t allowed ${label} to run background jobs. Add it under Configured providers; ${name} asks you to confirm.` }
  }
  return null
}

/** The agent's models and efforts on one computer, for the picker: the computer's offer when it takes one, else the registry's. Pure. */
export function ownAgentOffer(device: OwnAgentDevice, engine: OwnAgentEngine): MacWorkerOffer | null {
  return offerFor(device, OWN_AGENT_WORKER[engine])
}

function offerFor(device: OwnAgentDevice, worker: string): MacWorkerOffer | null {
  const offered = device.offers?.find((o) => o.id === worker)
  return offered?.takesModel ? offered : registryOffer(worker)
}

/** The computers that can take a background job on `engine`'s agent, for the Jobs tab's picker. Pure. */
export function ownAgentComputerViews(devices: readonly OwnAgentDevice[], engine: OwnAgentEngine): OwnAgentComputerView[] {
  return devices
    .filter((d) => ownAgentRefusal(d, engine) === null)
    .map((d) => {
      const offer = offerFor(d, OWN_AGENT_WORKER[engine])
      return {
        deviceId: d.deviceId,
        name: d.name || 'Your computer',
        engine,
        agentLabel: OWN_AGENT_LABELS[engine],
        online: d.online,
        models: (offer?.models ?? []).map((m) => ({ id: m.id, label: m.label })),
        efforts: [...(offer?.efforts ?? [])],
      }
    })
}

/** What a row set to an own agent shows: the computer, the agent's model, and why the next run won't use it (if so). Pure. */
export function ownAgentChoiceView(
  setting: { engine: OwnAgentEngine; deviceId: string | null; model: string | null; effort: string | null },
  devices: readonly OwnAgentDevice[],
): OwnAgentChoiceView {
  const device = devices.find((d) => d.deviceId === setting.deviceId) ?? null
  const offer = device ? offerFor(device, OWN_AGENT_WORKER[setting.engine]) : registryOffer(OWN_AGENT_WORKER[setting.engine])
  const refusal = ownAgentRefusal(device, setting.engine)
  return {
    deviceId: setting.deviceId ?? '',
    name: device?.name ?? '',
    engine: setting.engine,
    agentLabel: OWN_AGENT_LABELS[setting.engine],
    model: setting.model,
    modelLabel: setting.model ? offer?.models?.find((m) => m.id === setting.model)?.label ?? setting.model : null,
    effort: setting.effort,
    online: device?.online ?? false,
    problem: refusal?.problem ?? null,
  }
}
