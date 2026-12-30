'use client'

/**
 * The open email's label as a button: why it is in Incoming, or only in Mail,
 * and the way to correct it (the page "Important mail" in the master design
 * file). On a phone the label and each line of the menu are 44px high.
 */
import { BellOff, BellRing, ChevronDown, CircleMinus, Inbox, Sparkles, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { incomingMenu, type IncomingAction, type ThreadIncoming } from '@/lib/email/important'

/** The label's shape, a button or not. */
export const LABEL_PILL =
  'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium [&_svg]:size-3 [&_svg]:shrink-0 max-md:px-2.5 max-md:py-[5px] max-md:text-sm max-md:[&_svg]:size-3.5'

const ICON: Readonly<Record<IncomingAction, LucideIcon>> = { take_out: CircleMinus, never: BellOff, show: Inbox, always: BellRing }

export function IncomingLabel({
  label,
  tone,
  labelKey,
  category,
  incoming,
  onPick,
}: {
  label: string
  tone: string
  labelKey: string
  category?: string | null
  incoming: ThreadIncoming
  onPick: (action: IncomingAction) => void
}) {
  const menu = incomingMenu(incoming, category)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-auto-label={labelKey} data-incoming-label="" className="group/label inline-flex items-center rounded-full outline-hidden max-md:min-h-11">
          <span
            className={cn(
              LABEL_PILL,
              'pr-1.5 max-md:pr-2 outline-offset-2 outline-current group-focus-visible/label:outline-2 group-aria-expanded/label:outline-2',
              tone,
            )}
          >
            <Sparkles aria-hidden />
            {label}
            <ChevronDown aria-hidden />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-80 max-w-[calc(100vw-2.5rem)] max-md:w-[350px]" aria-label={incoming.reason ? 'Why it’s in Incoming' : 'Show in Incoming'} data-incoming-menu="">
        <p className="px-2 pb-2 pt-1.5 text-sm max-md:text-base max-md:leading-[23px]">
          <span className="mb-0.5 block text-xs text-muted-foreground max-md:text-[13px] max-md:leading-[18px]">{menu.title}</span>
          {menu.why}
        </p>
        <DropdownMenuSeparator />
        <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground max-md:text-[13px] max-md:leading-[18px]">{menu.ask}</p>
        {[menu.one, menu.rule].map((item) => {
          if (!item) return null
          const Icon = ICON[item.action]
          return (
            <DropdownMenuItem
              key={item.action}
              data-incoming-action={item.action}
              onSelect={() => onPick(item.action)}
              className="items-start py-2 max-md:min-h-11 max-md:gap-2.5 max-md:py-2.5 max-md:text-base max-md:leading-[23px] max-md:[&>svg]:size-5"
            >
              <Icon className="mt-0.5" aria-hidden />
              <span className="min-w-0 break-words">{item.label}</span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
