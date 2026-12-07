'use client'

/**
 * A settings page's dropdown: one trigger, a list of options with a line
 * each, a lock badge on the ones that can't be picked, a check on the chosen
 * one. The look of the model picker that Preferences had (a `w-48` trigger,
 * a `w-80 rounded-3xl` panel); first used by Settings › Models.
 *
 * Accessible as a listbox: the trigger is named by its label and its value
 * together (`aria-labelledby`: "Helpers model, Claude Haiku 5.5"), so the
 * chosen value is read with the name; the panel is
 * `role="listbox"` with `role="option"` rows, the chosen row takes focus when
 * it opens, the arrow keys (and Home and End) move between the rows that can
 * be picked, Enter or Space picks, Escape or a press outside closes.
 */
import { useCallback, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface SettingsSelectOption<T extends string> {
  value: T
  label: string
  /** A line under the label. */
  description?: string
  /** Shown, not pickable. */
  disabled?: boolean
  /** A small badge beside the label of a disabled option ("Paid plans"). */
  badge?: string
}

export function SettingsSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  triggerLabel,
  disabled = false,
  width = 'w-48',
  panelWidth = 'w-80',
}: {
  value: T
  options: ReadonlyArray<SettingsSelectOption<T>>
  onChange: (value: T) => void
  /** The control's name for assistive tech. */
  ariaLabel: string
  /** What the trigger shows; the chosen option's label when absent. */
  triggerLabel?: ReactNode
  disabled?: boolean
  /** The trigger's width class. */
  width?: string
  /** The panel's width class. */
  panelWidth?: string
}) {
  const [open, setOpen] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const labelId = `${listId}-label`
  const valueId = `${listId}-value`
  const chosen = options.find((o) => o.value === value)

  const enabledOptions = () =>
    [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not([disabled])') ?? [])]

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const items = enabledOptions()
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    let next: number | null = null
    if (e.key === 'ArrowDown') next = at < 0 ? 0 : Math.min(items.length - 1, at + 1)
    else if (e.key === 'ArrowUp') next = at < 0 ? items.length - 1 : Math.max(0, at - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    if (next === null) return
    e.preventDefault()
    items[next].focus()
  }, [])

  const pick = (option: SettingsSelectOption<T>) => {
    if (option.disabled) return
    setOpen(false)
    if (option.value !== value) onChange(option.value)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={`${labelId} ${valueId}`}
          disabled={disabled}
          className={cn(
            'flex shrink-0 items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60',
            width,
          )}
        >
          <span id={labelId} className="sr-only">
            {ariaLabel}
          </span>
          <span id={valueId} data-select-value="" className="min-w-0 truncate text-left">
            {triggerLabel ?? chosen?.label ?? ''}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={ariaLabel}
        align="end"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(e) => {
          // The chosen row takes focus (else the first that can be picked).
          e.preventDefault()
          const target =
            listRef.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:not([disabled])') ??
            enabledOptions()[0]
          target?.focus()
        }}
        className={cn('rounded-3xl border border-border bg-popover p-2 shadow-md', panelWidth)}
      >
        {options.map((option) => {
          const selected = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={selected}
              aria-disabled={option.disabled || undefined}
              disabled={option.disabled}
              data-value={option.value}
              onClick={() => pick(option)}
              className={cn(
                'flex w-full items-start gap-2 rounded-2xl px-2.5 py-2 text-left outline-none transition-colors focus-visible:bg-muted/70',
                selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
                option.disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <span data-option-label="">{option.label}</span>
                  {option.badge && (
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-border px-1.5 py-px text-[10px] font-normal text-muted-foreground">
                      {option.badge}
                    </span>
                  )}
                </span>
                {option.description && <span className="block text-xs text-muted-foreground">{option.description}</span>}
              </span>
              {/* Rendered only when picked: the global `.lucide` opacity beats an opacity utility. */}
              {selected ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <span className="h-3.5 w-3.5 shrink-0" />}
            </button>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}
