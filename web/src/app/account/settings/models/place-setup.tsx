'use client'

/**
 * Setting up a place from a job's "Runs on" picker (./job-row.tsx): the
 * models found on a computer to choose from, and one line that follows the
 * computer's confirm and the save after it. The same look as the providers'
 * ask lines (./provider-details.tsx); nothing shows when there is nothing to say.
 */
import { Check, Loader2 } from 'lucide-react'
import type { LocalModelFound } from '@/lib/ai/jobs/api-types'

/** Where a setup started from the picker is. */
export type SetupState =
  | { kind: 'choose_model'; deviceId: string; name: string; found: LocalModelFound[] }
  | { kind: 'confirm'; name: string }
  | { kind: 'saving'; name: string }
  | { kind: 'saved'; label: string }
  | { kind: 'ended'; message: string }

/** A setup the computer didn't confirm, in words: the job stays where it was. */
export function setupEndedWords(status: string, name: string, message: string | null): string {
  if (status === 'declined') return `${name} said no, so this job stays where it was.`
  if (status === 'expired') return `${name} didn’t answer in time, so this job stays where it was. Is the Native Intelligence app open on it?`
  return `${name} couldn’t make that change, so this job stays where it was.${message ? ` ${message}` : ''}`
}

export function PlaceSetupLine({
  setup,
  onChooseModel,
  onCancel,
}: {
  setup: SetupState | null
  onChooseModel: (server: string, model: string) => void
  onCancel: () => void
}) {
  if (!setup) return null
  if (setup.kind === 'choose_model') {
    return (
      <div data-job-setup="choose" className="-mt-1 space-y-1.5 pb-3.5">
        <p className="text-[13px] text-muted-foreground">Choose a model on {setup.name}. {setup.name} asks you to confirm.</p>
        <ul className="flex flex-wrap items-center gap-1.5">
          {setup.found.flatMap((s) =>
            s.models.map((m) => (
              <li key={`${s.server}/${m}`}>
                <button
                  type="button"
                  data-job-setup-model={m}
                  onClick={() => onChooseModel(s.server, m)}
                  className="rounded-md border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                  title={s.serverName}
                >
                  {m}
                </button>
              </li>
            )),
          )}
          <li>
            <button type="button" data-job-setup-cancel="" onClick={onCancel} className="px-1 text-xs text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          </li>
        </ul>
      </div>
    )
  }
  if (setup.kind === 'confirm' || setup.kind === 'saving') {
    return (
      <p role="status" data-job-setup={setup.kind} className="-mt-1 flex items-center gap-1.5 pb-3.5 text-[13px] text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        {setup.kind === 'confirm' ? `Confirm on ${setup.name}…` : `${setup.name} said yes. Saving…`}
      </p>
    )
  }
  if (setup.kind === 'saved') {
    return (
      <p role="status" data-job-setup="saved" className="-mt-1 flex items-center gap-1 pb-3.5 text-[13px] text-muted-foreground">
        <Check className="h-3.5 w-3.5 text-emerald-500" />
        Saved. Its next run uses {setup.label}.
      </p>
    )
  }
  return (
    <p role="alert" data-job-setup="ended" className="-mt-1 pb-3.5 text-[13px] text-muted-foreground">
      {setup.message}
    </p>
  )
}
