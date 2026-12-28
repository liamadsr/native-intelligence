'use client'

/**
 * One row of Settings › Model providers' job list: a job, the model it runs
 * on and, where the job has one, its effort; a "Changed" mark and Reset when
 * it is off Auto.
 *
 * Few words on the row (the owner's ask, 2026-12-08): its name, an info
 * button (./info-popover.tsx), its one-line description, and the pickers on
 * the right. The explanation is behind the info button: the description in
 * full, "Runs on …", the notes below (LOCAL_MODEL_NOTE and the others), the
 * Auto explanation, the daily-cap note, the rule's default words, a locked
 * job's reason and its cost over 30 days. Under the row only states and
 * controls: the rule's control, the setup and save lines, problems and
 * errors.
 *
 * A pick saves at once (PUT /api/account/ai-jobs/[key]; Auto on both controls
 * is a DELETE, the row going back to Auto) and shows at once; a refused save
 * puts the old pick back and says why in a line under the row, as the model
 * setting in Preferences did.
 *
 * Modes: `edit` (the controls), `readonly` (what it runs on, as words: the
 * database can't hold its setting yet), `plan` (a free account: the ChatGPT
 * plan's model runs, nothing to pick; a job on the plan says so, and a job
 * the plan doesn't include says that instead). A locked job always shows its
 * value with a lock, and no control; its reason is behind the info button.
 *
 * The effort offered is the chosen model's (`models[].efforts`): switching to
 * a model that can't run the effort set puts the effort back to Auto.
 *
 * Two steps: the first picker says where the job runs, the second which model
 * there. A computer that runs a model per job is one place; picking it saves
 * nothing, the second picker then lists its models and a pick there saves.
 *
 * Phase 2: its info button says where its next run happens. Every row a person can set has a "Runs on"
 * picker (./place-options.ts): our models, the person's ChatGPT plan, and per
 * computer a local model and each coding agent (Claude Code, Codex, GitHub
 * Copilot), ready or not. A place that needs
 * setting up starts its setup from the picker (a model to choose, the
 * computer's confirm: ./use-computer-ask.ts, ./place-setup.tsx) and the job
 * is saved there once the computer says yes; one that can't be used says
 * why. On the plan the model is the plan's own, so the model and effort
 * pickers go.
 *
 * The conversation jobs (the main agent's two, meetings) on a computer say
 * how they answer there: whole answers, no web, sends wait for a yes.
 *
 * Phase 3: a job that runs on a computer has its rule for when that computer
 * isn't available under its row (unavailable-rule.tsx: the control, when it
 * can be changed; else its words behind the info button), even on a locked row
 * (coding on a computer: what it runs on is the computer's, the rule is the
 * person's). Nothing shows for a job on our servers.
 *
 * Phase 4: a background job can think on a model on one of the person's
 * computers. The engine picker offers "A local model on <computer>" for each
 * computer whose app answers model calls with a model picked there
 * (`job.localComputers`); set to one, the row shows that model and computer
 * instead of the model and effort pickers, the rule control, and (behind the
 * info button) one sentence: a smaller model may do worse, and there it can't send, share or
 * post anything, or reach the web (S2: off-server-tools.ts withholds the
 * rest; nothing of that kind is in any work run's ceiling).
 *
 * Phase 5: a job of the person's (the main agent's turns, meetings and every
 * background job; not skills or cloud coding) can be handed to the person's own Claude Code, Codex or GitHub Copilot on
 * one of their computers, as a restricted session (our tools only). The
 * engine picker offers "Your Claude Code on <computer>", "Your Codex on
 * <computer>" and "Your GitHub Copilot on <computer>" for each computer that
 * said yes to that agent (`job.ownAgentComputers`); Codex on an app older
 * than 0.2.123, and GitHub Copilot older than 0.2.127, show as not
 * selectable, with the reason. Set to one, the row
 * shows the agent's model (null: the agent's own default) and effort from
 * that computer's offer, the rule control, and (behind the info button) one
 * sentence. A problem with the agent (`ownAgent.problem`) is said plainly,
 * under the row.
 *
 * Resets never show twice for one thing (`job.resets`): the row's Reset
 * clears the engine part (DELETE ?part=engine, the rule kept); the rule
 * control clears the rule (?part=rule), worded "Use the job's own rule" when
 * the row's Reset is there too.
 */
import { useRef, useState, type ReactNode } from 'react'
import { Check, Lock } from 'lucide-react'
import { oneAtATime } from '@/lib/account-setting'
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/settings-select'
import type { AiJobMutationResponse, AiJobView, FixedServiceView, JobPlacesView } from '@/lib/ai/jobs/api-types'
import type { OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import { AI_JOBS_URL, CHATGPT_CONNECT_HREF, effortLabel, formatUsd, resetUrl, saveErrorFrom, SAVE_FAILED, whereItRuns } from './format'
import { isOwnAgentValue, localModelOptions, localModelValue, OWN_AGENTS, ownValue, PICKER_SEARCH_AFTER, PLACE, placeChoice, placeOptions } from './place-options'
import { InfoPopover } from './info-popover'
import { PlaceSetupLine, setupEndedWords, type SetupState } from './place-setup'
import { RuleAbout, UnavailableRule } from './unavailable-rule'
import { useComputerAsk } from './use-computer-ask'

export type JobRowMode = 'edit' | 'readonly' | 'plan'

const AUTO = 'auto'

interface Pick {
  engine: 'ours' | 'chatgpt_plan' | 'local' | OwnAgentEngine
  model: string | null
  effort: string | null
  /** The computer, for `local` and an own agent. */
  deviceId?: string | null
}

/** The engine picker's value for a computer's model. */
const LOCAL_PREFIX = PLACE.local
/** The own agent's model picker's value for the agent's own default. */
export const AGENT_DEFAULT = 'agent-default'

const isOwnEngine = isOwnAgentValue
const usesDevice = (e: Pick['engine']) => e === 'local' || isOwnEngine(e)

/** What the person's own agent runs with ("your Claude subscription"). */
const runsWith = (engine: OwnAgentEngine) => OWN_AGENTS.find((a) => a.engine === engine)?.runsWith ?? 'your own sign-in'

/** The one sentence a job on the person's own agent shows. */
export function ownAgentNote(engine: OwnAgentEngine): string {
  return `Runs with ${runsWith(engine)}, with Native Intelligence’s tools only: it can’t send, share or post anything, or reach the web.`
}

/** The one sentence a job on a computer's model shows. */
export const LOCAL_MODEL_NOTE = 'A smaller model on your computer may do this less well than ours, and there it has Native Intelligence’s tools only: it can’t send, share or post anything, or reach the web.'

/** The conversation jobs (the main agent's two, meetings): on a computer they answer people, so their notes say how. */
const CONVERSATION_JOBS = new Set(['main_messages', 'main_scheduled', 'meetings'])

/** A conversation job on a computer's model. */
export const LOCAL_CONVERSATION_NOTE =
  'Answers arrive whole, not word by word, and it can’t reach the web. Anything that sends, shares or posts waits for your yes. A smaller model on your computer may do this less well than ours.'

/** Meetings on a computer's model: everything about a call runs there, one call at a time, so it is slower; with the computer off, the live parts run on our models. */
export const MEETINGS_LOCAL_NOTE = 'Live notes, the suggestions it makes during a call, the notes after a meeting and your chat with your agent during a call all run there. They are slower than on our models, and when that computer is off they run on our models instead. A long meeting is read in parts first, so its notes take longer.'

/** A conversation job on the person's own coding agent. */
export function ownConversationNote(engine: OwnAgentEngine): string {
  return `Runs with ${runsWith(engine)} on that computer. Answers arrive whole, not word by word, and it can’t reach the web. Anything that sends, shares or posts waits for your yes.`
}

/** Meetings on the person's own coding agent. */
export function ownMeetingsNote(engine: OwnAgentEngine): string {
  return `Runs with ${runsWith(engine)} on that computer, with Native Intelligence’s tools only: the live notes, the suggestions during a call and the notes after it. It starts afresh for each part of the meeting, so it is slower than our models, and a suggestion that comes too late is dropped. Its answers to people in a call, and your chat with your agent during one, stay on our models: someone is waiting. When that computer can’t take a part, our models do it.`
}

/** What of a job stays on our models when it is on the person's own coding agent, where something does. */
export const OWN_AGENT_STAYS: Readonly<Record<string, string>> = {
  drafts: 'Continue-writing arrives whole, not word by word. Text for a web form stays on our models, as it is needed within seconds, and so does a draft from a file.',
}

/** After a computer says yes, how often (and how many times) the save is tried while its app reports the change. */
export const SETUP_SAVE_RETRY_MS = 3000
export const SETUP_SAVE_TRIES = 30
const NOT_YET_CODES = new Set(['AGENT_NOT_ALLOWED', 'DEVICE_NOT_READY'])

type Status = { kind: 'saved'; modelLabel: string; reset: boolean } | { kind: 'error'; message: string } | null

const EFFORT_DESCRIPTIONS: Record<string, string> = {
  light: 'Answers quickly.',
  standard: 'Thinks longer before it answers.',
}

/** A row's frame (also "Everything" above the groups, ./everything-row.tsx): one tight row, about two lines tall. */
export const ROW = 'flex items-center justify-between gap-4 px-5 py-3'
/** A line under a row (a state, a control or a problem: never an explanation, which is behind the info button). */
export const UNDER = '-mt-1 px-5 pb-3 text-xs'
/** A small mark beside a row's name ("Changed"). */
export const BADGE = 'rounded-full border border-border px-1.5 py-px text-[10px] font-normal text-muted-foreground'
const VALUE_TEXT = 'flex max-w-[16rem] shrink-0 items-center gap-1.5 text-right text-[13px] text-muted-foreground'

function isChanged(job: AiJobView, pick: Pick): boolean {
  return (
    pick.engine !== 'ours' ||
    (pick.model !== null && pick.model !== job.default.model) ||
    (pick.effort !== null && pick.effort !== (job.default.effort ?? null))
  )
}

export function JobRow({
  job,
  mode,
  onReplace,
  places,
  onPlacesChanged,
  placesSavable = true,
}: {
  job: AiJobView
  mode: JobRowMode
  onReplace: (job: AiJobView) => void
  /** Every place a job could run (AiJobsResponse.places); absent: only the ready ones the row names. */
  places?: JobPlacesView | null
  /** A setup from the picker changed a computer: the page reads every row again. */
  onPlacesChanged?: () => void
  /** False before the database can hold a job's setting (migration 729): only our models, so no "Runs on" picker. */
  placesSavable?: boolean
}) {
  // The pick being saved, shown before the answer; null once it lands or fails.
  const [pending, setPending] = useState<Pick | null>(null)
  const [status, setStatus] = useState<Status>(null)
  // A place being set up from the picker, and the pick to save once its computer says yes.
  const [setup, setSetup] = useState<SetupState | null>(null)
  const target = useRef<{ pick: Pick; name: string } | null>(null)
  // Step one done, step two not yet: a computer picked as the place, its model still to choose. Nothing is saved.
  const [choosing, setChoosing] = useState<{ deviceId: string; name: string } | null>(null)
  const { post } = useComputerAsk((answer) => {
    const t = target.current
    if (!t) return
    if (answer === 'confirmed') void saveAfterSetup(t.pick, t.name)
    else {
      target.current = null
      setSetup({ kind: 'ended', message: setupEndedWords(answer, t.name, null) })
    }
  })

  const savedEngine = job.setting?.engine
  const saved: Pick = {
    engine: savedEngine === 'chatgpt_plan' || savedEngine === 'local' || isOwnEngine(savedEngine) ? savedEngine : 'ours',
    model: job.setting?.model ?? null,
    effort: job.setting?.effort ?? null,
    deviceId: savedEngine === 'local' || isOwnEngine(savedEngine) ? job.setting!.deviceId : null,
  }
  // What a reset can clear (before the server says: the setting's engine part, and a saved rule).
  const resets = job.resets ?? {
    engine: !!job.setting && (job.setting.engine !== 'ours' || job.setting.model !== null || job.setting.effort !== null),
    rule: job.unavailableRule?.source === 'setting',
  }
  const shown = pending ?? saved
  const changed = pending ? isChanged(job, pending) : job.changed
  const saving = pending !== null

  /** One save of `next` (a reset is a DELETE of the engine part). */
  async function request(next: Pick, reset: boolean) {
    // In line with the account's other saves: the main agent's pick is kept
    // in the account's metadata, and two rewrites at once could undo each
    // other.
    const res = await oneAtATime(() =>
      reset
        ? fetch(resetUrl(job.key, 'engine'), { method: 'DELETE' })
        : fetch(`${AI_JOBS_URL}/${encodeURIComponent(job.key)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              engine: next.engine,
              model: next.model,
              effort: next.effort,
              ...(usesDevice(next.engine) ? { deviceId: next.deviceId ?? null } : {}),
            }),
          }),
    )
    const body = (await res.json().catch(() => null)) as (Partial<AiJobMutationResponse> & { code?: unknown; error?: unknown }) | null
    return { res, body }
  }

  /**
   * After the computer said yes: save the job there. Its app reports the
   * change with its next check-in, so until then the save is refused as not
   * yet allowed or not ready; it is tried again for a while.
   */
  async function saveAfterSetup(next: Pick, name: string) {
    setSetup({ kind: 'saving', name })
    for (let tries = 1; ; tries++) {
      try {
        const { res, body } = await request(next, false)
        if (res.ok && body?.job) {
          target.current = null
          onReplace(body.job)
          // A local model is named by the job's own model (the resolved model is what a fallback runs).
          setSetup({ kind: 'saved', label: next.engine === 'local' && next.model ? `${next.model} on ${name}` : body.job.resolved.modelLabel })
          onPlacesChanged?.()
          return
        }
        if (!(res.status === 400 && NOT_YET_CODES.has(String(body?.code))) || tries >= SETUP_SAVE_TRIES) {
          target.current = null
          setSetup({ kind: 'ended', message: res.ok ? SAVE_FAILED : saveErrorFrom(body) })
          onPlacesChanged?.()
          return
        }
      } catch {
        if (tries >= SETUP_SAVE_TRIES) {
          target.current = null
          setSetup({ kind: 'ended', message: SAVE_FAILED })
          return
        }
      }
      await new Promise((r) => setTimeout(r, SETUP_SAVE_RETRY_MS))
    }
  }

  /** Ask a computer for a setup, then (on its yes) save `next` there. */
  function startSetup(deviceId: string, name: string, next: Pick, what: Parameters<typeof post>[1]) {
    target.current = { pick: next, name }
    setStatus(null)
    setSetup({ kind: 'confirm', name })
    void post(deviceId, what)
  }

  async function save(next: Pick) {
    if (next.engine === shown.engine && next.model === shown.model && next.effort === shown.effort && (next.deviceId ?? null) === (shown.deviceId ?? null)) return
    const reset = next.engine === 'ours' && next.model === null && next.effort === null
    setPending(next)
    setStatus(null)
    setSetup(null)
    try {
      const { res, body } = await request(next, reset)
      if (!res.ok || !body?.job) {
        setStatus({ kind: 'error', message: res.ok ? SAVE_FAILED : saveErrorFrom(body) })
        return
      }
      onReplace(body.job)
      setStatus({ kind: 'saved', modelLabel: body.job.resolved.modelLabel, reset })
    } catch {
      setStatus({ kind: 'error', message: SAVE_FAILED })
    } finally {
      setPending(null)
    }
  }

  const locked = job.locked
  const showControls = mode === 'edit' && !locked
  // A pick saved earlier that the plan holds back: each run uses Auto.
  const heldBack = !pending && job.setting !== null && job.resolved.settingIgnored === 'plan'
  // The job set to the ChatGPT plan, but no plan is connected now: it runs on our models.
  const planGone = !pending && job.setting?.engine === 'chatgpt_plan' && job.resolved.settingIgnored === 'plan_not_connected'
  const localSelectable = job.engines.some((e) => e.id === 'local' && e.selectable)
  const computers = localSelectable ? job.localComputers : []
  const onPlanEngine = shown.engine === 'chatgpt_plan'
  const onLocal = shown.engine === 'local'
  const onOwn = isOwnEngine(shown.engine)
  const ownEngine: OwnAgentEngine = isOwnEngine(shown.engine) ? shown.engine : 'claude_code'
  const ownSelectable = job.engines.some((e) => e.id === ownEngine && e.selectable)
  const ownComputers = ownSelectable ? (job.ownAgentComputers ?? []).filter((c) => c.engine === ownEngine) : []
  // Every place the job could run, ready or needing setup, and the ones it can't, with why (./place-options.ts).
  const engineOptions: SettingsSelectOption<string>[] = placeOptions(job, places)
  // The job's own model on a computer (one per job), when it names one.
  const ownLocalModel = onLocal ? shown.model : null
  // The computer whose models the second picker lists: the one just picked, else the saved one (a model per job there).
  const savedPlace = onLocal && shown.deviceId ? places?.computers.find((c) => c.deviceId === shown.deviceId) : undefined
  const savedPerJob = onLocal && !!shown.deviceId && (!!ownLocalModel || savedPlace?.localModel.state === 'models')
  const modelsOn = choosing?.deviceId ?? (savedPerJob ? shown.deviceId! : null)
  const localPlaceValue = modelsOn ? `${PLACE.localPlace}${modelsOn}` : ''
  // Saved to a computer that can't take it now: still shown, so the picker names it.
  if (savedPerJob && !choosing && !engineOptions.some((o) => o.value === localPlaceValue)) {
    engineOptions.push({
      value: localPlaceValue,
      label: `A local model on ${job.localComputer?.name || 'a computer that can’t take it now'}`,
      description: job.localComputer?.problem ?? 'Pick another place.',
      disabled: true,
    })
  } else if (onLocal && !savedPerJob && shown.deviceId && !computers.some((c) => c.deviceId === shown.deviceId && c.modelLabel)) {
    engineOptions.push({ value: `${LOCAL_PREFIX}${shown.deviceId}`, label: 'A local model on a computer that can’t take it now', description: 'Pick another engine, or pick a model on that computer.', disabled: true })
  }
  // Step two for a computer: its models. The saved one stays listed when the computer no longer offers it.
  const localOptions: SettingsSelectOption<string>[] = modelsOn ? localModelOptions(job, places, modelsOn) : []
  const savedModelOption = !choosing && ownLocalModel ? localOptions.find((o) => o.value === localModelValue(modelsOn!, ownLocalModel) || o.value === localModelValue(modelsOn!, ownLocalModel, true) || o.value === `${PLACE.blocked}lm:${modelsOn}/${ownLocalModel}`) : undefined
  if (!choosing && ownLocalModel && modelsOn && !savedModelOption) {
    localOptions.push({ value: localModelValue(modelsOn, ownLocalModel), label: ownLocalModel, description: job.localComputer?.problem ?? 'Not found on that computer now. Pick another model.', disabled: true })
  }
  const localModelPicked = choosing ? '' : ownLocalModel ? (savedModelOption?.value ?? localModelValue(modelsOn ?? '', ownLocalModel)) : `${LOCAL_PREFIX}${shown.deviceId ?? ''}`
  // Saved to an own agent the computer can't take now: still shown, so the picker names it.
  if (onOwn && shown.deviceId && !ownComputers.some((c) => c.deviceId === shown.deviceId)) {
    engineOptions.push({
      value: ownValue(ownEngine, shown.deviceId),
      label: job.ownAgent?.name ? `Your ${job.ownAgent.agentLabel} on ${job.ownAgent.name}` : 'Your coding agent on a computer that can’t take it now',
      description: job.ownAgent?.problem ?? `Pick another place, or add its ${OWN_AGENTS.find((a) => a.engine === ownEngine)!.label} under Configured providers above.`,
      disabled: true,
    })
  }
  // Every row a person can set shows where it runs, even with one place to pick: the others say why not.
  const showEngine = showControls && (placesSavable || shown.engine !== 'ours')
  const settingUp = setup?.kind === 'confirm' || setup?.kind === 'saving'
  const conversation = CONVERSATION_JOBS.has(job.key)

  function pickPlace(value: string) {
    const choice = placeChoice(value, places)
    if (!choice) return
    if (choice.kind === 'local_place') {
      // Where only: the second picker lists that computer's models, and a pick there saves.
      setStatus(null)
      setSetup(null)
      setChoosing(savedPerJob && shown.deviceId === choice.deviceId ? null : { deviceId: choice.deviceId, name: choice.name })
      return
    }
    setChoosing(null)
    if (choice.kind === 'connect_chatgpt') {
      window.location.assign(CHATGPT_CONNECT_HREF)
      return
    }
    if (choice.kind === 'setup_local') {
      setStatus(null)
      setSetup({ kind: 'choose_model', deviceId: choice.deviceId, name: choice.name, found: choice.found })
      return
    }
    if (choice.kind === 'setup_local_model') {
      // One yes per model server, on the computer: then this job is saved to the model.
      startSetup(choice.deviceId, choice.name, { engine: 'local', model: choice.model, effort: null, deviceId: choice.deviceId }, {
        serverForJobs: { server: choice.server, jobs: true },
      })
      return
    }
    if (choice.kind === 'local_model') {
      void save({ engine: 'local', model: choice.model, effort: null, deviceId: choice.deviceId })
      return
    }
    if (choice.kind === 'setup_own') {
      startSetup(choice.deviceId, choice.name, { engine: choice.engine, model: null, effort: null, deviceId: choice.deviceId }, {
        backgroundAgent: { worker: OWN_AGENTS.find((a) => a.engine === choice.engine)!.worker, allow: true },
      })
      return
    }
    void save(
      choice.kind === 'local'
        ? { engine: 'local', model: null, effort: null, deviceId: choice.deviceId }
        : choice.kind === 'own'
          ? { engine: choice.engine, model: null, effort: null, deviceId: choice.deviceId }
          : choice.kind === 'chatgpt_plan'
            ? { engine: 'chatgpt_plan', model: null, effort: null }
            : { engine: 'ours', model: null, effort: null },
    )
  }
  // An own agent's trigger names the agent and the computer in few words (the option says it in full).
  const engineTrigger = modelsOn
    ? `Local model · ${choosing?.name ?? savedPlace?.name ?? job.localComputer?.name ?? 'not available'}`
    : onOwn ? `${agentLabelOf(job, ownEngine, shown.deviceId)} · ${ownNameOf(job, ownEngine, shown.deviceId) || 'not available'}` : undefined
  const engineValue = modelsOn ? localPlaceValue : onLocal ? `${LOCAL_PREFIX}${shown.deviceId ?? ''}` : onOwn ? ownValue(ownEngine, shown.deviceId ?? '') : shown.engine
  const local = job.localComputer && job.localComputer.deviceId === shown.deviceId ? job.localComputer : (computers.find((c) => c.deviceId === shown.deviceId) ?? null)
  const localName = local?.name || ''
  const localWords = ownLocalModel
    ? `${ownLocalModel} on ${localName || 'a computer that can’t take it now'}`
    : local && local.name ? `${local.modelLabel} on ${local.name}` : 'a local model on a computer that can’t take it now'

  // The own agent: its computer's offer (models, efforts) and what the server says of the choice.
  const ownComputer = onOwn ? (ownComputers.find((c) => c.deviceId === shown.deviceId) ?? null) : null
  const ownAgent = onOwn && job.ownAgent && job.ownAgent.engine === ownEngine && job.ownAgent.deviceId === shown.deviceId ? job.ownAgent : null
  const agentLabel = ownComputer?.agentLabel ?? ownAgent?.agentLabel ?? OWN_AGENTS.find((a) => a.engine === ownEngine)!.label
  const ownName = ownComputer?.name || ownAgent?.name || ''
  const ownWords = ownName ? `your ${agentLabel} on ${ownName}` : `${agentLabel} on a computer that can’t take it now`
  const agentDefault = `${agentLabel}’s default`
  const ownModelOptions: SettingsSelectOption<string>[] = [
    { value: AGENT_DEFAULT, label: agentDefault, description: `Whatever ${agentLabel} uses on ${ownName || 'that computer'}.` },
    ...(ownComputer?.models ?? []).map((m) => ({ value: m.id, label: m.label })),
  ]
  const ownModelValue = shown.model ?? AGENT_DEFAULT
  const ownModelLabel = shown.model === null ? agentDefault : (ownComputer?.models.find((m) => m.id === shown.model)?.label ?? ownAgent?.modelLabel ?? shown.model)
  const ownEfforts = ownComputer?.efforts ?? []
  const ownEffortOptions: SettingsSelectOption<string>[] = [
    { value: AUTO, label: 'Auto', description: `${agentLabel}’s usual effort.` },
    ...ownEfforts.map((e) => ({ value: e, label: effortLabel(e) })),
  ]
  const ownEffortValue = shown.effort && ownEfforts.includes(shown.effort) ? shown.effort : AUTO
  const saveOwn = (model: string | null, effort: string | null) =>
    void save({ engine: ownEngine, model, effort, deviceId: shown.deviceId ?? null })

  const modelOptions: SettingsSelectOption<string>[] = [
    {
      value: AUTO,
      label: 'Auto',
      description: job.autoNote ?? `Today’s model for this job, ${job.default.modelLabel}.`,
    },
    ...job.models.map((m) => ({
      value: m.id,
      label: m.label,
      description: m.description,
      disabled: m.lockedByPlan,
      badge: m.lockedByPlan ? 'Paid plans' : undefined,
    })),
  ]
  const modelValue = shown.model ?? AUTO
  const modelTrigger =
    modelValue === AUTO ? (
      <>
        Auto <span className="text-muted-foreground">· {job.default.modelLabel}</span>
      </>
    ) : (
      (job.models.find((m) => m.id === modelValue)?.label ?? job.setting?.modelLabel ?? modelValue)
    )

  // The efforts the shown model can run (the job's, narrowed per model).
  const shownModel = job.models.find((m) => m.id === (shown.model ?? job.default.model))
  const modelEfforts = shownModel?.efforts ?? job.efforts
  const effortsFor = (model: string | null) => job.models.find((m) => m.id === (model ?? job.default.model))?.efforts ?? job.efforts
  const effortOptions: SettingsSelectOption<string>[] = [
    {
      value: AUTO,
      label: 'Auto',
      description: job.default.effort ? `Its usual effort, ${effortLabel(job.default.effort)}.` : 'Its usual effort.',
    },
    ...modelEfforts.map((e) => ({ value: e, label: effortLabel(e), description: EFFORT_DESCRIPTIONS[e] })),
  ]
  // A saved effort this model can't run is not run (the resolver refuses it): the run uses Auto's, so the page says Auto.
  const effortValue = shown.effort && (modelEfforts as readonly string[]).includes(shown.effort) ? shown.effort : AUTO
  // A Strong (or dearer) pick counts toward the daily Strong limit: one sentence says so.
  const capNote = showControls && job.dailyCapNote && shownModel?.premium && !shownModel.lockedByPlan ? job.dailyCapNote : null
  const planUnavailable = mode === 'plan' ? job.chatgptPlanUnavailable : null
  // The row's Reset clears the engine part only; a saved rule has its own, in the rule control.
  const showReset = showControls && (pending ? isChanged(job, pending) : changed && resets.engine)
  const onPlan = mode === 'plan' && job.onChatgptPlan

  // What the info button says (./info-popover.tsx): the job in full, where it runs, and why.
  const autoWords = job.autoNote ?? `Auto keeps it on today’s model for this job, ${job.default.modelLabel}.`
  const about = (
    <>
      <p className="text-foreground">{job.description}</p>
      <p data-job-where="">Runs on {onLocal ? localWords : onOwn ? ownWords : whereItRuns(job.resolved)}</p>
      {locked && job.lockedReason && (
        <p data-job-locked-reason="" className="flex items-start gap-1.5">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          <span>{job.lockedReason}</span>
        </p>
      )}
      {planUnavailable && <p data-job-plan-unavailable="">{planUnavailable}</p>}
      {onLocal && !choosing && mode === 'edit' && (
        <p data-job-local-note="">
          {conversation ? LOCAL_CONVERSATION_NOTE : LOCAL_MODEL_NOTE}
          {job.key === 'meetings' && ` ${MEETINGS_LOCAL_NOTE}`}
        </p>
      )}
      {onOwn && mode === 'edit' && (
        <p data-job-own-note="">
          {job.key === 'meetings' ? ownMeetingsNote(ownEngine) : conversation ? ownConversationNote(ownEngine) : ownAgentNote(ownEngine)}
          {OWN_AGENT_STAYS[job.key] && ` ${OWN_AGENT_STAYS[job.key]}`}
        </p>
      )}
      {showControls && !onLocal && !onOwn && !onPlanEngine && !modelsOn && <p data-job-auto-note="">{autoWords}</p>}
      {status?.kind !== 'error' && !heldBack && capNote && <p data-job-cap-note="">{capNote}</p>}
      {job.unavailableRule && mode !== 'plan' && <RuleAbout job={job} rule={job.unavailableRule} editable={mode === 'edit' && job.unavailableRule.editable} />}
      {job.cost30d && job.cost30d.costUsd > 0 && <p data-job-cost="">{formatUsd(job.cost30d.costUsd)} in the last 30 days</p>}
    </>
  )

  return (
    <div data-job-row={job.key}>
      <div className={`${ROW} flex-wrap gap-y-2`}>
        <div className="min-w-[14rem] flex-1">
          <p className="flex min-h-6 flex-wrap items-center gap-x-1.5 text-sm font-medium">
            <span>{job.label}</span>
            <InfoPopover label={`About ${job.label}`}>{about}</InfoPopover>
            {changed && !locked && (
              <span data-job-changed="" className={BADGE}>
                Changed
              </span>
            )}
            {showReset && (
              <button
                type="button"
                onClick={() => void save({ engine: 'ours', model: null, effort: null, deviceId: null })}
                disabled={saving}
                aria-label={`Reset ${job.label} to Auto`}
                className="text-xs font-normal text-foreground/80 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
              >
                Reset
              </button>
            )}
          </p>
          <p className="line-clamp-1 text-[13px] text-muted-foreground" title={job.description}>
            {job.description}
          </p>
        </div>

        {showControls ? (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {showEngine && (
              <SettingsSelect
                ariaLabel={`${job.label} engine`}
                value={engineValue}
                options={engineOptions}
                triggerLabel={engineTrigger}
                onChange={pickPlace}
                disabled={saving || settingUp}
                width={onOwn || modelsOn ? 'w-64' : 'w-60'}
                panelWidth="w-80"
              />
            )}
            {modelsOn ? (
              <SettingsSelect
                ariaLabel={`${job.label} model`}
                value={localModelPicked}
                options={localOptions}
                triggerLabel={choosing ? <span className="text-muted-foreground">Choose a model</span> : undefined}
                onChange={pickPlace}
                disabled={saving || settingUp}
                width="w-60"
                panelWidth="w-80"
                searchAfter={PICKER_SEARCH_AFTER}
                searchLabel="Search models"
              />
            ) : onLocal ? (
              <span data-job-value="" data-job-local="" className={VALUE_TEXT}>
                {local?.modelLabel || 'Local model'}
              </span>
            ) : onOwn ? (
              ownComputer ? (
                <>
                  {ownEfforts.length > 0 && (
                    <SettingsSelect
                      ariaLabel={`${job.label} effort`}
                      value={ownEffortValue}
                      options={ownEffortOptions}
                      onChange={(v) => saveOwn(shown.model, v === AUTO ? null : v)}
                      disabled={saving}
                      width="w-28"
                      panelWidth="w-56"
                    />
                  )}
                  <SettingsSelect
                    ariaLabel={`${job.label} model`}
                    value={ownModelValue}
                    options={ownModelOptions}
                    onChange={(v) => saveOwn(v === AGENT_DEFAULT ? null : v, shown.effort)}
                    disabled={saving}
                    width="w-48"
                    panelWidth="w-72"
                  />
                </>
              ) : (
                <span data-job-value="" data-job-own="" className={VALUE_TEXT}>
                  {ownModelLabel}
                </span>
              )
            ) : onPlanEngine ? (
              <span data-job-value="" className={VALUE_TEXT}>
                {job.resolved.engine === 'chatgpt_plan' ? job.resolved.modelLabel : job.default.modelLabel}
              </span>
            ) : (
              <>
                {modelEfforts.length > 0 && (
                  <SettingsSelect
                    ariaLabel={`${job.label} effort`}
                    value={effortValue}
                    options={effortOptions}
                    onChange={(v) => void save({ engine: 'ours', model: shown.model, effort: v === AUTO ? null : v })}
                    disabled={saving}
                    width="w-28"
                    panelWidth="w-64"
                  />
                )}
                <SettingsSelect
                  ariaLabel={`${job.label} model`}
                  value={modelValue}
                  options={modelOptions}
                  triggerLabel={modelTrigger}
                  onChange={(v) => {
                    const model = v === AUTO ? null : v
                    // An effort the new model can't run goes back to Auto.
                    const effort = shown.effort !== null && effortsFor(model).includes(shown.effort as never) ? shown.effort : null
                    void save({ engine: 'ours', model, effort })
                  }}
                  disabled={saving}
                  width="w-60"
                />
              </>
            )}
          </div>
        ) : (
          <span data-job-value="" className={VALUE_TEXT}>
            {locked && !planUnavailable && <Lock className="h-3.5 w-3.5 shrink-0" aria-label="Locked" />}
            <span>{planUnavailable ? 'Not on your ChatGPT plan' : job.resolved.modelLabel}</span>
            {onPlan && (
              <span data-job-on-plan="" className={BADGE}>
                ChatGPT plan
              </span>
            )}
          </span>
        )}
      </div>

      {job.unavailableRule && mode !== 'plan' && (
        <div className={UNDER}>
          <UnavailableRule
            job={job}
            rule={job.unavailableRule}
            editable={mode === 'edit' && job.unavailableRule.editable}
            canReset={resets.rule}
            besideRowReset={resets.engine && showControls}
            onReplace={onReplace}
          />
        </div>
      )}
      <PlaceSetupLine
        setup={setup}
        onCancel={() => setSetup(null)}
        onChooseModel={(server, model) => {
          if (setup?.kind !== 'choose_model') return
          startSetup(setup.deviceId, setup.name, { engine: 'local', model: null, effort: null, deviceId: setup.deviceId }, { server, model })
        }}
      />
      {choosing && mode === 'edit' && (
        <ChooseModelLine marker="data-job-choose-model" onCancel={() => setChoosing(null)}>
          Choose a model on {choosing.name}. Nothing changes until you do.
        </ChooseModelLine>
      )}
      {ownLocalModel && mode === 'edit' && !pending && job.localComputer?.problem && (
        <p data-job-local-problem="" className={`${UNDER} text-amber-700 dark:text-amber-400`}>
          {job.localComputer.problem}
        </p>
      )}
      {onOwn && mode === 'edit' && !pending && ownAgent?.problem && (
        <p data-job-own-problem="" className={`${UNDER} text-amber-700 dark:text-amber-400`}>
          {ownAgent.problem}
        </p>
      )}
      {status?.kind === 'error' && (
        <p role="alert" className={`${UNDER} text-destructive`}>
          {status.message}
        </p>
      )}
      {!status && heldBack && (
        <p className={`${UNDER} text-muted-foreground`}>{job.setting?.modelLabel ?? 'That model'} needs a paid plan, so this job runs on Auto for now.</p>
      )}
      {!status && planGone && (
        <p data-job-plan-gone="" className={`${UNDER} text-muted-foreground`}>
          Your ChatGPT plan isn’t connected, so this job runs on our models for now.
        </p>
      )}
      {status?.kind === 'saved' && (
        <p role="status" className={`${UNDER} flex items-center gap-1 text-muted-foreground`}>
          <Check className="h-3.5 w-3.5 text-emerald-500" />
          {status.reset ? `Back to Auto. Its next run uses ${status.modelLabel}.` : `Saved. Its next run uses ${status.modelLabel}.`}
        </p>
      )}
    </div>
  )
}

/** Step one done, step two not yet: the line under a row that says a model is still to choose, with Cancel. */
export function ChooseModelLine({ marker, onCancel, children }: { marker: string; onCancel: () => void; children: ReactNode }) {
  return (
    <p {...{ [marker]: '' }} className={`${UNDER} flex items-center gap-3 text-muted-foreground`}>
      <span>{children}</span>
      <button type="button" onClick={onCancel} className="text-foreground/80 underline-offset-2 hover:text-foreground hover:underline">
        Cancel
      </button>
    </p>
  )
}

/** The agent's name for a job's own-agent computer (the offer's, else the saved choice's). */
function agentLabelOf(job: AiJobView, engine: OwnAgentEngine, deviceId: string | null | undefined): string {
  const chosen = job.ownAgent?.engine === engine && job.ownAgent.deviceId === deviceId ? job.ownAgent : null
  return (job.ownAgentComputers.find((c) => c.engine === engine && c.deviceId === deviceId) ?? chosen)?.agentLabel ?? OWN_AGENTS.find((a) => a.engine === engine)!.label
}

/** The computer's name for a job's own agent; empty when it can't take it now. */
function ownNameOf(job: AiJobView, engine: OwnAgentEngine, deviceId: string | null | undefined): string {
  const chosen = job.ownAgent
  return job.ownAgentComputers.find((c) => c.engine === engine && c.deviceId === deviceId)?.name || (chosen && chosen.engine === engine && chosen.deviceId === deviceId ? chosen.name : '')
}

/** A service of its own (Fixed group): what it runs on, with a lock, never set; why it is fixed is behind its info button. */
export function FixedServiceRow({ service }: { service: FixedServiceView }) {
  return (
    <div data-fixed-service={service.key} className={ROW}>
      <div className="min-w-0 flex-1">
        <p className="flex min-h-6 items-center gap-x-1.5 text-sm font-medium">
          <span>{service.label}</span>
          <InfoPopover label={`About ${service.label}`}>
            <p className="text-foreground">{service.description}</p>
            <p data-job-locked-reason="" className="flex items-start gap-1.5">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              <span>{service.lockedReason}</span>
            </p>
          </InfoPopover>
        </p>
        <p className="line-clamp-1 text-[13px] text-muted-foreground" title={service.description}>
          {service.description}
        </p>
      </div>
      <span data-job-value="" className={VALUE_TEXT}>
        <Lock className="h-3.5 w-3.5 shrink-0" aria-label="Locked" />
        <span>{service.runsOn}</span>
      </span>
    </div>
  )
}
