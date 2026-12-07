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
 *
 * Options may carry a `group`: a small heading starts each run of one group.
 * A long list (`searchAfter`: more options than that) shows its first
 * `searchAfter`, the chosen one, a search box and "Show all"; a search shows
 * every option whose label, line or group holds the words.
 */
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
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
  /** A heading the option is listed under; consecutive options of one group share it. */
  group?: string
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
  searchAfter,
  searchLabel = 'Search',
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
  /** More options than this: the list is cut there, with a search box and "Show all". */
  searchAfter?: number
  /** The search box's placeholder and name. */
  searchLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const long = searchAfter !== undefined && options.length > searchAfter
  const shown = useMemo(() => {
    if (!long) return options
    const q = query.trim().toLowerCase()
    if (q) return options.filter((o) => `${o.label} ${o.description ?? ''} ${o.group ?? ''}`.toLowerCase().includes(q))
    if (all) return options
    return options.filter((o, i) => i < searchAfter! || o.value === value)
  }, [long, options, query, all, searchAfter, value])
  const hidden = long && !all && !query.trim() ? options.length - shown.length : 0
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const labelId = `${listId}-label`
  const valueId = `${listId}-value`
  const chosen = options.find((o) => o.value === value)

  const enabledOptions = () =>
    [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not([disabled])') ?? [])]

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    // In the search box, Home and End move its caret.
    if ((e.key === 'Home' || e.key === 'End') && e.target instanceof HTMLInputElement) return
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
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setAll(false)
        }
      }}
    >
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
        className={cn('rounded-3xl border border-border bg-popover p-2 shadow-md', panelWidth, long && 'max-h-[min(32rem,var(--radix-popover-content-available-height))] overflow-y-auto')}
      >
        {long && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
            data-select-search=""
            className="mb-1 w-full rounded-2xl border border-border bg-background px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
          />
        )}
        {shown.map((option, i) => {
          const selected = option.value === value
          const heading = option.group && option.group !== shown[i - 1]?.group ? option.group : null
          return (
            <div key={option.value} role="presentation">
            {heading && (
              <div role="presentation" data-select-group="" className="truncate px-2.5 pb-0.5 pt-2 text-[11px] font-medium text-muted-foreground">
                {heading}
              </div>
            )}
            <button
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
            </div>
          )
        })}
        {long && query.trim() && shown.length === 0 && (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">Nothing matches “{query.trim()}”.</p>
        )}
        {hidden > 0 && (
          <button
            type="button"
            data-select-show-all=""
            onClick={() => setAll(true)}
            className="w-full rounded-2xl px-2.5 py-1.5 text-left text-xs text-muted-foreground outline-none hover:bg-muted/50 hover:text-foreground focus-visible:bg-muted/70"
          >
            Show all ({options.length})
          </button>
        )}
      </PopoverContent>
    </Popover>
  )
}
