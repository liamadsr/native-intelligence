'use client'

/**
 * Settings, by itself in the window (the master design file, "Settings by
 * itself"): its own plain panel at the left with seven groups, one of them on
 * screen at a time. The app's own columns stay hidden. Over the app while it is open (../(dashboard)/settings-overlay.tsx),
 * or as a page of its own (./layout.tsx). Under 1000px the panel shows icons
 * only; under 700px the groups are a list, as on the iPhone.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { useMeetingAgentOn } from '@/hooks/use-meeting-agent-on'
import { mediaMatches, subscribeMedia } from '@/lib/media-query'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { AppToaster } from '@/components/toast/app-toaster'
import { onOpenAppPage } from '@/lib/navigation-events'
import { findSettings, placeOf, settingsAreas, settingsSubPath, shownAreas, type SettingsArea, type SettingsHit } from './settings-areas'
import { SettingsShellContext, type SettingsShellValue } from './settings-context'

export { useSettingsClose, useSettingsNavigate } from './settings-context'

/** Under this the panel is icons only, and the search field is in the middle. */
const ICONS_QUERY = '(max-width: 999px)'
const subscribeIcons = (onChange: () => void) => subscribeMedia(ICONS_QUERY, onChange)
const isIcons = () => mediaMatches(ICONS_QUERY)
/** Under this the groups are a list, with no panel (the iPhone's). */
const NARROW_QUERY = '(max-width: 699px)'
const subscribeNarrow = (onChange: () => void) => subscribeMedia(NARROW_QUERY, onChange)
const isNarrow = () => mediaMatches(NARROW_QUERY)
const serverNo = () => false

/** How long a setting opened from the search stays lit. */
const LIT_MS = 2000
/** How long to wait for its page to load. */
const LIGHT_WAIT_MS = 5000

function useIsLocalhost() {
  const [local, setLocal] = useState(false)
  useEffect(() => {
    const h = window.location.hostname
    setLocal(h === 'localhost' || h === '127.0.0.1')
  }, [])
  return local
}

/** A group's icon: in its section's color, or the agent's orb. */
export function AreaIcon({ area, size }: { area: SettingsArea; size: number }) {
  if (area.id === 'agent') return <AgentOrb state="resting" size={size} />
  return <area.icon aria-hidden data-nav-icon="" data-fill={area.fill} style={{ width: size, height: size }} />
}

/** The row a setting's name is in, on the page in `root`. */
function findSettingRow(root: HTMLElement, name: string): HTMLElement | null {
  const want = name.toLowerCase()
  const named = [...root.querySelectorAll<HTMLElement>('.st-body :is(.st-l, label, h2, h3, p)')].find((el) => el.textContent?.trim().toLowerCase() === want)
  return named?.closest<HTMLElement>('.st-row, .st-sec') ?? named ?? null
}

export function SettingsShell({
  children,
  isOverlay,
  activeSubPath,
  onNavigate,
  onClose,
}: {
  children: ReactNode
  /** Over the app, in a dialog. */
  isOverlay?: boolean
  /** The page shown, in the overlay ("recording", ""). */
  activeSubPath?: string
  /** Goes to another page inside the overlay. */
  onNavigate?: (href: string) => void
  onClose?: () => void
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { name } = useAssistantName()
  const meetings = useMeetingAgentOn()
  const local = useIsLocalhost()
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, serverNo)
  const icons = useSyncExternalStore(subscribeIcons, isIcons, serverNo)
  const areas = useMemo(() => shownAreas(settingsAreas(name), { meetings, local }), [name, meetings, local])

  const subPath = isOverlay ? settingsSubPath(activeSubPath ?? '') : settingsSubPath(pathname ?? '')
  const place = useMemo(() => placeOf(areas, subPath), [areas, subPath])
  const [lastAreaId, setLastAreaId] = useState<string | null>(null)
  if (place && place.area.id !== lastAreaId) setLastAreaId(place.area.id)
  const lastArea = areas.find((a) => a.id === lastAreaId) ?? null
  const current = place?.area ?? lastArea

  // The search: what is typed in the panel's field, or the field in the middle where the panel has no room for it.
  const [query, setQuery] = useState('')
  const [findOpen, setFindOpen] = useState(false)
  const finding = findOpen || query.trim() !== ''
  const stopFinding = useCallback(() => {
    setQuery('')
    setFindOpen(false)
  }, [])
  const hits = useMemo(() => findSettings(areas, query), [areas, query])
  const [at, setAt] = useState(0)
  const picked = Math.max(0, Math.min(at, hits.length - 1))
  // A phone starts at the list of groups, unless a page was asked for.
  const [listOpen, setListOpen] = useState(subPath === '')
  const showList = narrow && listOpen && !finding

  const [values] = useState(() => new Map<string, unknown>())
  const page = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)

  const go = useCallback(
    (href: string) => {
      stopFinding()
      setListOpen(false)
      if (isOverlay && onNavigate) onNavigate(href)
      else router.push(href)
    },
    [isOverlay, onNavigate, router, stopFinding],
  )

  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = 0
  }, [subPath, finding, showList])

  // Escape leaves the search first. In the capture phase on the window: the
  // dialog around Settings hears it on the document, and would close it all.
  useEffect(() => {
    if (!finding) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      stopFinding()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [finding, stopFinding])

  // The setting picked in the search: lit once its page is there.
  const [light, setLight] = useState<{ name: string; subPath: string } | null>(null)
  useEffect(() => {
    if (!light || light.subPath !== subPath || finding) return
    let row: HTMLElement | null = null
    let off: ReturnType<typeof setTimeout> | undefined
    const root = page.current
    if (!root) return
    const giveUp = setTimeout(() => setLight(null), LIGHT_WAIT_MS)
    const look = () => {
      row = findSettingRow(root, light.name)
      if (!row) return
      watch.disconnect()
      clearTimeout(giveUp)
      row.setAttribute('data-lit', '')
      row.scrollIntoView?.({ block: 'center' })
      off = setTimeout(() => setLight(null), LIT_MS)
    }
    const watch = new MutationObserver(look)
    watch.observe(root, { childList: true, subtree: true })
    look()
    return () => {
      watch.disconnect()
      clearTimeout(giveUp)
      clearTimeout(off)
      row?.removeAttribute('data-lit')
    }
  }, [light, subPath, finding])

  const pick = (hit: SettingsHit) => {
    setLight(hit.light ? { name: hit.light, subPath: settingsSubPath(hit.href) } : null)
    go(hit.href)
  }

  const onAreaKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    const links = [...(nav.current?.querySelectorAll<HTMLElement>('a') ?? [])]
    const at = links.indexOf(e.target as HTMLElement)
    if (at < 0) return
    e.preventDefault()
    const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length
    links[next].focus()
    go(areas[next].href)
  }

  const value = useMemo<SettingsShellValue>(
    () => ({
      isOverlay: !!isOverlay,
      closeOverlay: onClose ?? (() => {}),
      onNavigate: isOverlay && onNavigate ? go : null,
      areas,
      place,
      lastArea,
      values,
    }),
    [isOverlay, onClose, onNavigate, go, areas, place, lastArea, values],
  )

  const field = (big: boolean) => (
    <FindField
      big={big}
      query={query}
      hits={hits}
      picked={picked}
      onQuery={(q) => {
        setQuery(q)
        setAt(0)
      }}
      onMove={setAt}
      onPick={pick}
    />
  )
  const findButton = (
    <button type="button" className="st-round" aria-label="Find a setting" title="Find a setting" aria-pressed={finding} onClick={() => (finding ? stopFinding() : setFindOpen(true))}>
      <Search aria-hidden />
    </button>
  )

  return (
    <SettingsShellContext.Provider value={value}>
      <div data-settings="" className={isOverlay ? 'st-main h-full' : 'st-main h-dvh'}>
        {!narrow && (
          <aside className="st-panel" data-settings-panel="">
            {/* The window's own buttons are over this, in the desktop app. */}
            <div className="st-panel-top" data-tauri-drag-region />
            <p className="st-panel-title">Settings</p>
            {icons ? findButton : field(false)}
            <nav ref={nav} aria-label="Settings" onKeyDown={onAreaKey}>
              <ul className="st-areas">
                {areas.map((area) => (
                  <li key={area.id}>
                    <AreaLink area={area} current={!finding && area.id === current?.id} onGo={go} />
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
        )}

        <div className="st-side">
          <header className="st-head" data-tauri-drag-region>
            {narrow && !showList && (
              <button
                type="button"
                className="st-back st-to-list"
                onClick={() => {
                  stopFinding()
                  setListOpen(true)
                }}
              >
                <ChevronLeft aria-hidden />
                Settings
              </button>
            )}
            <div className="st-exit">
              {narrow && findButton}
              {isOverlay ? (
                <button type="button" className="st-round" aria-label="Close settings" title="Close, Esc" onClick={onClose}>
                  <X aria-hidden />
                </button>
              ) : (
                <Link href="/account" className="st-round" aria-label="Close settings" title="Close">
                  <X aria-hidden />
                </Link>
              )}
            </div>
          </header>

          <div ref={page} className="st-page" data-settings-scroll="">
            {finding && (
              <div className="st-col" data-settings-find="">
                {(icons || narrow) && field(true)}
                <FindHits query={query} hits={hits} picked={picked} onMove={setAt} onPick={pick} />
              </div>
            )}
            {showList && <AreaList areas={areas} onGo={go} />}
            {/* Kept while the search is open: what was typed on the page is still there after it. */}
            <div hidden={finding || showList}>{children}</div>
          </div>
        </div>

        {/* Settings as a page of its own has no dashboard around it to show the pop-ups or open their pages. */}
        {!isOverlay && <StandaloneToasts />}
      </div>
    </SettingsShellContext.Provider>
  )
}

function AreaLink({ area, current, onGo }: { area: SettingsArea; current: boolean; onGo: (href: string) => void }) {
  return (
    <Link
      href={area.href}
      data-section={area.section}
      data-settings-area={area.id}
      aria-current={current ? 'page' : undefined}
      title={area.label}
      className="st-area"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        onGo(area.href)
      }}
    >
      <AreaIcon area={area} size={20} />
      <span>{area.label}</span>
    </Link>
  )
}

/** The groups as a list, on a narrow window. */
function AreaList({ areas, onGo }: { areas: SettingsArea[]; onGo: (href: string) => void }) {
  return (
    <div className="st-col" data-settings-list="">
      <h1 className="st-h1">Settings</h1>
      <nav aria-label="Settings" className="st-rows mt-6">
        {areas.map((area) => (
          <button key={area.id} type="button" className="st-into" data-section={area.section} onClick={() => onGo(area.href)}>
            <AreaIcon area={area} size={22} />
            <span className="n">{area.label}</span>
            <ChevronRight aria-hidden />
          </button>
        ))}
      </nav>
    </div>
  )
}

/** Find a setting: in the panel, or `big` in the middle, where it takes the keys as it opens. */
function FindField({
  big,
  query,
  hits,
  picked,
  onQuery,
  onMove,
  onPick,
}: {
  big: boolean
  query: string
  hits: SettingsHit[]
  picked: number
  onQuery: (query: string) => void
  onMove: (at: number) => void
  onPick: (hit: SettingsHit) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (big) input.current?.focus()
  }, [big])

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || hits.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      onMove((picked + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      onPick(hits[picked])
    }
  }

  return (
    <label className={big ? 'st-search is-big' : 'st-search'}>
      <Search aria-hidden />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Find a setting"
        aria-expanded={hits.length > 0}
        aria-controls="st-hits"
        aria-activedescendant={hits.length > 0 ? `st-hit-${picked}` : undefined}
        autoComplete="off"
        placeholder="Find a setting"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKey}
      />
      {query && (
        <button
          type="button"
          className="st-ib"
          aria-label="Clear"
          onClick={() => {
            onQuery('')
            input.current?.focus()
          }}
        >
          <X aria-hidden />
        </button>
      )}
    </label>
  )
}

function FindHits({ query, hits, picked, onMove, onPick }: { query: string; hits: SettingsHit[]; picked: number; onMove: (at: number) => void; onPick: (hit: SettingsHit) => void }) {
  return (
    <>
      <div id="st-hits" role="listbox" aria-label="Settings that match" className="st-rows mt-5">
        {hits.map((hit, i) => (
          <button key={hit.key} id={`st-hit-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === picked} className="st-into" onMouseMove={() => onMove(i)} onClick={() => onPick(hit)}>
            <span className="n">
              {hit.label}
              <small>{hit.where}</small>
            </span>
            <ChevronRight aria-hidden />
          </button>
        ))}
      </div>
      {query.trim() && hits.length === 0 && (
        <p className="st-foot" role="status">
          No setting matches “{query.trim()}”.
        </p>
      )}
    </>
  )
}

function StandaloneToasts() {
  const router = useRouter()
  useEffect(() => onOpenAppPage((path) => router.push(path)), [router])
  return <AppToaster topBar={false} />
}
