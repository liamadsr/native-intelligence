'use client'

/**
 * The dismissed-reason picker (§8).
 *
 * Dismiss never touches the CRM: `stage='dismissed'` and the entry PERSISTS,
 * because the entry IS the suppression record. Two of the reasons —
 * `competitor` and `already_customer` — suppress WORKSPACE-WIDE rather than
 * just in this list (decision 3), which is a real, invisible consequence, so
 * those options say so on the option itself instead of in a footnote.
 *
 * The same picker serves three gestures, which is why it is a component rather
 * than inline markup: the row's hover ×, the selection bar's bulk Dismiss, and
 * (PR 7) the board's drag-to-Dismissed column, which must open this rather
 * than silently writing the stage.
 */

import { DISMISS_REASON_TEXT } from '@/lib/prospecting/words'
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  PROSPECT_DISMISSED_REASONS,
  PROSPECT_GLOBAL_DISMISS_REASONS,
  type ProspectDismissedReason,
} from '@/lib/prospecting/types'
import { SMALL_MAIN, SMALL_QUIET } from './look'

/** The reason, in words — shared with the entry panel, which says why a
 *  dismissed candidate was dismissed. */
export const DISMISS_REASON_LABELS = DISMISS_REASON_TEXT as Record<ProspectDismissedReason, string>

const GLOBAL: ReadonlySet<string> = new Set<string>(PROSPECT_GLOBAL_DISMISS_REASONS)

/** True when dismissing for this reason hides the candidate in EVERY list. */
export function suppressesWorkspaceWide(reason: ProspectDismissedReason): boolean {
  return GLOBAL.has(reason)
}

export function DismissReasonDialog({
  open,
  count,
  onCancel,
  onConfirm,
}: {
  open: boolean
  /** How many entries this dismissal covers — 1 for a row ×, N for the bar. */
  count: number
  onCancel: () => void
  onConfirm: (reason: ProspectDismissedReason) => Promise<void> | void
}) {
  const [reason, setReason] = useState<ProspectDismissedReason>('not_icp')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setReason('not_icp')
      setBusy(false)
    }
  }, [open])

  if (!open) return null

  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm(reason)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent className="w-[min(400px,calc(100vw-2rem))] max-w-none gap-0 p-6 sm:rounded-3xl">
        <DialogTitle className="pr-8 text-[17px] font-semibold leading-6">
          {count === 1 ? 'Why not this one?' : `Why not these ${count}?`}
        </DialogTitle>
        <DialogDescription className="mt-1 text-sm leading-[21px]">
          {count === 1 ? 'It stays under Dismissed, so I won’t find it again.' : 'They stay under Dismissed, so I won’t find them again.'}
        </DialogDescription>
        <div role="radiogroup" aria-label="Reason" className="mt-2">
          {PROSPECT_DISMISSED_REASONS.map((value) => (
            <label key={value} className="flex min-h-[38px] cursor-pointer items-center gap-2.5 text-[14.5px] leading-[21px]">
              <input
                type="radio"
                name="dismiss-reason"
                value={value}
                checked={reason === value}
                onChange={() => setReason(value)}
                className="size-4 shrink-0 accent-foreground"
              />
              <span>
                {DISMISS_REASON_LABELS[value]}
                {suppressesWorkspaceWide(value) && <span className="text-[13px] text-muted-foreground"> · skipped in every list</span>}
              </span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className={SMALL_QUIET}>
            Cancel
          </button>
          <button type="button" onClick={() => void confirm()} disabled={busy} className={SMALL_MAIN}>
            {busy && <Loader2 aria-hidden className="animate-spin" />}
            Dismiss
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
