'use client'

/** Why a search can't run, in a sentence, with the one thing that helps. */
import { useState } from 'react'
import { CalendarClock, CircleAlert, ExternalLink, Plug, Lock } from 'lucide-react'
import type { ProspectingReady } from '@/lib/prospecting/ready'
import { resetDay, wholeDollars } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { useOptionalSettingsOverlay } from '../settings-overlay'
import { AMBER, AMBER_INK, SMALL_MAIN, SMALL_PAGE } from './look'

export type CantRunReason = 'no_credits' | 'key_refused' | 'no_ai' | 'needs_plan' | 'not_set_up' | 'month_limit'

export const EXA_CREDITS_URL = 'https://dashboard.exa.ai/billing'
export const EXA_KEYS_URL = 'https://dashboard.exa.ai/api-keys'

/** Before the press, the button is off for these; the others can be tried again. */
export const buttonIsOff = (reason: CantRunReason | null): boolean =>
  reason === 'needs_plan' || reason === 'not_set_up' || reason === 'month_limit'

function AskWhoRunsIt() {
  return <p className="mt-2.5 font-medium">Ask whoever runs this server.</p>
}

export function CantRun({
  reason,
  ready,
  onOpenLists,
  onMakeList,
  className,
}: {
  reason: CantRunReason
  ready: ProspectingReady | null
  /** Left out where the lists are already on the page. */
  onOpenLists?: () => void
  onMakeList?: () => void
  className?: string
}) {
  const settings = useOptionalSettingsOverlay()
  const [showSteps, setShowSteps] = useState(false)
  const mine = ready?.runs_server === true
  const Icon = reason === 'needs_plan' ? Lock : reason === 'month_limit' ? CalendarClock : reason === 'no_credits' || reason === 'no_ai' ? CircleAlert : Plug
  const outside = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={SMALL_PAGE}>
      <ExternalLink aria-hidden />
      {label}
    </a>
  )

  return (
    <div role="status" data-cant-run={reason} className={cn('flex items-start gap-3 rounded-2xl px-4 py-3.5 text-sm leading-[21px]', AMBER, className)}>
      <Icon aria-hidden className={cn('mt-0.5 size-[18px] shrink-0', AMBER_INK)} />
      <div className="min-w-0">
        {reason === 'no_credits' && (
          <>
            <p className="font-semibold">The search didn’t start, and it cost nothing</p>
            <p className="mt-0.5">
              Exa, the service that does the searching, is out of credits. {mine ? 'Add some there, then press Find clients again.' : 'Once there are more, press Find clients again.'} What you typed is still here.
            </p>
            {mine ? <div className="mt-2.5">{outside(EXA_CREDITS_URL, 'Add credits at Exa')}</div> : <AskWhoRunsIt />}
          </>
        )}
        {reason === 'no_ai' && (
          <>
            <p className="font-semibold">Your plan has no AI left for this</p>
            <p className="mt-0.5">The search didn’t start, and it cost nothing. What you typed is still here.</p>
            {settings && (
              <button type="button" onClick={() => settings.openSettings('billing')} className={cn(SMALL_PAGE, 'mt-2.5')}>
                See your plan
              </button>
            )}
          </>
        )}
        {reason === 'month_limit' && (
          <>
            <p className="font-semibold">You’ve used this month’s {wholeDollars(ready?.cap_dollars ?? 20)}</p>
            <p className="mt-0.5">You can search again on {resetDay(ready?.resets_at)}. Your lists still work, and you can add companies to them yourself.</p>
            {onOpenLists && (
              <button type="button" onClick={onOpenLists} className={cn(SMALL_PAGE, 'mt-2.5')}>
                Open your lists
              </button>
            )}
          </>
        )}
        {(reason === 'not_set_up' || reason === 'key_refused') && (
          <>
            <p className="font-semibold">Client search isn’t set up yet</p>
            <p className="mt-0.5">
              {reason === 'not_set_up'
                ? 'It needs a key from Exa, the service that does the searching. Whoever runs this server adds it once.'
                : 'Exa, the service that does the searching, turned down this server’s key. Nothing was charged, and what you typed is still here.'}
            </p>
            {!mine ? (
              <AskWhoRunsIt />
            ) : reason === 'key_refused' ? (
              <div className="mt-2.5">{outside(EXA_KEYS_URL, 'Check the key at Exa')}</div>
            ) : showSteps ? (
              <div className="mt-2.5 space-y-2.5">
                <p>
                  Make a key at Exa, put it in the server’s settings as <code className="rounded bg-foreground/[0.07] px-1 text-[13px]">EXA_API_KEY</code>, then restart the app.
                </p>
                {outside(EXA_KEYS_URL, 'Get a key at Exa')}
              </div>
            ) : (
              <button type="button" onClick={() => setShowSteps(true)} className={cn(SMALL_PAGE, 'mt-2.5')}>
                How to set it up
              </button>
            )}
          </>
        )}
        {reason === 'needs_plan' && (
          <>
            <p className="font-semibold">Finding clients needs a plan</p>
            <p className="mt-0.5">You can still make a list and add companies to it yourself.</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {settings && (
                <button type="button" onClick={() => settings.openSettings('billing')} className={SMALL_MAIN}>
                  See plans
                </button>
              )}
              {onMakeList && (
                <button type="button" onClick={onMakeList} className={SMALL_PAGE}>
                  Make a list without searching
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
