'use client'

/**
 * Who the main chat's box talks to: one button inside it, after the "+", and
 * its one menu.
 *
 *   the button   the person's own agent: its orb (moving, showing what it
 *                does) and its name. A coding agent: the code mark on a filled
 *                chip, its name and the folder. A cloud environment, which
 *                runs no coding agent yet: its name. Once set, more than ten
 *                characters in all rest closed, on the mark, at every width
 *                (Liam, 12-30); hovering it, keyboard focus or its menu opens
 *                it over the field, so no word moves. A folder still to choose
 *                never closes. In a narrow box a long request closes a short
 *                name too (useComposerRoom).
 *   the menu     the person's agent, then the coding agents (the ones that
 *                need connecting greyed, saying how), then the setup of who is
 *                on: Folder, Runs on, Model, Effort. Each opens its list in
 *                the same menu, with a way back. An open coding chat keeps the
 *                setup it started with: its rows only say it.
 *
 * The repo's dropdown menu (Radix): radio items, so arrows, Home, End, Enter
 * and typing to jump work as in any menu; Right opens a row's list, Left goes
 * back, Escape closes. It portals out of the composer and stops its presses
 * and keys short of it (the composer would take the focus back to the field).
 *
 * The lists are read as the menu opens (composer-state.ts), never on a timer.
 * The rules are lib/local-agent/code-tab.ts, their state composer-code.tsx.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Cloud, Code, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AgentOrb, type OrbState } from '@/components/agent-orb/agent-orb'
import { EditEnvironmentDialog } from '@/components/environments/edit-environment-dialog'
import { EnvironmentMenuItems } from '@/components/environments/environment-menu'
import { codingAgentConnectHint, codingAgentInstallLine } from '@/lib/environments/types'
import { codeNoFolderLine } from '@/lib/local-agent/code-tab'
import { effortLabel } from '@/lib/local-agent/transcript-view'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { getCodeView, subscribeCodeView } from './code-chat-live'
import type { ComposerCode } from './composer-code'
import type { ComposerEnvironment } from './composer-state'
import { useMenuAboveField } from './use-menu-above-field'

const stop = (e: SyntheticEvent) => e.stopPropagation()

/** The menu's values that are no coding agent's id (those have no colon). */
const OWN_AGENT = ':own'
const NATIVE = ':native'
const DEFAULT_VALUE = ':default'

const MENU_WIDTH_PX = 300

const ROW =
  'relative flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-2xl px-2 py-2 text-sm outline-hidden transition-colors focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:text-muted-foreground'
const SMALL = 'block text-xs text-muted-foreground'
const RULE = 'mx-2 my-1.5'

type View = 'who' | 'folder' | 'place' | 'model' | 'effort'
const VIEW_NAME: Record<View, string> = { who: 'Who does the work', folder: 'Folder', place: 'Runs on', model: 'Model', effort: 'Effort' }

// ── The open coding chat's setup ────────────────────────────────────────────

interface OpenSetup {
  agent: string
  folder: string
  model: string | null
  effort: string | null
}

/** A coding chat is on screen, not read yet (or it couldn't be). */
const READING = 'reading'

/** What the chat on screen runs on, as its agent reports it (else as it was started): one string, so its other updates draw nothing here. */
function openSetupKey(): string | null {
  const { selected, live } = getCodeView()
  if (!live) return selected ? READING : null
  const { session } = live
  return JSON.stringify({
    agent: session.worker ?? NATIVE,
    folder: session.folderLabel ?? '',
    model: session.model ?? session.requestedModel ?? null,
    effort: (session.model ? session.effort : session.requestedEffort) ?? null,
  } satisfies OpenSetup)
}

// ── The control ─────────────────────────────────────────────────────────────

export interface ComposerWhoProps {
  /** The coding side; null for a person with no Mac and no coding chat on screen: their agent and Runs on alone. */
  code: ComposerCode | null
  environment: ComposerEnvironment | null
  /** What the person's own agent is doing. */
  orb: OrbState
  /** The words take the line: only the orb or the mark shows. */
  folded: boolean
  trigger: RefObject<HTMLButtonElement | null>
  /** Its place in the line, as wide as the button at rest (useComposerRoom watches it). */
  seat: RefObject<HTMLSpanElement | null>
  /** False while the composer is hidden: the menu closes. */
  isActive?: boolean
  /** The menu or the dialog opened or closed (the composer holds itself open meanwhile). */
  onOpenChange?: (open: boolean) => void
  /** Someone was picked: the field takes the focus. */
  onPicked: () => void
}

export function ComposerWho({ code, environment, orb, folded, trigger, seat, isActive = true, onOpenChange, onPicked }: ComposerWhoProps) {
  const { name: agentName } = useAssistantName()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('who')
  const [creating, setCreating] = useState(false)
  const [place, setPlace] = useState({ width: MENU_WIDTH_PX, alignOffset: 0 })
  const { sideOffset, measure } = useMenuAboveField(trigger)
  // What the closing menu leaves the focus to: the dialog, or the field.
  const leaveFocus = useRef<'dialog' | 'field' | null>(null)
  // On the button: it opens to its full name (keyboard focus only; a menu closed by pointer gives the focus back quietly).
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const quietFocus = useRef(false)
  const leftOutside = useRef(false)

  useEffect(() => {
    if (!isActive) setOpen(false)
  }, [isActive])
  // One hold while either is open.
  const holding = open || creating
  useEffect(() => {
    if (!holding) return
    onOpenChange?.(true)
    return () => onOpenChange?.(false)
  }, [holding, onOpenChange])

  // ── Moving between the lists ──────────────────────────────────────────────
  const content = useRef<HTMLDivElement>(null)
  const byKeys = useRef(false)
  const cameFrom = useRef<View>('who')
  const go = (next: View) => {
    cameFrom.current = view
    setView(next)
  }
  // The row that had the focus is gone with its list. By keyboard: the row chosen (or the first), or going back the row it
  // came from. By pointer: the menu itself, so no row lights up under nothing.
  const shownView = useRef<View>('who')
  useLayoutEffect(() => {
    if (shownView.current === view) return
    shownView.current = view
    const menu = content.current
    if (!menu) return
    const back = view === 'who' ? menu.querySelector<HTMLElement>(`[data-who-row="${cameFrom.current}"]`) : null
    const row =
      back ??
      menu.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]:not([data-disabled])') ??
      menu.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled]):not([data-who-back])') ??
      menu.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])')
    ;(byKeys.current ? (row ?? menu) : menu).focus({ preventScroll: true })
  }, [view])

  // ── What the button says ──────────────────────────────────────────────────
  const openKey = useSyncExternalStore(subscribeCodeView, openSetupKey, () => null)
  const coding = code?.tab === 'code'
  // The chat on screen takes the next message (or, with no Mac, is all there is to talk to).
  const openChat: OpenSetup | null = coding && openKey && openKey !== READING && (code.messaging || !code.canStart) ? (JSON.parse(openKey) as OpenSetup) : null
  // Nothing to say of its setup yet: a neutral name, never a new chat's agent and folder on another chat.
  const unread = coding && !openChat && (openKey === READING || !environment?.chat.loaded)
  const choice = code?.modelChoice ?? null
  const modelName = (id: string | null) =>
    id && (choice?.models.find((m) => m.id === id)?.label ?? code?.agents.yours.find((a) => a.id === openChat?.agent)?.choice?.models.find((m) => m.id === id)?.label ?? id)
  const chatEnvironment = environment?.chat.environment ?? null
  const folder = openChat ? openChat.folder : (code?.folders.find((f) => f.id === code.folderId)?.label ?? null)
  const codingName = !code ? '' : openChat ? (code.messaging?.agentLabel ?? code.agents.yours.find((a) => a.id === openChat.agent)?.label ?? 'Coding chat') : unread ? 'Coding chat' : code.hasMac ? code.agentLabel : (chatEnvironment?.name ?? 'Choose a Mac')
  const noPlace = coding && !openChat && !unread && !code.hasMac
  const folderShown = noPlace || unread ? null : folder || 'Choose a folder'
  const model = openChat ? modelName(openChat.model) : modelName(choice?.model ?? null)
  const effort = openChat ? openChat.effort : (choice?.effort ?? null)
  const setup = [...(model ? [model] : []), ...(effort ? [effortLabel(effort)] : [])]
  const sentence = !coding
    ? `Talking to ${agentName}`
    : unread
      ? codingName
      : [`Coding with ${codingName}${noPlace ? '' : folder ? ` in ${folder}` : ', no folder chosen'}`, ...(noPlace ? [] : setup)].join(', ')

  // ── What the menu does ────────────────────────────────────────────────────
  const who = !coding ? OWN_AGENT : openChat ? openChat.agent : unread ? READING : (code.agent ?? NATIVE)
  const pickWho = (value: string) => {
    if (value === who) return
    if (value === OWN_AGENT) code?.talkToAgent()
    else code?.codeWith(value === NATIVE ? null : value)
  }
  const whoRow = (value: string, icon: ReactNode, label: string, small?: string) => (
    <DropdownMenuPrimitive.RadioItem
      key={value}
      value={value}
      data-composer-who-option={value === OWN_AGENT ? 'agent' : 'code'}
      data-code-agent-option={value === OWN_AGENT ? undefined : value === NATIVE ? 'native' : value}
      className={ROW}
      onSelect={(e) => {
        // No folder to code in yet: the menu stays, on the folders.
        if (value !== OWN_AGENT && !openChat && code?.hasMac && !code.folderId) {
          e.preventDefault()
          go('folder')
          return
        }
        leaveFocus.current = 'field'
      }}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {small && <span className={SMALL}>{small}</span>}
      </span>
      <Tick on={who === value} />
    </DropdownMenuPrimitive.RadioItem>
  )
  const setupRow = (to: Exclude<View, 'who'>, value: string, attributes: Record<string, string> = {}) => (
    <DropdownMenuItem
      data-who-row={to}
      aria-label={`${VIEW_NAME[to]}: ${value}`}
      textValue={VIEW_NAME[to]}
      className={cn(ROW, 'gap-2.5')}
      onSelect={(e) => {
        e.preventDefault()
        go(to)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight') return
        e.preventDefault()
        go(to)
      }}
      {...attributes}
    >
      <span className="min-w-0 flex-1">{VIEW_NAME[to]}</span>
      <span className="max-w-[150px] truncate text-muted-foreground" data-environment-selector-name={to === 'place' ? '' : undefined}>
        {value}
      </span>
      <ChevronRight aria-hidden className="!size-3 text-muted-foreground" />
    </DropdownMenuItem>
  )
  const placeRow = environment?.visible && setupRow('place', chatEnvironment?.name ?? 'No environment', { 'data-environment-selector': chatEnvironment?.kind ?? 'none' })
  const rows: Record<View, () => ReactNode> = {
    who: () => (
      <>
        <DropdownMenuRadioGroup value={who} onValueChange={pickWho} aria-label={VIEW_NAME.who}>
          {whoRow(OWN_AGENT, <AgentOrb state={orb} size={20} watched={open} />, agentName, 'Always on')}
          {code && openChat && (
            <>
              <Heading>This coding chat</Heading>
              {whoRow(openChat.agent, <CodeMark />, codingName)}
            </>
          )}
          {code?.canStart && !openChat && !unread && (
            <>
              <Heading>{folder && code.hasMac ? `Code in ${folder} with` : 'Code with'}</Heading>
              {code.agents.yours.map((a) => whoRow(a.id ?? NATIVE, <CodeMark />, a.label))}
              {whoRow(NATIVE, <CodeMark />, code.agents.native.label)}
              {code.agents.needsConnection.map((a) => (
                <DropdownMenuItem key={a.id} disabled data-code-agent-needs-connection={a.id ?? ''} title={codingAgentConnectHint(code.macName)} className={cn(ROW, 'data-disabled:opacity-100')}>
                  <CodeMark />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{a.label}</span>
                    <span data-code-agent-connect-hint="" className={SMALL}>
                      {codingAgentInstallLine(code.macName)}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuRadioGroup>
        {openChat || unread ? (
          <>
            {openChat && (
              <>
                <div data-code-model-line="open">
                  <KeptRow name="Folder" value={openChat.folder} />
                  {openChat.model && <KeptRow name="Model" value={modelName(openChat.model) ?? openChat.model} />}
                  {openChat.model && <KeptRow name="Effort" value={openChat.effort ? effortLabel(openChat.effort) : 'Default'} />}
                </div>
                <p className="px-2 pb-1.5 pt-0.5 text-xs text-muted-foreground">A chat keeps the setup it started with.</p>
              </>
            )}
            {(code?.canStart || placeRow) && <DropdownMenuSeparator className={RULE} />}
            {code?.canStart && (
              <DropdownMenuItem
                data-code-new-chat=""
                className={ROW}
                onSelect={() => {
                  leaveFocus.current = 'field'
                  code.newChat()
                }}
              >
                <Plus aria-hidden className="text-muted-foreground" />
                New coding chat
              </DropdownMenuItem>
            )}
            {placeRow}
          </>
        ) : (
          <>
            {(placeRow || coding) && <DropdownMenuSeparator className={RULE} />}
            {coding && (code.hasMac || code.canAddFolder) && setupRow('folder', folder ?? 'Choose a folder', { 'data-code-folder-picker': code.folderId ?? 'none' })}
            {placeRow}
            {coding && code.hasMac && choice && choice.models.length > 0 && setupRow('model', model || 'Default', { 'data-code-model-picker': 'model', 'data-code-model-value': choice.model ?? 'default' })}
            {coding && code.hasMac && choice && choice.efforts.length > 0 && setupRow('effort', effort ? effortLabel(effort) : 'Default', { 'data-code-model-picker': 'effort', 'data-code-model-value': choice.effort ?? 'default' })}
          </>
        )}
      </>
    ),
    folder: () =>
      code && (
        <div data-code-folder-menu="">
          {code.folders.length > 0 && (
            <DropdownMenuRadioGroup value={code.folderId ?? ''} onValueChange={code.pickFolder} aria-label="Folder">
              <Heading>{code.macName ? `On ${code.macName}` : 'Folders'}</Heading>
              {code.folders.map((f) => (
                <DropdownMenuPrimitive.RadioItem key={f.id} value={f.id} disabled={!f.usable} data-code-folder-option={f.id} className={ROW}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{f.label}</span>
                    {f.note && <span className={SMALL}>{f.note}</span>}
                  </span>
                  <Tick on={code.folderId === f.id} />
                </DropdownMenuPrimitive.RadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
          {!code.folderId && <p className="px-2 pb-1.5 pt-0.5 text-xs text-muted-foreground">{codeNoFolderLine(code.macName)}</p>}
          {code.canAddFolder && (
            <>
              <DropdownMenuSeparator className={RULE} />
              <DropdownMenuItem data-code-folder-add="" onSelect={code.addFolder} className={ROW}>
                <Plus aria-hidden className="text-muted-foreground" />
                Select folder…
              </DropdownMenuItem>
            </>
          )}
        </div>
      ),
    place: () =>
      environment && (
        <div data-environment-menu="">
          <EnvironmentMenuItems
            chat={environment.chat}
            list={environment.list}
            onPick={environment.pick}
            onNewCloud={() => {
              leaveFocus.current = 'dialog'
              setCreating(true)
            }}
          />
        </div>
      ),
    model: () => code && choice && <Choices kind="model" agentLabel={code.agentLabel} value={choice.model} options={choice.models} onPick={choice.pickModel} />,
    effort: () => code && choice && <Choices kind="effort" agentLabel={code.agentLabel} value={choice.effort} options={choice.efforts.map((e) => ({ id: e, label: effortLabel(e) }))} onPick={choice.pickEffort} />,
  }
  // What a list needs can go while it is open (the Mac's offer changes): the first list then.
  const body = rows[view]() || rows.who()

  const onMenuKeyDown = (e: KeyboardEvent) => {
    stop(e)
    byKeys.current = true
    if (e.key !== 'ArrowLeft' || view === 'who') return
    e.preventDefault()
    go('who')
  }
  const label = coding ? codingName : agentName
  // Nothing chosen yet is never put away: what is missing stays on screen.
  const toChoose = coding && !unread && (noPlace ? !chatEnvironment : !folder)
  const beside = coding ? folderShown : null
  const closes = !toChoose && (folded || restsClosed(`${label}${beside ?? ''}`))
  const words = { name: label, folder: beside, toChoose, closes }
  const spread = hovered || focused || open

  return (
    <>
      <DropdownMenu
        modal={false}
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setView('who')
            shownView.current = 'who'
            leaveFocus.current = null
            leftOutside.current = false
            byKeys.current = false
            measure()
            setPlace(menuPlace(trigger.current))
            environment?.openMenu()
          }
          setOpen(next)
        }}
      >
        <span
          ref={seat}
          data-composer-who-seat=""
          data-covers={spread && closes ? '' : undefined}
          className="peer/who relative flex h-8 shrink-0"
        >
          {/* What the button takes of the line: itself at rest. Opened, it lies over the field, so no word moves. */}
          <span aria-hidden className={cn(BUTTON, 'pointer-events-none invisible', coding ? 'pl-2.5 pr-2' : 'px-[7px]')}>
            <span className={cn('shrink-0', coding ? 'w-4' : 'w-5')} />
            <Words {...words} spread={false} />
            <span className={cn(CHEVRON, 'w-3 shrink-0')} />
          </span>
          <DropdownMenuTrigger asChild>
            <button
              ref={trigger}
              type="button"
              data-composer-who={coding ? 'code' : 'agent'}
              data-code-agent-picker={coding ? (openChat?.agent ?? code.agent ?? 'native').replace(NATIVE, 'native') : undefined}
              data-folded={folded ? '' : undefined}
              data-spread={spread ? '' : undefined}
              aria-label={coding ? `${sentence}. Change who does the work or where` : `${sentence}. Choose who does the work`}
              title={sentence}
              // The box around it focuses the field on any click that reaches it, and focus leaving the menu closes it.
              onClick={stop}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'touch') setHovered(true)
              }}
              onPointerLeave={() => setHovered(false)}
              onFocus={(e) => setFocused(!quietFocus.current && e.currentTarget.matches(':focus-visible'))}
              onBlur={() => setFocused(false)}
              className={cn(
                BUTTON,
                'absolute left-0 top-0 z-10 w-max max-w-[calc(100cqw-128px)] text-foreground transition-colors duration-200 @max-[422px]/chatinput:max-w-[calc(100cqw-78px)] @max-[273px]/chatinput:max-w-[calc(100cqw-64px)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                coding
                  ? cn(CHIP, 'pl-2.5 pr-2 [--chip:8.5%] hover:[--chip:14%] data-[state=open]:[--chip:14%] dark:[--chip:13%] dark:hover:[--chip:18%] dark:data-[state=open]:[--chip:18%]')
                  : cn(CHIP, 'px-[7px]', spread ? '[--chip:13%] dark:[--chip:19%]' : ['bg-transparent', closes && CLOSING]),
              )}
            >
              {!coding ? <AgentOrb state={orb} size={20} watched={isActive} /> : noPlace ? <Cloud aria-hidden className="size-4 shrink-0" /> : <Code aria-hidden className="size-4 shrink-0" />}
              <Words {...words} spread={spread} live />
              <ChevronDown aria-hidden className={cn(CHEVRON, 'size-3 shrink-0')} />
            </button>
          </DropdownMenuTrigger>
        </span>
        <DropdownMenuContent
          ref={content}
          side="top"
          align="start"
          sideOffset={sideOffset}
          alignOffset={place.alignOffset}
          style={{ width: place.width }}
          data-composer-who-menu={view}
          data-code-agent-menu={view === 'who' ? '' : undefined}
          aria-label={VIEW_NAME[view]}
          onMouseDown={stop}
          onClick={stop}
          onKeyDown={onMenuKeyDown}
          onPointerMove={() => {
            byKeys.current = false
          }}
          onInteractOutside={() => {
            leftOutside.current = true
          }}
          onCloseAutoFocus={(e) => {
            if (!leaveFocus.current) {
              // By keyboard, or pressed elsewhere: the menu's own way.
              if (byKeys.current || leftOutside.current) return
              e.preventDefault()
              quietFocus.current = true
              trigger.current?.focus({ preventScroll: true })
              quietFocus.current = false
              return
            }
            e.preventDefault()
            if (leaveFocus.current === 'field') onPicked()
            leaveFocus.current = null
          }}
        >
          {view !== 'who' && (
            <DropdownMenuItem
              data-who-back=""
              aria-label={`Back, ${VIEW_NAME[view]}`}
              className="mb-0.5 h-8 gap-1.5 pl-1 pr-2 font-medium"
              onSelect={(e) => {
                e.preventDefault()
                go('who')
              }}
            >
              <ChevronLeft aria-hidden className="!size-3.5" />
              {VIEW_NAME[view]}
            </DropdownMenuItem>
          )}
          {body}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Portalled too; it stops its own presses short of the composer. */}
      {creating && environment && (
        <EditEnvironmentDialog
          open
          onOpenChange={(next) => {
            if (!next) setCreating(false)
          }}
          environment={null}
          onSaved={(env) => environment.pick(env)}
        />
      )}
    </>
  )
}

/** No wider than the box, and never past its right edge. */
function menuPlace(button: HTMLElement | null): { width: number; alignOffset: number } {
  const box = button?.closest('[data-bot-chat-box]')?.getBoundingClientRect()
  if (!button || !box || !box.width) return { width: MENU_WIDTH_PX, alignOffset: 0 }
  const width = Math.min(MENU_WIDTH_PX, box.width)
  return { width, alignOffset: Math.min(0, box.right - width - button.getBoundingClientRect().left) }
}

const BUTTON = 'flex h-8 items-center whitespace-nowrap rounded-full text-[13px] @max-[273px]/chatinput:px-[5px]'
/** Its fill, never see-through: opened, it lies over the field's words. */
const CHIP = 'bg-[color-mix(in_srgb,hsl(var(--background)),hsl(var(--foreground))_var(--chip))]'
const CHEVRON = 'ml-1.5 @max-[422px]/chatinput:ml-1'

/** More characters than this in all, once set, rest closed. */
const OPEN_MAX_CHARS = 10
const restsClosed = (words: string) => [...words].length > OPEN_MAX_CHARS
/** In a narrow box, a longer name than this opens without its folder. */
const NARROW_NAME_MAX_CHARS = 14

/** Opening waits a moment (a pointer passing by), closing a longer one: a name just picked is read first. Its fill and the field's hint keep the same time. */
const OPENING = 'delay-[80ms]'
const CLOSING = 'delay-[350ms]'

/** The button's words: as wide as they are, or closed to nothing, and moving between the two. With little room the folder ends in "…" first. */
function Words({ name, folder, toChoose, closes, spread, live = false }: { name: string; folder: string | null; toChoose: boolean; closes: boolean; spread: boolean; live?: boolean }) {
  return (
    <span className={cn('grid min-w-0', live && ['transition-[grid-template-columns] duration-200 ease-out motion-reduce:transition-none', spread ? OPENING : CLOSING], closes && !spread ? 'grid-cols-[0fr]' : 'grid-cols-[1fr]')}>
      <span data-composer-who-words={live ? (closes && !spread ? 'closed' : 'open') : undefined} className="flex min-w-0 overflow-hidden">
        <span data-composer-who-name={live ? '' : undefined} className={cn('max-w-[calc(100cqw-180px)] shrink-0 truncate pl-1.5 @max-[422px]/chatinput:max-w-[calc(100cqw-130px)] @max-[273px]/chatinput:max-w-[calc(100cqw-108px)]', folder && toChoose && '@max-[422px]/chatinput:hidden')}>
          {name}
        </span>
        {folder && (
          <span
            data-composer-who-folder={live ? '' : undefined}
            className={cn(
              'min-w-0 truncate pl-1.5 text-foreground/60',
              !toChoose && ([...name].length > NARROW_NAME_MAX_CHARS ? '@max-[422px]/chatinput:hidden' : '@max-[273px]/chatinput:hidden'),
            )}
          >
            {folder}
          </span>
        )}
      </span>
    </span>
  )
}

function CodeMark() {
  return <Code aria-hidden className="size-4 shrink-0 text-muted-foreground" />
}

function Tick({ on }: { on: boolean }) {
  return <Check aria-hidden className={cn('size-3.5 shrink-0', on ? 'text-foreground' : 'invisible')} />
}

function Heading({ children }: { children: string }) {
  return <DropdownMenuLabel className="truncate px-2 pb-1 pt-1 text-xs font-medium text-muted-foreground">{children}</DropdownMenuLabel>
}

/** One line of the setup an open coding chat keeps. */
function KeptRow({ name, value }: { name: string; value: string }) {
  return (
    <DropdownMenuItem disabled className={cn(ROW, 'data-disabled:opacity-100')} data-code-kept={name.toLowerCase()}>
      <span className="min-w-0 flex-1">{name}</span>
      <span className="max-w-[150px] truncate">{value}</span>
    </DropdownMenuItem>
  )
}

/** The model's or the effort's list: the agent's own default first. */
function Choices({ kind, agentLabel, value, options, onPick }: { kind: 'model' | 'effort'; agentLabel: string; value: string | null; options: ReadonlyArray<{ id: string; label: string }>; onPick: (id: string | null) => void }) {
  return (
    <DropdownMenuRadioGroup data-code-model-menu={kind} value={value ?? DEFAULT_VALUE} onValueChange={(v) => onPick(v === DEFAULT_VALUE ? null : v)} aria-label={VIEW_NAME[kind]}>
      {[{ id: DEFAULT_VALUE, label: `${agentLabel}’s default` }, ...options].map((o) => (
        <DropdownMenuPrimitive.RadioItem key={o.id} value={o.id} data-code-model-option={o.id === DEFAULT_VALUE ? 'default' : o.id} className={ROW}>
          <span className="min-w-0 flex-1">
            <span className="block truncate">{o.label}</span>
            {o.id === DEFAULT_VALUE && <span className={SMALL}>Whatever {agentLabel} is set to</span>}
          </span>
          <Tick on={(value ?? DEFAULT_VALUE) === o.id} />
        </DropdownMenuPrimitive.RadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

// ── The room in the box ─────────────────────────────────────────────────────

/** Below these the field's hint is a shorter one (the box's outer width; the button's own steps are container queries on its inside, 18px less). */
const NARROW_BELOW_PX = 440
const TIGHT_BELOW_PX = 291
/** The inline field's own padding, both sides (`px-2`), and a pixel to spare. */
const FIELD_PADDING_PX = 17

let ruler: CanvasRenderingContext2D | null | undefined
/** A line's width in the field's font. Measured off the page, so a keystroke settles no layout; null where nothing can measure. */
function lineWidth(text: string, font: string): number | null {
  if (!font) return null
  ruler ??= document.createElement('canvas').getContext?.('2d') ?? null
  if (!ruler) return null
  ruler.font = font
  return ruler.measureText(text).width
}

/**
 * The box's room, watched (never read on a keystroke):
 *
 *   folded   in a narrow box, the words have reached the line's end: a short
 *            name closes too, before the box grows a line. (With more room
 *            the box grows and the button stays as it is.)
 *   fit      the longest of these hints that fits beside the button as it is.
 */
export function useComposerRoom({ on, value, box, field, button }: { on: boolean; value: string; box: RefObject<HTMLElement | null>; field: RefObject<HTMLElement | null>; button: RefObject<HTMLElement | null> }) {
  const [room, setRoom] = useState<{ box: number; line: number; font: string } | null>(null)
  const [folded, setFolded] = useState(false)
  // The button's width while its words show: what the field gets back when it unfolds.
  const wholeButton = useRef(0)
  const foldedRef = useRef(folded)
  useLayoutEffect(() => {
    foldedRef.current = folded
  })

  useLayoutEffect(() => {
    const [boxEl, fieldEl, buttonEl] = [box.current?.querySelector<HTMLElement>('[data-bot-chat-box]'), field.current, button.current]
    if (!on || !boxEl || !fieldEl || !buttonEl) return
    const textarea = fieldEl.querySelector('textarea')
    const read = () => {
      // Its size steps with the window's (md:), so read with the rest.
      const style = textarea ? getComputedStyle(textarea) : null
      const font = style ? `${style.fontWeight} ${style.fontSize} ${style.fontFamily}` : ''
      const width = buttonEl.offsetWidth
      if (!foldedRef.current) wholeButton.current = width
      // The line with the button whole: folding it never changes this, so the two never chase each other.
      const line = fieldEl.offsetWidth + width - wholeButton.current - FIELD_PADDING_PX
      const next = { box: boxEl.offsetWidth, line, font }
      setRoom((was) => (was && was.box === next.box && was.line === next.line && was.font === next.font ? was : next))
    }
    read()
    const watch = new ResizeObserver(read)
    for (const el of [boxEl, fieldEl, buttonEl]) watch.observe(el)
    return () => watch.disconnect()
    // `folded`: read again as it ends, for a button that is as wide either way.
  }, [on, box, field, button, folded])

  useLayoutEffect(() => {
    const width = on && room && room.box < NARROW_BELOW_PX && room.line > 0 && value ? lineWidth(value, room.font) : null
    setFolded(width !== null && (value.includes('\n') || width > room!.line))
  }, [on, value, room])

  const fit = useCallback(
    (hints: readonly [full: string, narrow: string, tight: string]): string => {
      if (!room?.box) return hints[0]
      const from = room.box < TIGHT_BELOW_PX ? 2 : room.box < NARROW_BELOW_PX ? 1 : 0
      return hints.slice(from).find((hint) => (lineWidth(hint, room.font) ?? 0) <= room.line) ?? hints[2]
    },
    [room],
  )
  return { folded, fit }
}
