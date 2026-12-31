'use client'

/** Every part of a new search, one press away from the box. Nothing is stored until it is pressed. */
import { useEffect, useRef, useState } from 'react'
import { Loader2, Telescope } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { formOf, nameOf, newDraft, pickSuggestion, provenanceOf, requestOf, withForm, type SearchDraft } from '@/lib/prospecting/draft'
import { pillsOf } from '@/lib/prospecting/kinds-view'
import type { ProspectingReady } from '@/lib/prospecting/ready'
import type { ProspectExcludeContacted, ProspectListPurpose, ProspectListRow } from '@/lib/prospecting/types'
import { dollars } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { createList, errorCode, errorMessage, type SourcePayload } from './api'
import { buttonIsOff, type CantRunReason } from './cant-run'
import { IcpEditor, IcpSection } from './icp-editor'
import { FIELD, LINE, MAIN_BUTTON, SEGMENT, SEGMENTS, SMALL_QUIET } from './look'
import { CHOICE_PURPOSES, ExperimentalTag } from './purposes'
import { pressCost, type ChoiceField } from './search-box'

const WRITTEN_TO: ReadonlyArray<{ value: ProspectExcludeContacted; label: string; hint: string }> = [
  { value: 'off', label: 'Keep', hint: 'People you’ve written to can turn up' },
  { value: 'active', label: 'Skip current', hint: 'Skips people in a sequence that is running' },
  { value: 'ever', label: 'Skip all', hint: 'Skips anyone you’ve ever had in a sequence' },
]

export function AllChoices({
  open,
  at,
  draft,
  onDraft,
  source,
  ready,
  reason,
  pressing,
  error,
  onPress,
  onSaved,
  onClose,
}: {
  open: boolean
  /** The part to open on. */
  at: ChoiceField
  draft: SearchDraft
  onDraft: (next: SearchDraft) => void
  source: SourcePayload | null
  ready: ProspectingReady | null
  reason: CantRunReason | null
  pressing: boolean
  /** Why the last press didn't start. */
  error: string | null
  onPress: () => void
  onSaved: (list: ProspectListRow) => void
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const skip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setNameError(null)
    setSaveError(null)
    if (at === 'skip') requestAnimationFrame(() => skip.current?.scrollIntoView({ block: 'start' }))
  }, [open, at])

  const seeded = source?.icp_draft_by_purpose?.[draft.purpose] ?? null
  const icp = formOf(draft, seeded)
  const name = nameOf(draft)
  const counts = source?.counts ?? { crm_companies: 0, other_lists: 0, contacted_people: 0 }
  const empty = icp.target.description.trim() === ''

  const choosePurpose = (purpose: ProspectListPurpose) => {
    if (purpose === draft.purpose) return
    const pill = pillsOf(source?.kinds ?? null).find((p) => p.purpose === purpose)
    onDraft(pill ? pickSuggestion(draft, pill) : { ...draft, purpose, text: draft.text === draft.from?.search ? '' : draft.text, from: null, icp: null, name: null })
  }

  const save = async () => {
    if (saving) return
    if (!name.trim()) {
      setNameError('Give the list a name')
      return
    }
    setSaving(true)
    setNameError(null)
    setSaveError(null)
    const request = requestOf(draft)
    try {
      onSaved(
        await createList({
          name: name.trim(),
          purpose: draft.purpose,
          icp,
          source_company_id: source?.source?.id ?? null,
          exclude_crm: request.exclude_crm,
          exclude_other_lists: request.exclude_other_lists,
          exclude_contacted: request.exclude_contacted,
        }),
      )
      onDraft(newDraft(null, draft.home))
    } catch (err) {
      if (errorCode(err) === 'LIST_NAME_TAKEN') setNameError('You already have a list with that name')
      else setSaveError(errorMessage(err, 'The list didn’t save. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" aria-describedby={undefined} data-all-choices="" className={cn('flex h-full w-full max-w-[520px] flex-col gap-0 p-0 sm:max-w-[520px]', LINE)}>
        <SheetHeader className="flex h-[52px] shrink-0 flex-row items-center space-y-0 px-5 text-left">
          <SheetTitle className="text-[15px] font-semibold">All choices</SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-1">
          <div role="group" aria-label="What the list is for" className={cn(SEGMENTS, 'mt-2')}>
            {CHOICE_PURPOSES.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={value === draft.purpose} onClick={() => choosePurpose(value)} className={SEGMENT}>
                {label}
                {value === 'investors' && <ExperimentalTag />}
              </button>
            ))}
          </div>

          <label className="block py-[9px]">
            <span className="block text-[13px] leading-[18px] text-muted-foreground">List name</span>
            <input
              value={name}
              placeholder="New list"
              aria-invalid={nameError !== null}
              onChange={(e) => {
                setNameError(null)
                onDraft({ ...draft, name: e.target.value })
              }}
              className={cn(FIELD, 'mt-1 h-[38px] w-full text-[14.5px]')}
            />
            {nameError && (
              <span role="alert" className="mt-1 block text-[13px] text-destructive">
                {nameError}
              </span>
            )}
          </label>

          <IcpEditor icp={icp} provenance={provenanceOf(icp, seeded)} heading="Who to look for" focus={at === 'where' || at === 'who' ? at : null} onChange={(next) => onDraft(withForm(draft, next))}>
            <div ref={skip}>
              <IcpSection title="Who to skip">
                <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[14.5px] leading-[21px]">
                  <Checkbox checked={draft.exclude_crm} onCheckedChange={(v) => onDraft({ ...draft, exclude_crm: v === true })} />
                  Businesses already in your Contacts{counts.crm_companies > 0 && ` (${counts.crm_companies})`}
                </label>
                {counts.other_lists > 0 && (
                  <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[14.5px] leading-[21px]">
                    <Checkbox checked={draft.exclude_other_lists} onCheckedChange={(v) => onDraft({ ...draft, exclude_other_lists: v === true })} />
                    Anything in your {counts.other_lists === 1 ? 'other list' : `${counts.other_lists} other lists`}
                  </label>
                )}
                <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-[14.5px] leading-[21px]">
                  <span>People you’ve written to{counts.contacted_people > 0 && ` (${counts.contacted_people})`}</span>
                  <div role="group" aria-label="People you’ve written to" className={SEGMENTS}>
                    {WRITTEN_TO.map((o) => (
                      <button key={o.value} type="button" title={o.hint} aria-pressed={draft.exclude_contacted === o.value} onClick={() => onDraft({ ...draft, exclude_contacted: o.value })} className={SEGMENT}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              </IcpSection>
            </div>
          </IcpEditor>

          <label className="mt-2 flex min-h-9 cursor-pointer items-center justify-between gap-2.5 text-[14.5px] leading-[21px]">
            Look up who to contact at the ten best
            <Switch checked={draft.find_people} onCheckedChange={(v) => onDraft({ ...draft, find_people: v })} />
          </label>
        </div>

        <footer className={cn('flex shrink-0 flex-wrap items-center gap-2.5 border-t px-5 py-3', LINE)}>
          <button type="button" data-find-clients="" disabled={!ready || buttonIsOff(reason) || empty || pressing || saving} aria-busy={pressing} onClick={onPress} className={cn(MAIN_BUTTON, 'h-10 text-sm')}>
            {pressing ? <Loader2 aria-hidden className="animate-spin" /> : <Telescope aria-hidden strokeWidth={1.75} />}
            Find clients
          </button>
          <p className="text-[13px] text-muted-foreground">
            {empty ? 'Say who you want first' : reason === 'needs_plan' ? 'Needs a paid plan' : reason === 'not_set_up' ? 'Not set up yet' : reason === 'month_limit' ? 'This month’s money is used' : ready?.own_plan ? 'No charge' : `About ${dollars(pressCost(draft.find_people))}`}
          </p>
          <button type="button" disabled={saving || pressing} onClick={() => void save()} className={cn(SMALL_QUIET, 'ml-auto')}>
            {saving && <Loader2 aria-hidden className="animate-spin" />}
            Save without searching
          </button>
          {(error || saveError) && (
            <p role="alert" className="w-full text-[13px] text-destructive">
              {saveError ?? error}
            </p>
          )}
        </footer>
      </SheetContent>
    </Sheet>
  )
}
