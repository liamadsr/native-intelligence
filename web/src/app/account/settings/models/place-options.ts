/**
 * The "Runs on" picker's options for one job of Settings › Models › Jobs, in
 * order: Our models, Your ChatGPT plan, then per computer "A local model on
 * <name>" and "Your Claude Code on <name>". Built from the job's row and the
 * page's places (AiJobsResponse.places). Pure.
 *
 * Every place the job can take is listed, ready or not:
 *   - ready: picking it saves the job there;
 *   - needs setup (a local model to choose, Claude Code not yet allowed, the
 *     ChatGPT plan not connected): picking it starts that setup, and the row
 *     saves the job there once the setup is confirmed;
 *   - not possible (Windows, an app too old, nothing installed, offline):
 *     shown, not pickable, with its sentence.
 * No computer at all: one line each for a local model and Claude Code,
 * saying the desktop app on a Mac is needed. An engine the job can't take at
 * all is one line with its reason.
 */
import type { AiJobView, JobEngineOption, JobPlacesView, LocalModelFound } from '@/lib/ai/jobs/api-types'
import type { SettingsSelectOption } from '@/components/settings/settings-select'

/** The picker's value for each kind of option. */
export const PLACE = {
  local: 'local:',
  own: 'own:',
  setupLocal: 'setup-local:',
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
  | { kind: 'own'; deviceId: string }
  | { kind: 'setup_local'; deviceId: string; name: string; found: LocalModelFound[] }
  | { kind: 'setup_own'; deviceId: string; name: string }

const SETUP_BADGE = 'Set up'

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

  // Each computer: its local model, then its Claude Code.
  const local = engineOf(job, 'local')
  const own = engineOf(job, 'claude_code')
  const takesLocal = !!local && local.jobTakes !== false
  const takesOwn = !!own && own.jobTakes !== false
  const ownReady = (job.ownAgentComputers ?? []).filter((c) => c.engine === 'claude_code')
  const computers = places?.computers ?? []
  // Every computer the page knows, the places' first, then any ready one the places don't name.
  const ids: Array<{ deviceId: string; name: string }> = [
    ...computers.map((c) => ({ deviceId: c.deviceId, name: c.name })),
    ...job.localComputers.filter((c) => !computers.some((p) => p.deviceId === c.deviceId)).map((c) => ({ deviceId: c.deviceId, name: c.name })),
    ...ownReady.filter((c) => !computers.some((p) => p.deviceId === c.deviceId) && !job.localComputers.some((l) => l.deviceId === c.deviceId)).map((c) => ({ deviceId: c.deviceId, name: c.name })),
  ]

  for (const { deviceId, name } of ids) {
    const place = computers.find((c) => c.deviceId === deviceId)
    if (takesLocal) {
      const ready = local!.selectable ? job.localComputers.find((c) => c.deviceId === deviceId) : undefined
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
    if (takesOwn) {
      const ready = own!.selectable ? ownReady.find((c) => c.deviceId === deviceId) : undefined
      const label = `Your Claude Code on ${name}`
      const cc = place?.claudeCode
      if (ready) {
        options.push({ value: `${PLACE.own}${deviceId}`, label, description: `Runs on ${name} with your Claude subscription. Nothing is billed here.` })
      } else if (cc?.state === 'off' && cc.canAsk) {
        options.push({ value: `${PLACE.setupOwn}${deviceId}`, label, description: `${name} asks you to confirm before Claude Code runs jobs there.`, badge: SETUP_BADGE })
      } else if (cc?.state === 'off') {
        options.push(blockedLine(`own:${deviceId}`, label, cc.reason))
      } else if (cc?.state === 'unavailable') {
        options.push(blockedLine(`own:${deviceId}`, label, cc.reason))
      } else if (cc?.state === 'on') {
        options.push(blockedLine(`own:${deviceId}`, label, own!.reason))
      }
    }
  }

  // A computer engine the job takes but can't use anywhere listed above: one line with the reason (no computer at all, or not wired yet).
  if (local && (!takesLocal || ids.length === 0)) options.push(blockedLine('local', 'A local model', local.reason))
  if (own && (!takesOwn || ids.length === 0)) options.push(blockedLine('claude_code', 'Your Claude Code', own.reason))
  // Codex: named only beside a Claude Code that can be chosen, with its reason.
  const codex = engineOf(job, 'codex')
  if (codex && !codex.selectable && codex.reason && ownReady.length > 0 && own?.selectable) options.push(blockedLine('codex', codex.label, codex.reason))

  // The engines the job can't take at all.
  for (const e of job.otherEngines ?? []) {
    const label = e.id === 'local' ? 'A local model' : e.id === 'claude_code' ? 'Your Claude Code' : e.label
    options.push(blockedLine(e.id, label, e.reason))
  }
  return options
}

/** What picking `value` does; null for a value that does nothing (a line that can't be picked). */
export function placeChoice(value: string, places: JobPlacesView | null | undefined): PlaceChoice | null {
  if (value === 'ours') return { kind: 'ours' }
  if (value === 'chatgpt_plan') return { kind: 'chatgpt_plan' }
  if (value === PLACE.connectChatgpt) return { kind: 'connect_chatgpt' }
  if (value.startsWith(PLACE.local)) return { kind: 'local', deviceId: value.slice(PLACE.local.length) }
  if (value.startsWith(PLACE.own)) return { kind: 'own', deviceId: value.slice(PLACE.own.length) }
  const computer = (id: string) => places?.computers.find((c) => c.deviceId === id)
  if (value.startsWith(PLACE.setupLocal)) {
    const c = computer(value.slice(PLACE.setupLocal.length))
    if (!c || c.localModel.state !== 'needs_model') return null
    return { kind: 'setup_local', deviceId: c.deviceId, name: c.name, found: c.localModel.found }
  }
  if (value.startsWith(PLACE.setupOwn)) {
    const c = computer(value.slice(PLACE.setupOwn.length))
    if (!c) return null
    return { kind: 'setup_own', deviceId: c.deviceId, name: c.name }
  }
  return null
}
