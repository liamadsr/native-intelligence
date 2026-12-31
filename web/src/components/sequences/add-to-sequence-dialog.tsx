'use client'

/**
 * "Add to sequence" picker — the shared dialog behind the contact bulk
 * action, the contact row's context-menu item, and the contact panel's
 * empty-state CTA. Lists the workspace's draft + active sequences, enrolls
 * the given contacts into the chosen one, and toasts the per-reason skip
 * summary from the enroll response ('14 enrolled, 2 skipped (already in a
 * sequence), …').
 *
 * Mirrors the MoveWorkspaceDialog pattern: the caller owns WHICH contacts
 * (ids snapshotted before opening) and this dialog owns the destination
 * picker + the request.
 */

import { useEffect, useRef, useState } from 'react'
import { ListOrdered, Plus } from 'lucide-react'
import { toast } from '@/lib/toast'
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  createSequence,
  enrollContacts,
  fetchSequences,
  type SequenceListItem,
} from '@/app/account/(dashboard)/sequences/api'
import {
  SEQUENCE_STATUS_META,
  defaultStepBody,
  summarizeEnrollResult,
} from '@/lib/sequences/ui-helpers'
import { DEFAULT_SEND_WINDOW } from '@/lib/sequences/schedule'
import { openTarget } from '@/lib/chat-cards/open-card'

/** Event name the contact row's context menu dispatches; a mounted contact
 *  list (unified-view-layout) listens and opens this dialog. */
export const ADD_TO_SEQUENCE_EVENT = 'ni:add-to-sequence'

export interface AddToSequenceEventDetail {
  contactIds: string[]
}

export function emitAddToSequence(contactIds: string[]) {
  window.dispatchEvent(
    new CustomEvent<AddToSequenceEventDetail>(ADD_TO_SEQUENCE_EVENT, {
      detail: { contactIds },
    }),
  )
}

/**
 * What one successful enroll did, handed to `onEnrolled`.
 *
 * ADDITIVE, and every field is one the dialog already had in hand — the chosen
 * sequence and the route's own result. It exists because the caller may need to
 * SAY what happened somewhere more durable than this dialog's toast (the
 * prospect list's save/sequence banner does exactly that), and re-deriving the
 * sequence's name from an id afterwards would mean a second fetch for a string
 * that was on screen when the user clicked it.
 */
export interface EnrolledInfo {
  sequenceId: string
  sequenceName: string
  /** Contacts the route accepted. */
  enrolledCount: number
  /** Contacts it refused — already enrolled, no email, suppressed. */
  skippedCount: number
}

export function AddToSequenceDialog({
  contactIds,
  open,
  onOpenChange,
  onEnrolled,
  leftOut,
}: {
  contactIds: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
  /** From a prospect list: they were put in Contacts on the way here, and these
   *  people have no email. */
  leftOut?: string[]
  /**
   * Called after a successful enroll (refresh whatever list is showing).
   *
   * The argument is OPTIONAL TO READ, not optional to pass: every existing
   * caller is a zero-arity closure and stays correct untouched, while a caller
   * that wants to report the outcome can name the parameter and get it.
   */
  onEnrolled?: (info: EnrolledInfo) => void
}) {
  const [sequences, setSequences] = useState<SequenceListItem[] | null>(null)
  const [enrolling, setEnrolling] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setSequences(null)
    fetchSequences()
      .then((rows) => {
        if (cancelled) return
        // Enrolling into an archived sequence is refused by the API; paused
        // ones are hidden too — staging into a paused run is a foot-gun.
        setSequences(rows.filter((s) => s.status === 'draft' || s.status === 'active'))
      })
      .catch(() => {
        if (!cancelled) setSequences([])
      })
    return () => {
      cancelled = true
    }
  }, [open])

  const handleSelect = async (sequence: SequenceListItem) => {
    if (enrolling || contactIds.length === 0) return
    setEnrolling(true)
    try {
      const result = await enrollContacts(sequence.id, contactIds)
      // Enrolling into an already-launched sequence only STAGES the contacts —
      // they stay inert until Review & launch runs again; say so instead of a
      // bare "N enrolled" that reads as "they're in the wave".
      toast.success(
        `${sequence.name}: ${summarizeEnrollResult(result, {
          requiresLaunch: sequence.status === 'active' || sequence.status === 'paused',
        })}`,
      )
      onEnrolled?.({
        sequenceId: sequence.id,
        sequenceName: sequence.name,
        enrolledCount: result.enrolled.length,
        skippedCount: result.skipped.length,
      })
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to enroll contacts')
    } finally {
      setEnrolling(false)
    }
  }

  /** Made, but nobody is in it yet: a second try uses it. */
  const made = useRef<Awaited<ReturnType<typeof createSequence>> | null>(null)
  const startNew = async () => {
    if (enrolling || contactIds.length === 0) return
    setEnrolling(true)
    try {
      const sequence = (made.current ??= await createSequence({
        name: 'New sequence',
        description: null,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        send_window: DEFAULT_SEND_WINDOW,
        delay_unit: 'business',
        steps: [{ subject: null, body: defaultStepBody(), delay_days: 0 }],
      }))
      const result = await enrollContacts(sequence.id, contactIds)
      made.current = null
      if (result.skipped.length > 0) toast.success(`${sequence.name}: ${summarizeEnrollResult(result)}`)
      onEnrolled?.({ sequenceId: sequence.id, sequenceName: sequence.name, enrolledCount: result.enrolled.length, skippedCount: result.skipped.length })
      onOpenChange(false)
      openTarget({ type: 'sequence', id: sequence.id, title: sequence.name }, { from: 'prospecting' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'I couldn’t make a new sequence')
    } finally {
      setEnrolling(false)
    }
  }

  const n = contactIds.length
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[460px] sm:rounded-3xl">
        <DialogHeader className="space-y-1 px-[22px] pb-3 pt-6 text-left">
          <DialogTitle className="text-[17px] font-semibold leading-6">
            Add {n} {n === 1 ? 'person' : 'people'} to a sequence
          </DialogTitle>
          <DialogDescription className="text-sm leading-[21px]">
            {leftOut && `${n === 1 ? 'They’re' : 'They’re all'} saved to your Contacts. `}
            {leftOut && leftOut.length > 0 && `${leftOut.length === 1 ? `${leftOut[0]} has` : `${leftOut.length} people have`} no email, so I left them out. `}
            Nothing is sent until you start the sequence.
          </DialogDescription>
        </DialogHeader>
        <Command className="border-0 bg-transparent px-[22px] pb-[22px]">
          {(sequences?.length ?? 0) > 6 && <CommandInput placeholder="Search sequences" className="h-9" />}
          <CommandList className="max-h-80 [&_[cmdk-list-sizer]]:space-y-2">
            {sequences === null && <p className="py-4 text-sm text-muted-foreground">Loading</p>}
            {(sequences ?? []).map((sequence) => (
              <CommandItem key={sequence.id} value={`${sequence.name} ${sequence.id}`} disabled={enrolling} onSelect={() => handleSelect(sequence)} className={ROW}>
                <ListOrdered aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{sequence.name}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {[
                    SEQUENCE_STATUS_META[sequence.status]?.label,
                    sequence.enrollment_counts.total > 0 &&
                      `${sequence.enrollment_counts.total} ${sequence.enrollment_counts.total === 1 ? 'person' : 'people'}`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </CommandItem>
            ))}
            {sequences !== null && (
              <CommandItem value="New sequence" disabled={enrolling} onSelect={() => void startNew()} className={ROW}>
                <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                New sequence
              </CommandItem>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

const ROW = 'h-12 gap-3 rounded-2xl border border-border px-4 text-[15px]'
