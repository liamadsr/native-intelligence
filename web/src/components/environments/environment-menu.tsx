'use client'

/**
 * Where this chat's work runs, as the rows of a menu (docs/plans/
 * environments.md §6): your Macs first (each with an online dot), then the
 * workspace's cloud environments you can see (each with what it reaches), then
 * New cloud environment…. The composer's one menu shows them under Runs on
 * (chat/composer-who.tsx), which reads the list as it opens and holds the
 * Edit environment dialog.
 *
 * Radio items of the repo's dropdown menu (Radix), so the chat's environment
 * reads as the checked one and the keyboard works as a menu's does. Desktop
 * and web alike: the web lists your Macs too.
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { Check, Loader2, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import type { ChatEnvironment, EnvironmentItem, EnvironmentsSnapshot } from '@/lib/local-agent/environment-client'
import { NETWORK_OPTIONS, OnlineDot } from './environment-meta'

export interface EnvironmentMenuItemsProps {
  /** Where this chat's work runs now. */
  chat: ChatEnvironment
  /** Your environments (read as the menu opens). */
  list: EnvironmentsSnapshot
  /** Send this chat's work there. */
  onPick: (environment: EnvironmentItem) => void
  /** New cloud environment… was chosen. */
  onNewCloud: () => void
}

export function EnvironmentMenuItems({ chat, list, onPick, onNewCloud }: EnvironmentMenuItemsProps) {
  const current = chat.environment
  // Before the first read lands, the chat's own environment stands for the list.
  const shown = list.loaded ? list.environments : current ? [current] : []
  const macs = shown.filter((e) => e.kind === 'mac')
  const clouds = shown.filter((e) => e.kind === 'cloud')

  const pick = (id: string) => {
    const env = shown.find((e) => e.id === id)
    if (env && env.id !== current?.id) onPick(env)
  }
  const group = (label: string, environments: readonly EnvironmentItem[]) =>
    environments.length > 0 && (
      <DropdownMenuRadioGroup value={current?.id ?? ''} onValueChange={pick} aria-label={label}>
        <DropdownMenuLabel className="px-2 pb-1 pt-1 text-xs font-medium text-muted-foreground">{label}</DropdownMenuLabel>
        {environments.map((env) => (
          <MenuRow key={env.id} env={env} selected={env.id === current?.id} />
        ))}
      </DropdownMenuRadioGroup>
    )

  return (
    <>
      {group('Your Macs', macs)}
      {group('Cloud', clouds)}
      {!list.loaded && (
        <div data-environment-menu-loading="" className="flex items-center gap-2 px-2 py-2 text-[13px] text-muted-foreground">
          <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
          Loading…
        </div>
      )}
      {shown.length > 0 && <DropdownMenuSeparator className="mx-2 my-1.5" />}
      <DropdownMenuItem data-environment-new-cloud="" onSelect={onNewCloud} className="gap-2.5 py-2">
        <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        New cloud environment…
      </DropdownMenuItem>
    </>
  )
}

function MenuRow({ env, selected }: { env: EnvironmentItem; selected: boolean }) {
  return (
    <DropdownMenuPrimitive.RadioItem
      value={env.id}
      data-environment-option={env.id}
      className="relative flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-2xl px-2 py-2 text-sm outline-hidden transition-colors focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
    >
      <span className="min-w-0 flex-1 truncate">{env.name}</span>
      {env.kind === 'mac' ? (
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <OnlineDot online={env.online} />
          {env.online ? 'Online' : 'Offline'}
        </span>
      ) : (
        <span className="shrink-0 text-muted-foreground">{NETWORK_OPTIONS[env.networkAccess].label}</span>
      )}
      <Check aria-hidden className={cn('size-3.5 shrink-0', selected ? 'text-foreground' : 'invisible')} />
    </DropdownMenuPrimitive.RadioItem>
  )
}
