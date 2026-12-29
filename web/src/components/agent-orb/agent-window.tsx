'use client'

/**
 * The agent, edited: how you reach it (the Phone and Slack tabs), who else can
 * (People; components/communication/communication-panel.tsx), and its name
 * (the agent's name everywhere, the one Settings → Preferences sets:
 * lib/voice/assistant-name.ts), under its orb.
 *
 * A tab is mounted when first shown and kept, so a name half typed survives a
 * look at Phone. Only Name has a footer: the others save as they go.
 *
 * The dialog has one fixed height; every tab fills what's left under the
 * tabs and scrolls inside it (Name's footer included), so the dialog,
 * centred on the screen, never moves or resizes from tab to tab (Liam: "the
 * whole panel jumps").
 *
 * Opened from the agent card (bots/agent-editor.tsx: its orb, its settings
 * icon), which fetches this module on the first opening.
 */
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PeoplePanel, PhonePanel, SlackPanel } from '@/components/communication/communication-panel'
import type { AgentPanelTab } from '@/components/bots/agent-editor'
import { ASSISTANT_NAME_MAX } from '@/lib/voice/assistant-name'
import { saveAssistantName, useAssistantName } from '@/lib/voice/assistant-name-store'
import { AgentOrb } from './agent-orb'

export const AGENT_PANEL_TABS: ReadonlyArray<{ id: AgentPanelTab; label: string }> = [
  // How you reach the agent first, then who else can, then its name (Liam, 2026-10-24).
  { id: 'phone', label: 'Phone' },
  { id: 'slack', label: 'Slack' },
  { id: 'people', label: 'People' },
  { id: 'name', label: 'Name' },
]

/** The arrow keys' step: next, previous, or not an arrow. */
function arrowStep(key: string): number {
  return key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0
}

/** The agent's orb, and its name under it, to type over. */
function NamePanel({
  name,
  onNameChange,
  error,
  onSubmit,
}: {
  name: string
  onNameChange: (name: string) => void
  /** Why the name can't be saved, under it. */
  error: string | null
  /** Enter in the name: save. */
  onSubmit: () => void
}) {
  const errorId = useId()
  return (
    <div className="mx-auto flex h-full max-w-64 flex-col items-center justify-center gap-8">
      <AgentOrb state="resting" size={104} />
      <div className="w-full">
        <label className="block text-center">
          <span className="mb-0.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Name</span>
          <input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSubmit()
            }}
            // Room past the limit, as Settings has: a long or padded name is explained, not cut short.
            maxLength={ASSISTANT_NAME_MAX + 10}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            data-agent-name=""
            className="w-full rounded-md border bg-transparent px-2 py-1.5 text-center text-sm font-medium text-foreground transition-colors focus:border-ring focus:outline-none"
          />
        </label>
        {error && (
          <p id={errorId} role="alert" className="mt-2 text-center text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * The panel in a dialog. Closed, it puts the focus back on `returnFocusTo` (the
 * control that opened it: with no Radix trigger, Radix would leave it on the
 * page).
 */
export function AgentWindow({
  open,
  onOpenChange,
  returnFocusTo,
  initialTab = 'name',
  guestId,
  linkId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  returnFocusTo?: RefObject<HTMLElement | null>
  initialTab?: AgentPanelTab
  /** People: the person it opens on. */
  guestId?: string
  /** People: the agent link request to review. */
  linkId?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // One height whatever the tab (Name's footer comes and goes inside it), so the dialog never moves.
        className="flex h-[560px] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        data-agent-window=""
        onCloseAutoFocus={(e) => {
          if (!returnFocusTo?.current) return
          e.preventDefault()
          returnFocusTo.current.focus()
        }}
      >
        {/* Mounted per opening: each starts from the saved name. */}
        {open && <WindowBody initialTab={initialTab} guestId={guestId} linkId={linkId} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

/** The panel's own tabs, over all of it: Phone, Slack, People and Name, underlined, across the dialog. */
function PanelTabs({ tab, onTab, id }: { tab: AgentPanelTab; onTab: (tab: AgentPanelTab) => void; id: string }) {
  const onKeys = (e: KeyboardEvent<HTMLElement>) => {
    const by = arrowStep(e.key)
    if (!by) return
    e.preventDefault()
    const at = AGENT_PANEL_TABS.findIndex((t) => t.id === tab)
    const next = AGENT_PANEL_TABS[(at + by + AGENT_PANEL_TABS.length) % AGENT_PANEL_TABS.length].id
    onTab(next)
    document.getElementById(`${id}-${next}`)?.focus()
  }
  return (
    <div role="tablist" aria-label="Your agent" onKeyDown={onKeys} className="mt-3 flex shrink-0 gap-6 border-b px-6 text-sm" data-agent-panel-tabs="">
      {AGENT_PANEL_TABS.map((t) => (
        <button
          key={t.id}
          id={`${id}-${t.id}`}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          aria-controls={`${id}-${t.id}-panel`}
          tabIndex={tab === t.id ? 0 : -1}
          data-agent-panel-tab={t.id}
          onClick={() => onTab(t.id)}
          className={cn(
            '-mb-px border-b-2 pb-2.5 pt-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            tab === t.id ? 'border-foreground font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** One tab's panel: the whole body's height, scrolling inside it; hidden, not unmounted, while another tab shows. */
function TabPanel({ id, tab, current, children }: { id: string; tab: AgentPanelTab; current: AgentPanelTab; children: ReactNode }) {
  return (
    <div
      id={`${id}-${tab}-panel`}
      role="tabpanel"
      aria-labelledby={`${id}-${tab}`}
      hidden={current !== tab}
      data-agent-panel={tab}
      className="absolute inset-0 overflow-y-auto px-6 py-5"
    >
      {children}
    </div>
  )
}

function WindowBody({ onDone, initialTab, guestId, linkId }: { onDone: () => void; initialTab: AgentPanelTab; guestId?: string; linkId?: string }) {
  const tabsId = useId()
  const [tab, setTab] = useState<AgentPanelTab>(initialTab)
  // A tab is mounted when first shown, then kept (a name or a phone code half typed).
  const [shown, setShown] = useState<ReadonlySet<AgentPanelTab>>(() => new Set([initialTab]))
  const showTab = (next: AgentPanelTab) => {
    setTab(next)
    setShown((prev) => (prev.has(next) ? prev : new Set([...prev, next])))
  }
  const savedName = useAssistantName().name
  const [name, setName] = useState(savedName)
  const [nameError, setNameError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const changed = name.trim() !== savedName
  const save = async () => {
    if (saving || !changed) return
    setSaving(true)
    try {
      const checked = await saveAssistantName(name)
      if (checked.ok) onDone()
      else setNameError(checked.error)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <DialogHeader className="shrink-0 px-6 pt-5 text-left">
        <DialogTitle className="text-base">Your agent</DialogTitle>
        <DialogDescription className="sr-only">How you reach it outside Native Intelligence, who else can, and its name.</DialogDescription>
      </DialogHeader>
      <PanelTabs tab={tab} onTab={showTab} id={tabsId} />
      {/* The rest of the dialog's height, for every tab, each scrolling inside it. */}
      <div className="relative min-h-0 flex-1" data-agent-panel-body="">
        <TabPanel id={tabsId} tab="phone" current={tab}>
          {shown.has('phone') && <PhonePanel name={savedName} />}
        </TabPanel>
        <TabPanel id={tabsId} tab="slack" current={tab}>
          {shown.has('slack') && <SlackPanel name={savedName} />}
        </TabPanel>
        <TabPanel id={tabsId} tab="people" current={tab}>
          {shown.has('people') && <PeoplePanel name={savedName} active={tab === 'people'} onOpenTab={showTab} focusGuestId={guestId} focusLinkId={linkId} />}
        </TabPanel>
        <TabPanel id={tabsId} tab="name" current={tab}>
          {shown.has('name') && (
            <NamePanel
              name={name}
              onNameChange={(next) => {
                setName(next)
                setNameError(null)
              }}
              error={nameError}
              onSubmit={() => void save()}
            />
          )}
        </TabPanel>
      </div>
      {/* Only Name saves; the others save as they go, and the dialog's close is theirs. */}
      {tab === 'name' && (
        <DialogFooter className="shrink-0 gap-2 border-t px-6 py-3">
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !changed} data-agent-save="">
            Save
          </Button>
        </DialogFooter>
      )}
    </>
  )
}
