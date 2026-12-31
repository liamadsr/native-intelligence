/** What a list is for, in the page's words. */
import type { ProspectListPurpose } from '@/lib/prospecting/types'
import { cn } from '@/lib/utils'
import { FILL_STRONG } from './look'

export const EXPERIMENTAL_TOOLTIP = 'Finding funds is new and less sure. It leans on the businesses like yours that you name.'

export function ExperimentalTag({ className }: { className?: string }) {
  return (
    <span title={EXPERIMENTAL_TOOLTIP} className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-medium leading-4 text-muted-foreground', FILL_STRONG, className)}>
      Experimental
    </span>
  )
}

/** The three a new list can be for. Older lists can also be `talent` or `custom`. */
export const CHOICE_PURPOSES: ReadonlyArray<{ value: ProspectListPurpose; label: string }> = [
  { value: 'buyers', label: 'Customers' },
  { value: 'partners', label: 'Partners' },
  { value: 'investors', label: 'Investors' },
]
