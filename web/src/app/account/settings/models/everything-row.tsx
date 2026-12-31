'use client'

/**
 * "Everything", above the job list of Settings › Model providers: one place and one
 * model there for every job at once (the owner's ask, 2026-12-07: "Run
 * everything on …", whether our models, the person's ChatGPT plan, their
 * Claude Code, Codex, GitHub Copilot or a local model).
 *
 * The same two steps as a row (./job-row.tsx): where, then the model there.
 * The places are the ones some job's row offers (./place-options.ts), each
 * saying how many jobs can run there; a place with a model to pick saves
 * nothing until the model is picked. Picking applies at once: every job
 * that can take it is saved through one PUT /api/account/ai-jobs/bulk
 * (./apply-to-all.ts says what each gets), the rows below show their new
 * settings, and a line says what happened, with every job that stayed as it
 * was listed under it with where it still runs, and any that couldn't be saved. Undo puts the saved ones back.
 *
 * Nothing of its own is stored: it writes each job's setting, and every row
 * stays its own to change. The trigger shows the place and model every job
 * shares now, if they share one, else "Choose where everything runs".
 * Not shown when fewer than two jobs can be set (a free ChatGPT account,
 * before the database holds settings).
 *
 * Few words, as the rows (2026-12-08): "All jobs", its info button
 * (EVERYTHING_LINE, in full, ./info-popover.tsx), one short line, the pickers.
 */
import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import { oneAtATime } from '@/lib/account-setting'
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/settings-select'
import type { AiJobView, AiJobsBulkItem, AiJobsBulkResponse, AiJobsResponse, OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import { AI_JOBS_URL, saveErrorFrom } from './format'
import { AGENT_DEFAULT, ChooseModelLine, ROW } from './job-row'
import { InfoPopover } from './info-popover'
import { localModelOptions, OWN_AGENTS, PICKER_SEARCH_AFTER, PLACE, placeChoice, placeOptions } from './place-options'
import { configurableJobs, fixedJobNames, placeValueOf, planEverything, sharedChoice, summarize, undoItemFor, type EverythingChoice } from './apply-to-all'

export const AI_JOBS_BULK_URL = `${AI_JOBS_URL}/bulk`

const AUTO = 'auto'

/** What its info button says. */
export const EVERYTHING_LINE = 'Pick one place and one model for every job. Each job can still be changed below.'
/** The one short line on the row. */
export const EVERYTHING_SHORT = 'One place and model for every job.'
export const EVERYTHING_PROMPT = 'Choose where everything runs'
export const EVERYTHING_FAILED = 'Couldn’t save. Every job keeps the setting it had.'

type Result = { done: string | null; stayed: Array<{ label: string; stays: string }>; failed: string | null; undo: AiJobsBulkItem[] | null; undone?: boolean }

/** An own agent's place value (`own:<engine>:<deviceId>`), read. */
function ownPlaceOf(value: string): { engine: OwnAgentEngine; deviceId: string } | null {
  const choice = placeChoice(value, null)
  return choice?.kind === 'own' ? { engine: choice.engine, deviceId: choice.deviceId } : null
}

const agentLabel = (engine: OwnAgentEngine) => OWN_AGENTS.find((a) => a.engine === engine)?.label ?? 'Your coding agent'

/** The places some job offers, enabled, in the row's order: ours, the plan, then each computer. */
function placeList(jobs: AiJobView[], data: AiJobsResponse): SettingsSelectOption<string>[] {
  const counts = new Map<string, { option: SettingsSelectOption<string>; jobs: number }>()
  for (const job of jobs) {
    for (const o of placeOptions(job, data.places)) {
      if (o.disabled) continue
      const kind = o.value === 'ours' || o.value === 'chatgpt_plan' || [PLACE.localPlace, PLACE.local, PLACE.own].some((p) => o.value.startsWith(p))
      if (!kind) continue
      const seen = counts.get(o.value)
      if (seen) seen.jobs++
      else counts.set(o.value, { option: o, jobs: 1 })
    }
  }
  const ownOf = (value: string) => (value.startsWith(PLACE.own) ? ownPlaceOf(value) : null)
  const computerOrder = (value: string) => {
    const id = ownOf(value)?.deviceId ?? value.slice(value.indexOf(':') + 1)
    const i = data.places.computers.findIndex((c) => c.deviceId === id)
    return i < 0 ? data.places.computers.length : i
  }
  // Per computer: its local model, then each own agent in OWN_AGENTS' order.
  const slot = (value: string) => {
    const own = ownOf(value)
    return own ? 1 + OWN_AGENTS.findIndex((a) => a.engine === own.engine) : 0
  }
  const rank = (value: string) =>
    value === 'ours' ? 0 : value === 'chatgpt_plan' ? 1 : 2 + computerOrder(value) * (1 + OWN_AGENTS.length) + slot(value)
  return [...counts.values()]
    .sort((a, b) => rank(a.option.value) - rank(b.option.value))
    .map(({ option, jobs: n }) => ({
      value: option.value,
      label: option.label,
      description: n === jobs.length ? 'Every job can run there.' : `${n} of ${jobs.length} jobs can run there; the rest stay as they are.`,
    }))
}

/** The computer's name, from the page's places. */
function computerName(data: AiJobsResponse, deviceId: string): string {
  return data.places.computers.find((c) => c.deviceId === deviceId)?.name ?? data.localComputers.find((c) => c.deviceId === deviceId)?.name ?? 'your computer'
}

export function EverythingRow({ data, onReplace }: { data: AiJobsResponse; onReplace: (job: AiJobView) => void }) {
  const jobs = useMemo(() => configurableJobs(data), [data])
  // A place picked whose model is still to choose: nothing saved yet.
  const [choosing, setChoosing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  const places = useMemo(() => placeList(jobs, data), [jobs, data])
  const fixed = useMemo(() => fixedJobNames(data), [data])
  if (jobs.length < 2) return null

  const shared = sharedChoice(jobs)
  const sharedValue = shared ? placeValueOf(shared) : null
  const placeValue = choosing ?? (sharedValue && places.some((p) => p.value === sharedValue) ? sharedValue : '')
  const placeLabel = places.find((p) => p.value === placeValue)?.label

  // Step two: the models at the place picked (or shared now).
  const modelStep = modelOptions(placeValue, jobs, data)
  const modelValue = choosing || !shared ? '' : sharedModelValue(shared)

  /** Apply `choice` to every job that can take it. */
  async function apply(choice: EverythingChoice) {
    const plan = planEverything(jobs, data.places, choice)
    const words = choiceWords(choice, jobs, data)
    setChoosing(null)
    setResult(null)
    if (plan.items.length === 0) {
      setResult({ ...summarize({ target: words.target, saved: [], skipped: plan.skipped, failed: [] }), undo: null })
      return
    }
    const before = new Map<string, AiJobView>(jobs.map((j) => [j.key, j]))
    setBusy(true)
    try {
      const answer = await send(plan.items.map((i) => i.item))
      if (!answer) {
        setResult({ done: null, stayed: [], failed: EVERYTHING_FAILED, undo: null })
        return
      }
      const byKey = new Map(plan.items.map((i) => [i.key, i]))
      const saved: Array<{ label: string; defaultInstead: boolean }> = []
      const failed: Array<{ label: string; message: string }> = []
      const undo: AiJobsBulkItem[] = []
      for (const r of answer.results) {
        const planned = byKey.get(r.key)
        if (!planned) continue
        if (r.ok) {
          onReplace(r.job)
          saved.push({ label: planned.label, defaultInstead: planned.defaultInstead })
          const was = before.get(r.key)
          if (was) undo.push(undoItemFor(was))
        } else failed.push({ label: planned.label, message: saveErrorFrom({ code: r.code, error: r.error }) })
      }
      setResult({
        ...summarize({ target: words.target, saved, skipped: plan.skipped, failed, instead: words.instead, modelLabel: words.modelLabel }),
        undo: undo.length > 0 ? undo : null,
      })
    } finally {
      setBusy(false)
    }
  }

  async function undoLast(items: AiJobsBulkItem[]) {
    setBusy(true)
    try {
      const answer = await send(items)
      if (!answer) {
        setResult((r) => (r ? { ...r, failed: 'Couldn’t put them back. Change each job below instead.' } : r))
        return
      }
      const failed = answer.results.filter((r) => !r.ok)
      for (const r of answer.results) if (r.ok) onReplace(r.job)
      const label = (key: string) => jobs.find((j) => j.key === key)?.label ?? key
      setResult({
        done: 'Put back as they were.',
        stayed: [],
        failed:
          failed.length === 0
            ? null
            : `${failed.length} couldn’t be put back: ${failed.map((f) => `${label(f.key)} (${saveErrorFrom(f.ok ? null : { code: f.code, error: f.error }).replace(/\.$/, '')})`).join('; ')}.`,
        undo: null,
        undone: true,
      })
    } finally {
      setBusy(false)
    }
  }

  function pickPlace(value: string) {
    setResult(null)
    if (value === 'ours' || value.startsWith(PLACE.localPlace) || value.startsWith(PLACE.own)) {
      // Where only: the model there is the second step.
      setChoosing(value)
      return
    }
    if (value === 'chatgpt_plan') void apply({ place: 'chatgpt_plan' })
    else if (value.startsWith(PLACE.local)) void apply({ place: 'local', deviceId: value.slice(PLACE.local.length), model: null })
  }

  function pickModel(value: string) {
    const place = placeValue
    if (place === 'ours') void apply({ place: 'ours', model: value === AUTO ? null : value })
    else if (place.startsWith(PLACE.own)) {
      const own = ownPlaceOf(place)
      if (own) void apply({ place: 'own', engine: own.engine, deviceId: own.deviceId, model: value === AGENT_DEFAULT ? null : value })
    }
    else if (place.startsWith(PLACE.localPlace)) {
      const choice = placeChoice(value, data.places)
      if (choice?.kind === 'local_model') void apply({ place: 'local', deviceId: choice.deviceId, model: choice.model })
    }
  }

  return (
    <section data-everything="">
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">Everything</h3>
      <div className="rounded-xl border border-border bg-card">
        <div className={`${ROW} flex-wrap gap-y-2`}>
          <div className="min-w-[14rem] flex-1">
            <p className="flex min-h-6 items-center gap-x-1.5 text-sm font-medium">
              <span>All jobs</span>
              <InfoPopover label="About All jobs">
                <p data-everything-about="">{EVERYTHING_LINE}</p>
                <p>A job that can’t run at the place picked stays as it is; each one is listed after a change, with where it still runs, and Undo.</p>
                {fixed.length > 0 && <p data-everything-fixed="">These are set elsewhere or fixed, so they never move from here: {fixed.join(', ')}.</p>}
              </InfoPopover>
            </p>
            <p className="line-clamp-1 text-[13px] text-muted-foreground">{EVERYTHING_SHORT}</p>
          </div>
          <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
            <SettingsSelect
              ariaLabel="Everything engine"
              value={placeValue}
              options={places}
              triggerLabel={placeLabel ? undefined : <span className="text-muted-foreground">{EVERYTHING_PROMPT}</span>}
              onChange={pickPlace}
              disabled={busy}
              width="w-64"
              panelWidth="w-80"
            />
            {modelStep.length > 0 && (
              <SettingsSelect
                ariaLabel="Everything model"
                value={modelValue}
                options={modelStep}
                triggerLabel={modelValue ? undefined : <span className="text-muted-foreground">Choose a model</span>}
                onChange={pickModel}
                disabled={busy}
                width="w-60"
                panelWidth="w-80"
                searchAfter={PICKER_SEARCH_AFTER}
                searchLabel="Search models"
              />
            )}
          </div>
        </div>
        {choosing && (
          <ChooseModelLine marker="data-everything-choose-model" onCancel={() => setChoosing(null)}>
            Choose a model there. Nothing changes until you do.
          </ChooseModelLine>
        )}
        {result?.done && (
          <p role="status" data-everything-done="" className="-mt-1 flex items-start gap-1.5 px-5 pb-3 text-xs text-muted-foreground">
            <Check className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span>
              {result.done}
              {result.undo && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => void undoLast(result.undo!)}
                    disabled={busy}
                    className="text-foreground/80 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
                  >
                    Undo
                  </button>
                </>
              )}
            </span>
          </p>
        )}
        {result && result.stayed.length > 0 && (
          <ul data-everything-stayed="" className="-mt-1 list-disc space-y-0.5 pb-3 pl-12 pr-5 text-xs text-muted-foreground">
            {result.stayed.map((s) => (
              <li key={s.label}>
                <span className="text-foreground/80">{s.label}</span> stays on {s.stays}.
              </li>
            ))}
          </ul>
        )}
        {result?.failed && (
          <p role="alert" data-everything-failed="" className="-mt-1 px-5 pb-3 text-xs text-destructive">
            {result.failed}
          </p>
        )}
      </div>
    </section>
  )

  async function send(items: AiJobsBulkItem[]): Promise<AiJobsBulkResponse | null> {
    try {
      const res = await oneAtATime(() =>
        fetch(AI_JOBS_BULK_URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) }),
      )
      const body = (await res.json().catch(() => null)) as AiJobsBulkResponse | null
      return res.ok && body && Array.isArray(body.results) ? body : null
    } catch {
      return null
    }
  }
}

/** The second picker's value for a choice every job shares ('' for a place with no second step). */
function sharedModelValue(choice: EverythingChoice): string {
  switch (choice.place) {
    case 'ours':
      return choice.model ?? AUTO
    case 'local':
      return choice.model ? `${PLACE.localModel}${choice.deviceId}/${choice.model}` : ''
    case 'own':
      return choice.model ?? AGENT_DEFAULT
    default:
      return ''
  }
}

/** The second step's options at a place; empty for a place with nothing to pick (the plan, a computer whose model is picked there). */
function modelOptions(placeValue: string, jobs: AiJobView[], data: AiJobsResponse): SettingsSelectOption<string>[] {
  if (placeValue === 'ours') {
    // Every model some job can run, each saying on how many; Auto first.
    const models = new Map<string, { label: string; description: string; jobs: number; locked: boolean }>()
    for (const job of jobs) {
      for (const m of job.models) {
        const seen = models.get(m.id) ?? { label: m.label, description: m.description, jobs: 0, locked: true }
        if (!m.lockedByPlan) {
          seen.jobs++
          seen.locked = false
        }
        models.set(m.id, seen)
      }
    }
    return [
      { value: AUTO, label: 'Auto', description: 'Each job on its own model today.' },
      ...[...models.entries()].map(([id, m]) => ({
        value: id,
        label: m.label,
        description: m.locked ? m.description : m.jobs === jobs.length ? m.description : `${m.jobs} of ${jobs.length} jobs can run it; the rest use Auto.`,
        disabled: m.locked,
        badge: m.locked ? 'Paid plans' : undefined,
      })),
    ]
  }
  if (placeValue.startsWith(PLACE.localPlace)) {
    const deviceId = placeValue.slice(PLACE.localPlace.length)
    const name = computerName(data, deviceId)
    const place = data.places.computers.find((c) => c.deviceId === deviceId)
    const found = place?.localModel.state === 'models' ? place.localModel.models : []
    // A model whose server still needs the computer's yes: that yes is asked from one job's own picker.
    return localModelOptions(null, data.places, deviceId).map((o) => {
      if (!o.value.startsWith(PLACE.setupLocalModel)) return o
      const server = found.find((m) => m.model === o.label)?.serverName ?? 'its model server'
      return { value: `${PLACE.blocked}${o.value}`, label: o.label, description: `${name} asks you to allow ${server} first: pick this model on one job below.`, disabled: true }
    })
  }
  const own = placeValue.startsWith(PLACE.own) ? ownPlaceOf(placeValue) : null
  if (own) {
    const name = computerName(data, own.deviceId)
    const offer = jobs.flatMap((j) => j.ownAgentComputers ?? []).find((c) => c.deviceId === own.deviceId && c.engine === own.engine)
    const label = offer?.agentLabel ?? agentLabel(own.engine)
    return [
      { value: AGENT_DEFAULT, label: `${label}’s default`, description: `Whatever ${label} uses on ${name}.` },
      ...(offer?.models ?? []).map((m) => ({ value: m.id, label: m.label })),
    ]
  }
  return []
}

/** How the line names a choice: where they now run, and what a job that can't run the model gets. */
function choiceWords(choice: EverythingChoice, jobs: AiJobView[], data: AiJobsResponse): { target: string; instead?: string; modelLabel?: string } {
  switch (choice.place) {
    case 'ours': {
      if (!choice.model) return { target: 'Auto on our models' }
      const label = jobs.flatMap((j) => j.models).find((m) => m.id === choice.model)?.label ?? choice.model
      return { target: label, instead: 'Auto', modelLabel: label }
    }
    case 'chatgpt_plan':
      return { target: 'your ChatGPT plan' }
    case 'local': {
      const name = computerName(data, choice.deviceId)
      const picked = data.localComputers.find((c) => c.deviceId === choice.deviceId)?.modelLabel
      return { target: choice.model ? `${choice.model} on ${name}` : picked ? `${picked} on ${name}` : `a local model on ${name}` }
    }
    case 'own': {
      const name = computerName(data, choice.deviceId)
      const offer = jobs.flatMap((j) => j.ownAgentComputers ?? []).find((c) => c.deviceId === choice.deviceId && c.engine === choice.engine)
      const agent = offer?.agentLabel ?? agentLabel(choice.engine)
      const model = choice.model ? (offer?.models.find((m) => m.id === choice.model)?.label ?? choice.model) : null
      return { target: model ? `${model} in your ${agent} on ${name}` : `your ${agent} on ${name}`, instead: `${agent}’s default`, modelLabel: model ?? undefined }
    }
  }
}
