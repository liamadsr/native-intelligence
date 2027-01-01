'use client'

/**
 * A For you item as a row (the wide layout's group on top of Incoming,
 * for-you-group.tsx): its icon in its section's colour, its title, one line
 * saying what it is, and its verb as the one button. Filled when the verb
 * makes something happen, soft grey when it only shows it. A press on the
 * row, or Enter on it, opens the focus view; the other verbs are behind the
 * dots (there on hover, and with the keyboard) and on a right-click.
 *
 * Drawing only: what everything does comes from column-compact-card.tsx,
 * which draws the same item as the floating layout's card.
 */
import type { RefObject } from 'react'
import { Loader2, MoreHorizontal, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CardReplyIcon } from '@/lib/chat/card-reply'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { SENTENCE_ICON_GLYPHS } from './sentence-icon'
import { verbActs } from './column-card-copy'

/** The section whose colour an icon wears (styles/app-layout-wide.css `[data-section]`). */
const SECTION: Record<CardReplyIcon, string> = {
  mail: 'mail',
  document: 'drive',
  link: 'drive',
  pr: 'reviews',
  action: 'actions',
  capture: 'calendar',
  contact: 'contacts',
  company: 'contacts',
  list: 'outreach',
  cards: 'agents',
  run: 'agents',
  bot: 'agents',
}

export interface ForYouRowVerb {
  key: string
  label: string
  icon: LucideIcon
  disabled: boolean
  onSelect: () => void
}

/** A row's height, px: also a place held for one still being read. */
export const FOR_YOU_ROW_PX = 52

export function RowIcon({ icon }: { icon: CardReplyIcon | null }) {
  const Icon = SENTENCE_ICON_GLYPHS[icon ?? 'bot']
  return <Icon aria-hidden data-for-you-icon={icon ?? 'bot'} data-section={SECTION[icon ?? 'bot']} className="size-[17px] shrink-0" strokeWidth={1.75} />
}

export function RowText({ title, line }: { title: string; line: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span data-for-you-title="" title={title} className="block truncate text-[13.5px] font-semibold leading-[18px] text-foreground">
        {title}
      </span>
      <span data-for-you-line="" className="block truncate text-xs leading-4 text-muted-foreground">
        {line}
      </span>
    </span>
  )
}

export function ForYouRow({
  rowRef,
  id,
  label,
  icon,
  title,
  line,
  verb,
  busy,
  faded,
  rows,
  onVerb,
  onOpen,
}: {
  rowRef: RefObject<HTMLDivElement | null>
  id: string
  label: string
  icon: CardReplyIcon | null
  title: string
  line: string
  verb: string
  busy: boolean
  /** Waiting as the chat's Reply chip. */
  faded: boolean
  rows: readonly ForYouRowVerb[]
  onVerb: () => void
  onOpen: () => void
}) {
  const acts = verbActs(verb)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={rowRef}
          role="group"
          tabIndex={0}
          aria-label={label}
          data-for-you-row={id}
          onClick={(e) => {
            // A press in one of its menus reaches here too (they are drawn elsewhere on the page).
            if (e.currentTarget.contains(e.target as Node)) onOpen()
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
            e.preventDefault()
            onOpen()
          }}
          style={{ height: FOR_YOU_ROW_PX }}
          className={cn(
            'group/row flex cursor-pointer items-center gap-2.5 px-2.5 transition-[background-color,opacity] hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
            faded && 'opacity-55',
          )}
        >
          <RowIcon icon={icon} />
          <RowText title={title} line={line} />
          <span className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-for-you-others=""
                  aria-label={`More for ${title}`}
                  title="More"
                  className="grid h-7 w-0 place-items-center overflow-hidden rounded-full text-muted-foreground opacity-0 hover:bg-foreground/[0.06] hover:text-foreground focus-visible:w-7 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/row:w-7 group-hover/row:opacity-100 group-focus-visible/row:w-7 group-focus-visible/row:opacity-100 data-[state=open]:w-7 data-[state=open]:opacity-100"
                >
                  <MoreHorizontal aria-hidden className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {rows.map((row) => (
                  <DropdownMenuItem key={row.key} data-for-you-verb={row.key} disabled={row.disabled} onSelect={row.onSelect}>
                    <row.icon aria-hidden className="mr-2 size-4 opacity-80" />
                    {row.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              data-compact-verb={acts ? 'acts' : 'reads'}
              disabled={busy}
              onClick={onVerb}
              className={cn(
                'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-3 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:opacity-60 motion-reduce:transition-none',
                acts ? 'bg-foreground text-background hover:bg-foreground/85' : 'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.12]',
              )}
            >
              {busy && <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />}
              {verb}
            </button>
          </span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {rows.map((row) => (
          <ContextMenuItem key={row.key} data-for-you-verb={row.key} disabled={row.disabled} onSelect={row.onSelect}>
            <row.icon aria-hidden className="mr-2 size-4 opacity-80" />
            {row.label}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
