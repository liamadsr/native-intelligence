/**
 * The "Runs on" picker's options for one job of Settings › Model providers › Models, in
 * order: Our models, Your ChatGPT plan, then per computer "A local model on
 * <name>", "Your Claude Code on <name>", "Your Codex on <name>" and "Your GitHub
 * Copilot on <name>". Built from the job's row and the
 * page's places (AiJobsResponse.places). Pure.
 *
 * Every place the job can take is listed, ready or not:
 *   - ready: picking it saves the job there;
 *   - needs setup (a local model to choose, a coding agent not yet allowed, the
 *     ChatGPT plan not connected): picking it starts that setup, and the row
 *     saves the job there once the setup is confirmed;
 *   - not possible (Windows, an app too old (for Codex, older than 0.2.123;
 *     for GitHub Copilot, older than 0.2.126),
 *     nothing installed, offline):
 *     shown, not pickable, with its sentence.
 * Two steps (the owner's word, 2026-12-07): this picker says WHERE only. A
 * computer whose app runs a model per job is one option here, "A local model
 * on <computer>"; picking it saves nothing: the row's second picker then
 * lists that computer's models (localModelOptions) and a pick there saves.
 * No computer at all: one line each for a local model and each coding agent,
 * saying the desktop app on a Mac is needed. An engine the job can't take at
 * all is one line with its reason.
 */
import type { AiJobView, ComputerPlaceView, JobEngineOption, JobPlacesView, LocalModelFound, OwnAgentEngine, OwnAgentPlace } from '@/lib/ai/jobs/api-types'
import type { LocalJobModel } from '@/lib/local-agent/local-models-view'
import type { SettingsSelectOption } from '@/components/settings/settings-select'

/** The picker's value for each kind of option. */
export const PLACE = {
  local: 'local:',
  /** `lp:<deviceId>`: a computer whose models are picked in the row's second picker. Saves nothing by itself. */
  localPlace: 'lp:',
  /** `lm:<deviceId>/<model>`: one model on a computer, its server allowed. */
  localModel: 'lm:',
  /** `setup-lm:<deviceId>/<model>`: one model whose server needs the computer's yes first. */
  setupLocalModel: 'setup-lm:',
  /** `own:<engine>:<deviceId>`: a computer's own coding agent (ownValue). */
  own: 'own:',
  setupLocal: 'setup-local:',
  /** `setup-own:<engine>:<deviceId>`: an own agent the computer asks the person to allow first. */
  setupOwn: 'setup-own:',
  connectChatgpt: 'connect:chatgpt',
  blocked: 'blocked:',
} as const

/** What picking an option does. */
export type PlaceChoice =
  | { kind: 'ours' }
  | { kind: 'chatgpt_plan' }
  | { kind: 'connect_chatgpt' }
  | { kind: 'local'; deviceId: string }
  | { kind: 'local_place'; deviceId: string; name: string }
  | { kind: 'local_model'; deviceId: string; model: string }
  | { kind: 'setup_local_model'; deviceId: string; name: string; model: string; server: string; serverName: string }
  | { kind: 'own'; engine: OwnAgentEngine; deviceId: string }
  | { kind: 'setup_local'; deviceId: string; name: string; found: LocalModelFound[] }
  | { kind: 'setup_own'; engine: OwnAgentEngine; deviceId: string; name: string }

const SETUP_BADGE = 'Set up'

/** The own agents, in the picker's order, with their names and what each runs with. */
export const OWN_AGENTS: ReadonlyArray<{ engine: OwnAgentEngine; worker: string; label: string; runsWith: string }> = [
  { engine: 'claude_code', worker: 'claude-code', label: 'Claude Code', runsWith: 'your Claude subscription' },
  { engine: 'codex', worker: 'codex', label: 'Codex', runsWith: 'your Codex sign-in' },
  { engine: 'copilot', worker: 'copilot', label: 'GitHub Copilot', runsWith: 'your GitHub Copilot plan' },
]

/** Whether `engine` names one of the own agents. */
export const isOwnAgentValue = (engine: string | null | undefined): engine is OwnAgentEngine => OWN_AGENTS.some((a) => a.engine === engine)

/** Which ComputerPlaceView field holds each own agent's place. */
const OWN_AGENT_PLACE_FIELD: Record<OwnAgentEngine, 'claudeCode' | 'codex' | 'copilot'> = { claude_code: 'claudeCode', codex: 'codex', copilot: 'copilot' }

/** The picker's value for a computer's own agent (a device id has no ':'). */
export const ownValue = (engine: OwnAgentEngine, deviceId: string, setup = false) => `${setup ? PLACE.setupOwn : PLACE.own}${engine}:${deviceId}`

function splitOwnValue(rest: string): { engine: OwnAgentEngine; deviceId: string } | null {
  const at = rest.indexOf(':')
  if (at <= 0 || at >= rest.length - 1) return null
  const engine = rest.slice(0, at)
  return isOwnAgentValue(engine) ? { engine, deviceId: rest.slice(at + 1) } : null
}

const ownPlaceOf = (place: ComputerPlaceView | undefined, engine: OwnAgentEngine): OwnAgentPlace | undefined => place?.[OWN_AGENT_PLACE_FIELD[engine]]

/** The picker's value for one model on one computer (a device id has no '/'). */
export const localModelValue = (deviceId: string, model: string, setup = false) => `${setup ? PLACE.setupLocalModel : PLACE.localModel}${deviceId}/${model}`

function splitModelValue(rest: string): { deviceId: string; model: string } | null {
  const at = rest.indexOf('/')
  return at > 0 && at < rest.length - 1 ? { deviceId: rest.slice(0, at), model: rest.slice(at + 1) } : null
}

/** The line under a model's option: its server, and what a job there should know. */
function modelLine(m: LocalJobModel, name: string): string {
  const parts = [m.serverName]
  if (!m.running) parts.push(`${name} starts it for a job`)
  if (m.contextWindow) parts.push(`${Math.round(m.contextWindow / 1024)}K window`)
  if (!m.allowed) parts.push(`${name} asks you to allow ${m.serverName} first`)
  return parts.join(' · ')
}

/** Past this many options the picker is cut, with a search box and "Show all". */
export const PICKER_SEARCH_AFTER = 12

const engineOf = (job: AiJobView, id: string): JobEngineOption | undefined => job.engines.find((e) => e.id === id)
const blockedLine = (key: string, label: string, reason: string | null): SettingsSelectOption<string> => ({
  value: `${PLACE.blocked}${key}`,
  label,
  description: reason ?? undefined,
  disabled: true,
})

/** The options, in order, for a job a person can set. */
export function placeOptions(job: AiJobView, places: JobPlacesView | null | undefined): SettingsSelectOption<string>[] {
  const options: SettingsSelectOption<string>[] = [{ value: 'ours', label: 'Our models', description: 'Native Intelligence’s models, billed as usual.' }]

  // Your ChatGPT plan.
  const plan = engineOf(job, 'chatgpt_plan')
  if (plan) {
    if (plan.selectable) {
      options.push({ value: 'chatgpt_plan', label: plan.label, description: 'Runs on your connected ChatGPT plan, at no cost here.' })
    } else if (plan.jobTakes !== false && places?.chatgpt === 'can_connect') {
      options.push({ value: PLACE.connectChatgpt, label: plan.label, description: 'Connect your ChatGPT plan, then choose it here. Nothing is billed here.', badge: 'Connect' })
    } else if (plan.jobTakes !== false && places?.chatgpt === 'needs_paid_plan') {
      options.push(blockedLine('chatgpt_plan', plan.label, 'Choosing your ChatGPT plan for a job needs a paid plan.'))
    } else if (places?.chatgpt !== 'already_on_plan') {
      options.push(blockedLine('chatgpt_plan', plan.label, plan.reason))
    }
  }

  // Each computer: its local model, then its Claude Code, its Codex, its GitHub Copilot.
  const local = engineOf(job, 'local')
  const takesLocal = !!local && local.jobTakes !== false
  const owns = OWN_AGENTS.map((a) => {
    const option = engineOf(job, a.engine)
    return { ...a, option, takes: !!option && option.jobTakes !== false, ready: (job.ownAgentComputers ?? []).filter((c) => c.engine === a.engine) }
  })
  const ownReady = owns.flatMap((o) => o.ready)
  const computers = places?.computers ?? []
  // Every computer the page knows, the places' first, then any ready one the places don't name.
  const ids: Array<{ deviceId: string; name: string }> = [
    ...computers.map((c) => ({ deviceId: c.deviceId, name: c.name })),
    ...job.localComputers.filter((c) => !computers.some((p) => p.deviceId === c.deviceId)).map((c) => ({ deviceId: c.deviceId, name: c.name })),
    ...ownReady
      .filter((c, i) => ownReady.findIndex((o) => o.deviceId === c.deviceId) === i)
      .filter((c) => !computers.some((p) => p.deviceId === c.deviceId) && !job.localComputers.some((l) => l.deviceId === c.deviceId))
      .map((c) => ({ deviceId: c.deviceId, name: c.name })),
  ]

  for (const { deviceId, name } of ids) {
    const place = computers.find((c) => c.deviceId === deviceId)
    if (takesLocal && place?.localModel.state === 'models') {
      // One per job: the computer is one place here; its models are the second picker's.
      const { models } = place.localModel
      const group = name
      if (!local!.selectable && local!.reason) {
        options.push({ ...blockedLine(`local:${deviceId}`, `A local model on ${name}`, local!.reason), group })
      } else {
        // The place only: its models are the row's second picker (localModelOptions).
        const servers = [...new Set(models.map((m) => m.serverName))].join(', ')
        options.push({
          value: `${PLACE.localPlace}${deviceId}`,
          label: `A local model on ${name}`,
          description: `${models.length === 1 ? '1 model' : `${models.length} models`} found there (${servers}). Nothing is billed here.`,
          group,
        })
      }
    } else if (takesLocal) {
      const ready = local!.selectable ? job.localComputers.find((c) => c.deviceId === deviceId && c.modelLabel) : undefined
      const label = `A local model on ${name}`
      if (ready) {
        options.push({ value: `${PLACE.local}${deviceId}`, label, description: `${ready.modelLabel}, on ${name}. Nothing is billed here.` })
      } else if (place?.localModel.state === 'needs_model') {
        options.push({ value: `${PLACE.setupLocal}${deviceId}`, label, description: `Choose one of the models found on ${name}; ${name} asks you to confirm.`, badge: SETUP_BADGE })
      } else if (place?.localModel.state === 'unavailable') {
        options.push(blockedLine(`local:${deviceId}`, label, place.localModel.reason))
      } else if (place?.localModel.state === 'ready') {
        // Ready on the computer, but this job can't take it now (the engine's own reason).
        options.push(blockedLine(`local:${deviceId}`, label, local!.reason))
      }
    }
    for (const own of owns) {
      if (!own.takes) continue
      const ready = own.option!.selectable ? own.ready.find((c) => c.deviceId === deviceId) : undefined
      const label = `Your ${own.label} on ${name}`
      const at = ownPlaceOf(place, own.engine)
      const key = `own:${own.engine}:${deviceId}`
      if (ready) {
        options.push({ value: ownValue(own.engine, deviceId), label, description: `Runs on ${name} with ${own.runsWith}. Nothing is billed here.` })
      } else if (at?.state === 'off' && at.canAsk) {
        options.push({ value: ownValue(own.engine, deviceId, true), label, description: `${name} asks you to confirm before ${own.label} runs jobs there.`, badge: SETUP_BADGE })
      } else if (at?.state === 'off' || at?.state === 'unavailable') {
        options.push(blockedLine(key, label, at.reason))
      } else if (at?.state === 'on') {
        options.push(blockedLine(key, label, own.option!.reason))
      }
    }
  }

  // A computer engine the job takes but can't use anywhere listed above: one line with the reason (no computer at all, or not wired yet).
  if (local && (!takesLocal || ids.length === 0)) options.push(blockedLine('local', 'A local model', local.reason))
  for (const own of owns) {
    if (own.option && (!own.takes || ids.length === 0)) options.push(blockedLine(own.engine, `Your ${own.label}`, own.option.reason))
  }

  // The engines the job can't take at all.
  for (const e of job.otherEngines ?? []) {
    const label = e.id === 'local' ? 'A local model' : (OWN_AGENTS.find((a) => a.engine === e.id) ? `Your ${e.label}` : e.label)
    options.push(blockedLine(e.id, label, e.reason))
  }
  return options
}

/**
 * The second picker's options for a computer that runs a model per job: each
 * model found there, by its own name, its server on the line under it. One
 * whose server has the person's yes saves at once; one whose server doesn't
 * starts that yes (the computer's confirm) and saves on it; one that can't
 * run a job says why. Empty for a computer that isn't one of those.
 * `job` null: for no one job ("Everything" on the Models page).
 */
export function localModelOptions(job: Pick<AiJobView, 'setting'> | null, places: JobPlacesView | null | undefined, deviceId: string): SettingsSelectOption<string>[] {
  const place = places?.computers.find((c) => c.deviceId === deviceId)
  if (!place || place.localModel.state !== 'models') return []
  const { models, chosen } = place.localModel
  const name = place.name
  const options: SettingsSelectOption<string>[] = []
  // A job saved before to the model picked on the computer itself keeps that option.
  if (chosen && job?.setting?.engine === 'local' && job.setting.deviceId === deviceId && !job.setting.model) {
    options.push({ value: `${PLACE.local}${deviceId}`, label: chosen, description: `The model picked on ${name} for its own agent.` })
  }
  for (const m of models) {
    if (m.problem) options.push(blockedLine(`lm:${deviceId}/${m.model}`, m.model, m.problem))
    else if (m.allowed) options.push({ value: localModelValue(deviceId, m.model), label: m.model, description: modelLine(m, name) })
    else if (place.online) options.push({ value: localModelValue(deviceId, m.model, true), label: m.model, description: modelLine(m, name), badge: SETUP_BADGE })
    else options.push(blockedLine(`lm:${deviceId}/${m.model}`, m.model, `${name} is offline. Open the Native Intelligence app on it to allow ${m.serverName}.`))
  }
  return options
}

/** What picking `value` does; null for a value that does nothing (a line that can't be picked). */
export function placeChoice(value: string, places: JobPlacesView | null | undefined): PlaceChoice | null {
  if (value === 'ours') return { kind: 'ours' }
  if (value === 'chatgpt_plan') return { kind: 'chatgpt_plan' }
  if (value === PLACE.connectChatgpt) return { kind: 'connect_chatgpt' }
  if (value.startsWith(PLACE.localPlace)) {
    const c = places?.computers.find((p) => p.deviceId === value.slice(PLACE.localPlace.length))
    return c && c.localModel.state === 'models' ? { kind: 'local_place', deviceId: c.deviceId, name: c.name } : null
  }
  if (value.startsWith(PLACE.local)) return { kind: 'local', deviceId: value.slice(PLACE.local.length) }
  if (value.startsWith(PLACE.localModel)) {
    const v = splitModelValue(value.slice(PLACE.localModel.length))
    return v ? { kind: 'local_model', ...v } : null
  }
  if (value.startsWith(PLACE.setupLocalModel)) {
    const v = splitModelValue(value.slice(PLACE.setupLocalModel.length))
    const c = v ? places?.computers.find((p) => p.deviceId === v.deviceId) : undefined
    if (!v || !c || c.localModel.state !== 'models') return null
    const m = c.localModel.models.find((x) => x.model === v.model)
    if (!m || m.allowed) return m ? { kind: 'local_model', ...v } : null
    return { kind: 'setup_local_model', deviceId: c.deviceId, name: c.name, model: m.model, server: m.server, serverName: m.serverName }
  }
  if (value.startsWith(PLACE.own)) {
    const v = splitOwnValue(value.slice(PLACE.own.length))
    return v ? { kind: 'own', ...v } : null
  }
  const computer = (id: string) => places?.computers.find((c) => c.deviceId === id)
  if (value.startsWith(PLACE.setupLocal)) {
    const c = computer(value.slice(PLACE.setupLocal.length))
    if (!c || c.localModel.state !== 'needs_model') return null
    return { kind: 'setup_local', deviceId: c.deviceId, name: c.name, found: c.localModel.found }
  }
  if (value.startsWith(PLACE.setupOwn)) {
    const v = splitOwnValue(value.slice(PLACE.setupOwn.length))
    const c = v ? computer(v.deviceId) : undefined
    if (!v || !c) return null
    return { kind: 'setup_own', engine: v.engine, deviceId: c.deviceId, name: c.name }
  }
  return null
}
