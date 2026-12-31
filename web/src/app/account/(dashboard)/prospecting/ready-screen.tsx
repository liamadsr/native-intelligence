'use client'

/**
 * "Who should I look for?": the search already filled in, from what the
 * company does. What it says about the company is on the line under the
 * heading; where that isn't known yet, the heading asks for it, and a search
 * can be typed all the same.
 */
import { useState, type ReactNode } from 'react'
import { Loader2, Pencil } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import type { SearchDraft } from '@/lib/prospecting/draft'
import { pillsOf, type PickableSuggestion } from '@/lib/prospecting/kinds-view'
import type { ProspectingReady } from '@/lib/prospecting/ready'
import { capital, nounOf } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import type { SourcePayload } from './api'
import { CantRun, type CantRunReason } from './cant-run'
import { FIELD, FILL, FILL_STRONG, LINE, MAIN_BUTTON, SMALL_PAGE, SMALL_QUIET } from './look'
import { ExperimentalTag } from './purposes'
import { SearchBox, type ChoiceField } from './search-box'

/** What we know about the company that is looking. */
export type CompanyStage = 'ready' | 'reading' | 'no_company' | 'unknown'

function Heading({ title, children, thinking }: { title: string; children: ReactNode; thinking?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <AgentOrb state={thinking ? 'working' : 'resting'} size={40} />
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-[30px] tracking-[-0.012em]">{title}</h1>
        <p className="text-sm leading-[21px] text-muted-foreground">{children}</p>
      </div>
    </div>
  )
}

/** One line to answer, with its button. */
function OneLine({
  label,
  start = '',
  placeholder,
  action,
  busy,
  error,
  autoFocus,
  onSubmit,
}: {
  label: string
  start?: string
  placeholder: string
  action: string
  busy: boolean
  error: string | null
  autoFocus?: boolean
  onSubmit: (value: string) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const value = typed ?? start
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim() && !busy) onSubmit(value.trim())
      }}
    >
      <div className="mt-2.5 flex gap-2">
        <input value={value} autoFocus={autoFocus} autoComplete="off" aria-label={label} placeholder={placeholder} onChange={(e) => setTyped(e.target.value)} className={cn(FIELD, LINE)} />
        <button type="submit" disabled={busy || !value.trim()} className={cn(MAIN_BUTTON, 'px-[18px] text-sm font-medium')}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}
          {action}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 px-1 text-[13px] text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

/** "Northwind Rug Care cleans and repairs rugs in New York City." */
export function companyLine(source: SourcePayload | null): string {
  const company = source?.source
  if (!company) return ''
  const name = company.name?.trim() || company.domain || 'Your company'
  const does = source?.kinds?.does
  if (!does) return `${name}.`
  const place = source?.kinds?.place
  // The person's own sentence, "We clean and repair rugs", stands alone.
  if (/^(?:we|i)\b/i.test(does)) return `${capital(does)}.`
  return `${name} ${does}${place && !does.toLowerCase().includes(place.toLowerCase()) ? ` in ${place}` : ''}.`
}

export function ReadyScreen({
  stage,
  source,
  draft,
  ready,
  reason,
  pressing,
  error,
  slow = false,
  reading,
  companyError,
  suggesting,
  onText,
  onPick,
  onPress,
  onChoices,
  onReadWebsite,
  onSaveWhatWeDo,
  onOpenLists,
  onMakeList,
}: {
  stage: CompanyStage
  source: SourcePayload | null
  draft: SearchDraft
  ready: ProspectingReady | null
  reason: CantRunReason | null
  pressing: boolean
  error: string | null
  /** Reading the website takes longer than it should. */
  slow?: boolean
  /** A website or a sentence is on its way. */
  reading: boolean
  companyError: string | null
  /** The searches for this company are being written. */
  suggesting: boolean
  onText: (text: string) => void
  onPick: (suggestion: PickableSuggestion) => void
  onPress: () => void
  onChoices: (at: ChoiceField) => void
  /** Resolves true when the website was taken. */
  onReadWebsite: (domain: string) => Promise<boolean>
  onSaveWhatWeDo: (does: string) => Promise<boolean>
  onOpenLists?: () => void
  onMakeList: () => void
}) {
  const [changing, setChanging] = useState<'website' | 'words' | null>(null)
  const site = source?.source?.domain || source?.suggested_domain || ''
  const pills = pillsOf(source?.kinds ?? null)
  const noun = nounOf(draft.text)
  const example = source?.kinds?.kinds[0]?.search ?? 'Hotels in New York City with rugs in their rooms'
  const close = (done: boolean) => {
    if (done) setChanging(null)
  }

  return (
    <div data-prospect-ready={stage} className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-11 sm:px-6">
      <div className="mx-auto flex max-w-[748px] flex-col">
        {stage === 'no_company' ? (
          <>
            <Heading title="What’s your website?">I’ll read it and suggest who might buy from you.</Heading>
            <OneLine label="Your website" start={site} placeholder="yourcompany.com" action="Read my website" busy={reading} error={companyError} onSubmit={(v) => void onReadWebsite(v)} />
          </>
        ) : stage === 'reading' ? (
          <Heading thinking title={`Reading ${site || 'your website'}`}>
            I’m looking for what you do and who buys it. It takes about a minute, and I’ll fill this in.
          </Heading>
        ) : stage === 'unknown' ? (
          <>
            <Heading title="What do you do?">
              {slow ? `Reading ${site || 'your website'} takes longer than usual.` : `I read ${site || 'your website'} and couldn’t tell.`} One sentence is enough.
            </Heading>
            <OneLine label="What you do" placeholder="We clean and repair rugs" action="Save" busy={reading} error={companyError} onSubmit={(v) => void onSaveWhatWeDo(v)} />
          </>
        ) : (
          <Heading title="Who should I look for?">
            {companyLine(source)}{' '}
            <button
              type="button"
              aria-expanded={changing !== null}
              onClick={() => setChanging((c) => (c ? null : 'website'))}
              className="rounded-sm py-0.5 font-medium text-foreground underline decoration-foreground/[0.12] underline-offset-[3px] outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring dark:decoration-foreground/[0.16]"
            >
              Change
            </button>
          </Heading>
        )}

        {stage === 'no_company' && <p className="mt-[34px] px-1 text-[13px] font-medium leading-[18px] text-muted-foreground">Or say who you want</p>}
        <div className={stage === 'no_company' ? 'mt-2' : 'mt-[18px]'}>
          <SearchBox
            draft={draft}
            onText={onText}
            ready={ready}
            reason={reason}
            contacts={source?.counts.crm_companies ?? 0}
            pressing={pressing}
            onPress={onPress}
            onChoices={onChoices}
            placeholder={stage === 'reading' || stage === 'unknown' ? 'Or type who you want now' : example}
          />
        </div>

        {error && (
          <p role="alert" className="mt-4 px-1 text-sm text-destructive">
            {error}
          </p>
        )}

        {stage === 'ready' && changing ? (
          <div
            className={cn('mt-4 rounded-2xl px-4 py-3.5 text-sm leading-[21px]', FILL)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setChanging(null)
            }}
          >
            {changing === 'website' ? (
              <>
                <p className="font-semibold">Which company are you?</p>
                <p className="mt-0.5 text-muted-foreground">I’ll read this site and suggest new places to look.</p>
                <OneLine key="website" autoFocus label="Your website" start={site} placeholder="yourcompany.com" action="Use this website" busy={reading} error={companyError} onSubmit={(v) => void onReadWebsite(v).then(close)} />
              </>
            ) : (
              <>
                <p className="font-semibold">What do you do?</p>
                <p className="mt-0.5 text-muted-foreground">Say it in a sentence, and I’ll suggest new places to look.</p>
                <OneLine key="words" autoFocus label="What you do" start={source?.kinds?.does ?? ''} placeholder="We clean and repair rugs" action="Save" busy={reading} error={companyError} onSubmit={(v) => void onSaveWhatWeDo(v).then(close)} />
              </>
            )}
            <div className="mt-2.5 flex flex-wrap gap-2">
              {changing === 'website' && (
                <button type="button" onClick={() => setChanging('words')} className={cn(SMALL_PAGE, 'min-w-0 max-w-full shrink')}>
                  <Pencil aria-hidden />
                  <span className="truncate">What you do{source?.kinds?.does ? `: ${source.kinds.does}` : ''}</span>
                </button>
              )}
              <button type="button" onClick={() => setChanging(null)} className={SMALL_QUIET}>
                Cancel
              </button>
            </div>
          </div>
        ) : reason ? (
          <CantRun className="mt-4" reason={reason} ready={ready} onOpenLists={onOpenLists} onMakeList={onMakeList} />
        ) : stage === 'ready' ? (
          <>
            {draft.text.trim() !== '' && (
              <p className="mt-4 px-1 text-sm leading-[22px] text-muted-foreground">
                I’ll find {noun.many}, score how well each one fits{draft.find_people ? ', then look up who to contact at the ten best' : ''}. Nobody hears from you until you write to them.
              </p>
            )}
            {pills.length > 0 ? (
              <>
                <h2 id="prospect-matches" className="mb-2 mt-[26px] px-1 text-[13px] font-medium leading-[18px] text-muted-foreground">
                  Good matches for what you do
                </h2>
                <div role="group" aria-labelledby="prospect-matches" className="flex flex-wrap gap-2">
                  {pills.map((pill) => (
                    <button
                      key={`${pill.purpose}-${pill.label}`}
                      type="button"
                      aria-pressed={draft.from?.label === pill.label && draft.from.purpose === pill.purpose}
                      onClick={() => onPick(pill)}
                      className={cn(
                        'inline-flex h-9 items-center gap-[7px] whitespace-nowrap rounded-full border bg-background px-[15px] text-sm text-foreground outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:hover:bg-foreground/[0.07]',
                        'aria-pressed:border-transparent aria-pressed:bg-foreground/[0.09] aria-pressed:font-medium dark:aria-pressed:bg-foreground/[0.13]',
                        LINE,
                      )}
                    >
                      {pill.label}
                      {pill.purpose === 'investors' && <ExperimentalTag />}
                    </button>
                  ))}
                </div>
              </>
            ) : suggesting ? (
              <div role="status" className="mt-[26px]">
                <p className="mb-2 px-1 text-[13px] font-medium leading-[18px] text-muted-foreground">Working out who might buy from you</p>
                <div aria-hidden className="flex flex-wrap gap-2">
                  {[78, 168, 142, 152].map((width) => (
                    <span key={width} style={{ width }} className={cn('h-9 animate-pulse rounded-full motion-reduce:animate-none', FILL_STRONG)} />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}
