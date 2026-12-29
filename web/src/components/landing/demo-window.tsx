'use client'

/**
 * The app's full-width window for the landing demos (its real one:
 * styles/app-layout-wide.css): a page in the middle column and, where there is
 * room, the chat or the page's properties in the column at its right, a shade
 * off and behind one thin line. No glass, no shadow inside the window, no sky.
 *
 * The app's own tokens exist only under its layout attribute, which the public
 * pages do not carry, so the few used here are set on the window (WIDE_TOKENS).
 * Demos are pictures of the product: they take no input (`inert`).
 */
import type { ReactNode } from 'react'
import { ArrowUp, LayoutList, Plus, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** The full-width layout's surfaces and section colours, as in styles/app-layout-wide.css. */
export const WIDE_TOKENS = cn(
  '[--wide-line:hsl(var(--foreground)/0.09)] [--wide-main:hsl(var(--background))]',
  '[--wide-outer:color-mix(in_srgb,hsl(var(--background))_96%,hsl(var(--foreground)))] dark:[--wide-outer:color-mix(in_srgb,hsl(var(--background))_70%,black)]',
  '[--wide-own-words:#e6eefe] dark:[--wide-own-words:#1b2c50]',
  '[--section-drive:#0d8a7b] dark:[--section-drive:#45c4b2]',
  '[--section-mail:#2563eb] dark:[--section-mail:#7aa5ff]',
  '[--section-team-chat:#7a4fdb] dark:[--section-team-chat:#b295ff]',
  '[--section-actions:#2c8a45] dark:[--section-actions:#66c67f]',
  '[--section-reviews:#5d6675] dark:[--section-reviews:#a3adbb]',
  '[--section-calendar:#d4502b] dark:[--section-calendar:#ff8a66]',
  '[--section-contacts:#b26f08] dark:[--section-contacts:#e8ac4e]',
  '[--section-agents:#5a55d2] dark:[--section-agents:#a09cff]',
)

/** A window's edge, the one the pages give the real app's screens (components/demo/app-screen.tsx). */
export const WINDOW_EDGE = 'overflow-hidden rounded-2xl shadow-2xl ring-1 ring-foreground/10'

export interface DemoWindowTab {
  label: string
  count?: number
}

/** A recording's timer: in the chat's field, or at the page's top right while the chat is out of sight. */
function RecordingPill({ time, className }: { time: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-8 shrink-0 items-center gap-2 rounded-full bg-black/[0.07] pl-[11px] pr-3 text-sm font-medium leading-none dark:bg-white/10', className)}>
      <span className="size-2 shrink-0 rounded-full bg-red-500" />
      <span className="tabular-nums">{time}</span>
    </span>
  )
}

/**
 * The window. The right column needs 760px of the window's own pixels; under
 * that only the page shows (a recording's timer goes to its header), as in the
 * app with the column put away.
 */
export function DemoWindow({
  title,
  icon: Icon = LayoutList,
  tabs,
  activeTab,
  recordingTime,
  chat,
  properties,
  children,
  className,
}: {
  title: string
  icon?: LucideIcon
  tabs: DemoWindowTab[]
  activeTab: string
  /** The call's timer, while the page is a capture that records. */
  recordingTime?: string
  /** What is in the chat, at its foot. Without it or `properties` the window is the page alone. */
  chat?: ReactNode
  /** The page's properties, in the chat's place. */
  properties?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div aria-hidden inert className={cn('pointer-events-none w-full select-none text-foreground', WIDE_TOKENS, WINDOW_EDGE)}>
      <div className="@container [zoom:0.76]">
        <div className={cn('flex w-full', className)}>
          <div className="flex min-w-0 flex-1 flex-col bg-[var(--wide-main)]">
            <div className="flex h-12 shrink-0 items-center gap-2 pl-4 pr-3">
              <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="min-w-0 truncate text-sm font-medium">{title}</span>
              {recordingTime && <RecordingPill time={recordingTime} className="ml-auto @min-[760px]:hidden" />}
            </div>
            <div className="flex h-10 shrink-0 items-center gap-1.5 overflow-hidden px-3">
              {tabs.map((tab) => (
                <span
                  key={tab.label}
                  className={cn(
                    'inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-3 py-1 text-[13px] transition-colors',
                    tab.label === activeTab ? 'border-foreground/15 bg-foreground/10' : 'border-foreground/[0.07] text-muted-foreground',
                  )}
                >
                  {tab.label}
                  {tab.count != null && <span className="ml-1.5 tabular-nums opacity-60">{tab.count}</span>}
                </span>
              ))}
            </div>
            <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
          </div>

          {(chat || properties) && (
            <div className="hidden w-[320px] shrink-0 flex-col border-l border-[var(--wide-line)] bg-[var(--wide-outer)] @min-[760px]:flex">
              {properties ? (
                <>
                  <div className="flex h-12 shrink-0 items-center px-5 text-sm font-medium">Properties</div>
                  <div className="px-3">{properties}</div>
                </>
              ) : (
                <>
                  <div className="flex h-12 shrink-0 items-center gap-4 px-4 text-sm font-medium text-muted-foreground">
                    <span className="border-b-2 border-foreground py-1 text-foreground">Chat</span>
                    <span className="border-b-2 border-transparent py-1">Recent</span>
                    <span className="border-b-2 border-transparent py-1">Incoming</span>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-hidden px-4 pb-5 text-sm/6">{chat}</div>
                  <div className="shrink-0 px-3 pb-3">
                    <div className="flex h-12 items-center gap-2 rounded-full border border-foreground/10 bg-[var(--wide-main)] pl-2 pr-1.5 text-sm text-muted-foreground">
                      {recordingTime && <RecordingPill time={recordingTime} className="text-foreground" />}
                      <Plus className="size-4 shrink-0" />
                      <span className="min-w-0 truncate">Continue chat</span>
                      <span className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/45 text-background">
                        <ArrowUp className="size-4" />
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** One exchange: the person's words in blue, the agent's as plain text. */
export function DemoChatExchange({ ask, answer }: { ask: string; answer: string }) {
  return (
    <>
      <p className="ml-6 self-end rounded-2xl bg-[var(--wide-own-words)] px-3.5 py-2">{ask}</p>
      <p>{answer}</p>
    </>
  )
}
