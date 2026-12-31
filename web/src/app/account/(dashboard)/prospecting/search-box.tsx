'use client'

/** The search, its parts and the button: large on its own page, one line over the lists. */
import { useEffect, useRef } from 'react'
import { ListX, Loader2, MapPin, SlidersHorizontal, Telescope, Users } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { placeOf, whoOf, type SearchDraft } from '@/lib/prospecting/draft'
import type { ProspectingReady } from '@/lib/prospecting/ready'
import { estimatePress, newPressWork } from '@/lib/prospecting/spend'
import { dollars, resetDay, wholeDollars, whoPhrase } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { buttonIsOff, type CantRunReason } from './cant-run'
import { BOX, FACT, LINE, MAIN_BUTTON } from './look'

/** Which part of All choices a chip opens on. */
export type ChoiceField = 'where' | 'who' | 'skip' | null

export function skipPhrase(draft: SearchDraft, contacts: number): string {
  if (!draft.exclude_crm) return draft.exclude_other_lists ? 'Skips your other lists' : draft.exclude_contacted === 'off' ? 'Skips nobody' : 'Skips people you’ve written to'
  return contacts > 0 ? `Skips your ${contacts} ${contacts === 1 ? 'contact' : 'contacts'}` : 'Skips your contacts'
}

export const pressCost = (findPeople: boolean): number => estimatePress(newPressWork(findPeople))

function Facts({ draft, contacts, withPlace, onChoices }: { draft: SearchDraft; contacts: number; withPlace: boolean; onChoices: (at: ChoiceField) => void }) {
  const place = placeOf(draft)
  const chip = (at: ChoiceField, name: string, text: string, Icon: typeof MapPin) => (
    <button type="button" aria-label={`${name}: ${text}`} title={text} onClick={() => onChoices(at)} className={FACT}>
      <Icon aria-hidden strokeWidth={1.75} />
      <span className="truncate">{text}</span>
    </button>
  )
  return (
    <>
      {withPlace && place && chip('where', 'Where', place, MapPin)}
      {chip('who', 'Who to reach', whoPhrase(whoOf(draft)), Users)}
      {chip('skip', 'Who to skip', skipPhrase(draft, contacts), ListX)}
      {chip(null, 'More', 'All choices', SlidersHorizontal)}
    </>
  )
}

function FindButton({ off, pressing, onPress, className }: { off: boolean; pressing: boolean; onPress: () => void; className?: string }) {
  return (
    <button type="button" data-find-clients="" disabled={off || pressing} aria-busy={pressing} onClick={onPress} className={cn(MAIN_BUTTON, className)}>
      {pressing ? <Loader2 aria-hidden className="animate-spin" /> : <Telescope aria-hidden strokeWidth={1.75} />}
      Find clients
    </button>
  )
}

interface SearchBoxProps {
  draft: SearchDraft
  onText: (text: string) => void
  ready: ProspectingReady | null
  reason: CantRunReason | null
  /** How many businesses are in Contacts. */
  contacts: number
  pressing: boolean
  onPress: () => void
  onChoices: (at: ChoiceField) => void
}

export function SearchBox({ draft, onText, ready, reason, contacts, pressing, onPress, onChoices, placeholder }: SearchBoxProps & { placeholder: string }) {
  const area = useRef<HTMLTextAreaElement>(null)
  // As tall as its text, from two lines.
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 76)}px`
  }, [draft.text])

  const empty = draft.text.trim() === ''
  const off = !ready || buttonIsOff(reason) || empty
  return (
    <div className={BOX}>
      <textarea
        ref={area}
        rows={2}
        value={draft.text}
        aria-label="Who to look for"
        placeholder={placeholder}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (!off && !pressing) onPress()
        }}
        className="block max-h-60 w-full resize-none bg-transparent px-5 pb-1.5 pt-[18px] text-[17px] leading-[26px] text-foreground outline-none placeholder:text-muted-foreground"
      />
      <div className="flex flex-wrap gap-1.5 px-3.5 pb-3.5 pt-1.5">
        <Facts draft={draft} contacts={contacts} withPlace onChoices={onChoices} />
      </div>
      <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t bg-foreground/[0.018] p-3.5', LINE)}>
        <FindButton off={off} pressing={pressing} onPress={onPress} />
        <p className="min-w-0 text-[13px] leading-[19px] text-muted-foreground">
          <CostLines draft={draft} ready={ready} reason={reason} empty={empty} />
        </p>
      </div>
    </div>
  )
}

function CostLines({ draft, ready, reason, empty }: { draft: SearchDraft; ready: ProspectingReady | null; reason: CantRunReason | null; empty: boolean }) {
  if (reason === 'needs_plan') return <>Comes with every paid plan.</>
  if (reason === 'not_set_up') return <>Nothing runs until it’s set up.</>
  if (!ready) return <span aria-hidden>&nbsp;</span>
  const cap = wholeDollars(ready.cap_dollars)
  if (reason === 'month_limit') {
    return (
      <>
        <b className="font-medium text-foreground">$0 left</b> of this month’s {cap}.
        <br />
        Starts again on {resetDay(ready.resets_at)}.
      </>
    )
  }
  const time = empty ? 'Type who you want first.' : reason ? 'Takes 4 to 8 minutes.' : 'Takes 4 to 8 minutes. You can leave the page.'
  if (ready.own_plan) {
    return (
      <>
        <b className="font-medium text-foreground">No charge.</b> It runs on your ChatGPT plan.
        <br />
        {time}
      </>
    )
  }
  return (
    <>
      <b className="font-medium text-foreground">About {dollars(pressCost(draft.find_people))}</b> of this month’s {cap}.
      {ready.month_spent_dollars >= 0.005 && <> You’ve used {dollars(ready.month_spent_dollars)}.</>}
      <br />
      {time}
    </>
  )
}

/** The next search, over the lists. */
export function NextSearch({ draft, onText, ready, reason, contacts, pressing, onPress, onChoices, still }: SearchBoxProps & { /** Another orb on the page is the one that moves. */ still: boolean }) {
  const empty = draft.text.trim() === ''
  const off = !ready || buttonIsOff(reason) || empty
  const left = ready ? Math.max(0, ready.cap_dollars - ready.month_spent_dollars) : 0
  return (
    <div data-next-search="" className={cn(BOX, 'px-3 py-2.5')}>
      <div className="flex items-center gap-3">
        <span className="ml-1.5 grid size-7 shrink-0 place-items-center">
          <AgentOrb state="resting" size={28} watched={!still} />
        </span>
        <input
          value={draft.text}
          aria-label="Who to look for next"
          placeholder="Who should I look for next?"
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !off && !pressing) onPress()
          }}
          className="h-10 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
        />
        <FindButton off={off} pressing={pressing} onPress={onPress} className="h-10 text-sm" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Facts draft={draft} contacts={contacts} withPlace={false} onChoices={onChoices} />
        <p className="ml-auto px-2 text-[13px] leading-[19px] text-muted-foreground">
          {!ready ? null : reason === 'month_limit' ? (
            <>Starts again on {resetDay(ready.resets_at)}</>
          ) : buttonIsOff(reason) ? null : ready.own_plan ? (
            <>No charge, on your ChatGPT plan</>
          ) : (
            <>
              <b className="font-medium text-foreground">About {dollars(pressCost(draft.find_people))}</b> of the {dollars(left)} left
            </>
          )}
        </p>
      </div>
    </div>
  )
}
