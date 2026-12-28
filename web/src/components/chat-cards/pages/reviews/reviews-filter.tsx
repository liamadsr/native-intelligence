'use client'

/**
 * The Reviews page's two choices, in its header (or, short of room, in a row
 * of their own): whose pull requests, a menu (a sheet from the bottom on a
 * phone), and which, All, Open or Closed, the header's own capsule.
 */
import * as React from 'react'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { REVIEW_SECTIONS, SECTION_LABEL, type ReviewSection, type ReviewStateFilter } from '@/lib/github/reviews'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { CARD_HEADER_CAPSULE, CARD_HEADER_CHOICE, CARD_HEADER_SEGMENT } from '../../card-header-button'

const TITLE = 'Whose pull requests'
const STATES: ReadonlyArray<readonly [ReviewStateFilter, string]> = [
  ['all', 'All'],
  ['open', 'Open'],
  ['closed', 'Closed'],
]

export function WhoseMenu({ value, onChange }: { value: ReviewSection; onChange: (section: ReviewSection) => void }) {
  const phone = useIsMobile()
  const [open, setOpen] = React.useState(false)
  const trigger = (
    <button type="button" data-reviews-whose={value} title={TITLE} className={cn(CARD_HEADER_CHOICE, 'min-w-0 shrink max-md:h-11 max-md:pl-3 max-md:text-sm')}>
      <span className="truncate">{SECTION_LABEL[value]}</span>
      <ChevronDown aria-hidden />
    </button>
  )
  if (phone) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" aria-describedby={undefined} className="rounded-t-3xl bg-popover px-3 pb-7 pt-5">
          <SheetTitle className="px-3 pb-2 text-lg font-semibold">{TITLE}</SheetTitle>
          <div role="radiogroup" aria-label={TITLE}>
            {REVIEW_SECTIONS.map((section) => (
              <button
                key={section}
                type="button"
                role="radio"
                aria-checked={section === value}
                data-reviews-section={section}
                onClick={() => {
                  onChange(section)
                  setOpen(false)
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left text-base active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <Check aria-hidden className={cn('size-5 shrink-0', section !== value && 'invisible')} />
                {SECTION_LABEL[section]}
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={TITLE} className="w-[300px]">
        {REVIEW_SECTIONS.map((section) => (
          <React.Fragment key={section}>
            {section === 'repositories' && <DropdownMenuSeparator className="mx-1" />}
            <DropdownMenuItem role="menuitemradio" aria-checked={section === value} data-reviews-section={section} onSelect={() => onChange(section)} className="min-h-8">
              <Check aria-hidden className={cn(section !== value && 'invisible')} />
              <span>
                {SECTION_LABEL[section]}
                {section === 'repositories' && <span className="block text-xs text-muted-foreground">Dependabot’s updates too</span>}
              </span>
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function StateFilter({ value, onChange }: { value: ReviewStateFilter; onChange: (state: ReviewStateFilter) => void }) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as ReviewStateFilter)
      }}
      aria-label="Which pull requests"
      className={cn(CARD_HEADER_CAPSULE, 'max-md:h-11')}
    >
      {STATES.map(([state, label]) => (
        <ToggleGroupPrimitive.Item key={state} value={state} data-reviews-state={state} className={cn(CARD_HEADER_SEGMENT, 'max-md:px-4 max-md:text-sm')}>
          {label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}
