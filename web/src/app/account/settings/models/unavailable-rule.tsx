'use client'

/**
 * A job's rule for when its computer isn't available (docs/plans/models-and-jobs.md
 * §4, phase 3), for a job that runs on a computer (`job.unavailableRule`);
 * nothing otherwise. Two parts since 2026-12-08:
 *
 *  - `UnavailableRule`: one compact line under the job's row, only when the
 *    person can change the rule (or clear a saved one):
 *
 *      If that computer is off: [Wait up to] [1 hour] [then use our models]
 *                               [Use our models now] / [Skip this run]
 *
 *  - `RuleAbout`: what the job's info button says of it (./info-popover.tsx):
 *    the job's own rule in plain words ("Its default. …" / "Default: …"),
 *    and the rule itself as words when there is no control.
 *
 * What runs now is preselected: the saved rule, or the job's own. A pick saves
 * at once (PUT /api/account/ai-jobs/[key] with the rule alone); Reset is a
 * DELETE of the rule part only (`?part=rule`), back to the job's own, the
 * job's engine kept. Beside the row's own Reset (which clears the engine) it
 * reads "Use the job's own rule", so no two buttons say the same thing. When
 * falling back only offers the work elsewhere (coding: a cloud run needs the
 * person's yes), the words say "offer", never "use".
 */
import { useState } from 'react'
import { Check } from 'lucide-react'
import { oneAtATime } from '@/lib/account-setting'
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/settings-select'
import type { AiJobMutationResponse, AiJobView, JobUnavailableRuleView } from '@/lib/ai/jobs/api-types'
import type { JobRule } from '@/lib/ai/jobs/catalog'
import { AI_JOBS_URL, resetUrl, ruleSummary, saveErrorFrom, SAVE_FAILED, waitLabel } from './format'

type Kind = 'wait' | 'fallback' | 'skip'
type Status = { kind: 'saved' } | { kind: 'error'; message: string } | null

function sameRule(a: JobRule, b: JobRule): boolean {
  return a.ifUnavailable === b.ifUnavailable && (a.waitMinutes ?? null) === (b.waitMinutes ?? null) && (a.waitThen ?? null) === (b.waitThen ?? null)
}

/** The kinds of rule a job offers: no wait where it offers none, no skip for work a person is waiting on. */
function ruleKinds(job: AiJobView, rule: JobUnavailableRuleView): Kind[] {
  // A conversation never waits on a computer, and a person's own message or
  // meeting always gets an answer.
  const neverSkips = job.key === 'main_messages' || job.key === 'meetings'
  return (['wait', 'fallback', 'skip'] as const).filter((k) => (k === 'wait' ? rule.waitChoices.length > 0 : k === 'skip' ? !neverSkips : true))
}

/** The rule has a control under the row: it can be changed, and there is more than one thing to pick. */
export function ruleControlShown(job: AiJobView, rule: JobUnavailableRuleView, editable: boolean): boolean {
  return editable && ruleKinds(job, rule).length > 1
}

/** What the job's info button says of its rule: the rule as words when it has no control, and the job's own rule. */
export function RuleAbout({ job, rule, editable }: { job: AiJobView; rule: JobUnavailableRuleView; editable: boolean }) {
  return (
    <div data-job-rule-about="" className="space-y-1">
      {!ruleControlShown(job, rule, editable) && (
        <p data-job-rule={job.key}>
          <span data-job-rule-words="">If that computer is off: {ruleSummary(rule.current, rule.fallbackNeedsYes)}</span>
        </p>
      )}
      <p data-job-rule-default="">
        {rule.source === 'default' ? 'Its default. ' : 'Default: '}
        {rule.defaultWords}
      </p>
    </div>
  )
}

export function UnavailableRule({
  job,
  rule,
  editable,
  canReset = rule.source === 'setting',
  besideRowReset = false,
  onReplace,
}: {
  job: AiJobView
  rule: JobUnavailableRuleView
  editable: boolean
  /** A saved rule can be cleared (`job.resets.rule`). */
  canReset?: boolean
  /** The row shows its own Reset (the engine): this one then says what it clears. */
  besideRowReset?: boolean
  onReplace: (job: AiJobView) => void
}) {
  const [pending, setPending] = useState<JobRule | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const shown = pending ?? rule.current
  const saving = pending !== null
  const offer = rule.fallbackNeedsYes
  const ours = offer ? 'offer our models' : 'use our models'

  async function save(next: JobRule) {
    if (sameRule(next, shown)) return
    const reset = sameRule(next, rule.default)
    setPending(next)
    setStatus(null)
    try {
      const res = await oneAtATime(() =>
        reset
          ? fetch(resetUrl(job.key, 'rule'), { method: 'DELETE' })
          : fetch(`${AI_JOBS_URL}/${encodeURIComponent(job.key)}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              // Only the rule: the server keeps the job's saved engine part (a PUT changes only the parts it names).
              body: JSON.stringify({ ifUnavailable: next.ifUnavailable, waitMinutes: next.waitMinutes, waitThen: next.waitThen }),
            }),
      )
      const body = (await res.json().catch(() => null)) as (Partial<AiJobMutationResponse> & { code?: unknown }) | null
      if (!res.ok || !body?.job) {
        setStatus({ kind: 'error', message: res.ok ? SAVE_FAILED : saveErrorFrom(body) })
        return
      }
      onReplace(body.job)
      setStatus({ kind: 'saved' })
    } catch {
      setStatus({ kind: 'error', message: SAVE_FAILED })
    } finally {
      setPending(null)
    }
  }

  const isDefault = (r: JobRule) => sameRule(r, rule.default)
  const defaultMark = 'Its default.'
  const firstWait = rule.default.waitMinutes ?? rule.waitChoices[0] ?? 60
  const allKinds: SettingsSelectOption<Kind>[] = [
    { value: 'wait', label: 'Wait up to', description: 'Holds the run until the computer is back, for as long as you pick.' },
    {
      value: 'fallback',
      label: offer ? 'Offer our models now' : 'Use our models now',
      description: offer
        ? `Doesn’t wait: you can run it in the cloud instead, on your yes.${isDefault({ ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }) ? ` ${defaultMark}` : ''}`
        : `Runs it on our models straight away.${isDefault({ ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }) ? ` ${defaultMark}` : ''}`,
    },
    {
      value: 'skip',
      label: 'Skip this run',
      description: `Doesn’t wait and doesn’t run it.${isDefault({ ifUnavailable: 'skip', waitMinutes: null, waitThen: null }) ? ` ${defaultMark}` : ''}`,
    },
  ]
  // Only what really happens is offered (ruleKinds).
  const kinds = ruleKinds(job, rule)
  const kindOptions = allKinds.filter((k) => kinds.includes(k.value))
  const control = editable && kindOptions.length > 1
  // Nothing to change and nothing to clear: the info button says it all.
  if (!control && !(editable && canReset)) return null
  const waitOptions: SettingsSelectOption<string>[] = rule.waitChoices.map((m) => ({
    value: String(m),
    label: waitLabel(m),
    description: rule.default.waitMinutes === m ? defaultMark : undefined,
  }))
  const thenOptions: SettingsSelectOption<'fallback' | 'skip'>[] = [
    { value: 'fallback', label: `then ${ours}`, description: offer ? 'You can run it in the cloud instead, on your yes.' : 'Runs it on our models.' },
    { value: 'skip', label: 'then skip this run', description: 'Ends it, saying so in its chat.' },
  ]

  const resetButton = editable && canReset && !pending && (
    <button
      type="button"
      onClick={() => void save(rule.default)}
      disabled={saving}
      aria-label={besideRowReset ? undefined : `Reset ${job.label}’s rule to its default`}
      data-job-rule-reset=""
      className="text-foreground/80 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
    >
      {besideRowReset ? 'Use the job’s own rule' : 'Reset'}
    </button>
  )

  return (
    <div data-job-rule={job.key}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span>If that computer is off:</span>
        {control ? (
          <>
            <SettingsSelect
              ariaLabel={`${job.label}: if that computer isn’t available`}
              value={shown.ifUnavailable}
              options={kindOptions}
              onChange={(k) =>
                void save(
                  k === 'wait'
                    ? { ifUnavailable: 'wait', waitMinutes: firstWait, waitThen: rule.default.waitThen ?? 'skip' }
                    : { ifUnavailable: k, waitMinutes: null, waitThen: null },
                )
              }
              disabled={saving}
              width="w-auto"
              panelWidth="w-72"
            />
            {shown.ifUnavailable === 'wait' && (
              <>
                <SettingsSelect
                  ariaLabel={`${job.label}: how long to wait`}
                  value={String(shown.waitMinutes ?? firstWait)}
                  options={waitOptions}
                  onChange={(m) => void save({ ifUnavailable: 'wait', waitMinutes: Number(m), waitThen: shown.waitThen ?? 'skip' })}
                  disabled={saving}
                  width="w-auto"
                  panelWidth="w-48"
                />
                <SettingsSelect
                  ariaLabel={`${job.label}: after the wait`}
                  value={shown.waitThen ?? 'skip'}
                  options={thenOptions}
                  onChange={(t) => void save({ ifUnavailable: 'wait', waitMinutes: shown.waitMinutes ?? firstWait, waitThen: t })}
                  disabled={saving}
                  width="w-auto"
                  panelWidth="w-72"
                />
              </>
            )}
          </>
        ) : (
          <span data-job-rule-words="">{ruleSummary(shown, offer)}</span>
        )}
        {resetButton}
      </div>
      {status?.kind === 'error' && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {status.message}
        </p>
      )}
      {status?.kind === 'saved' && (
        <p role="status" className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <Check className="h-3.5 w-3.5 text-emerald-500" />
          Saved. Its next run follows it.
        </p>
      )}
    </div>
  )
}
