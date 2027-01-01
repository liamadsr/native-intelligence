'use client'

/**
 * The Studio recording control (desktop: src-tauri/src/commands/studio_recorder.rs
 * studio_recorder_show_control loads {origin}/hud/studio-recorder?session=<id>
 * into the transparent, always-on-top, content-protected `studio-recorder`
 * window, so it never shows in the recording). A pill: the recording dot and
 * time, the microphone's level, Stop, and Cancel (a second click confirms:
 * it deletes the take). Drag it anywhere by its body.
 *
 * With a script, a checklist or a slide deck for the take, and a desktop build that can grow the control
 * (studio_recorder_control_size), the pill opens into panels under it: the script (pasted markdown drawn as such),
 * following the speaker from the words heard live (`studio-recorder://live-words`), and the checklist, in one; the deck
 * to present (Back, Next, a press on the slide: components/studio/prompter) in another, so both show at once, each
 * folding on its own. The panels are the same content-protected window, so they are never
 * in the recording either: the take's edit shows the deck's own pages where it was presented. Each press here goes
 * to the Studio page, timed (`studio-prompter://slide`). Resize it from its corner; the button beside Cancel folds
 * it back to the pill. The content comes from the Studio page (lib/studio/prompter/channel.ts).
 *
 * Before a take with a countdown it shows the count (opened with the count's own id, then sent to the take's), and while
 * several cameras record, a row of them (cameras.tsx).
 *
 * It only talks to the desktop: `studio-recorder://status` for the time and
 * level, `studio-recorder://stopped` to go away when the take ends from the
 * Studio page, `studio-recorder://error` to say the capture stopped. Stop
 * here is the same studio_recorder_stop the Studio page calls; the page
 * learns the result from `studio-recorder://stopped`.
 *
 * Development: ?session=dev&simulate=1 plays a made-up take through the panel (dev-harness.ts; not in production builds);
 * &slides=1 adds a made-up deck to present.
 */
import { useHudTheme } from '@/lib/hud-theme'
import { StudioRecorderError, studioRecorder } from '@/lib/tauri-bridge'
import { askForContent, dropHandoff, readHandoff, sayHello, sendSlidePress, type PrompterHandoff } from '@/lib/studio/prompter/channel'
import { hear, NOTHING_HEARD, type Heard, type LiveWordsEvent } from '@/lib/studio/prompter/live-words'
import { PrompterPanel } from '@/components/studio/prompter/PrompterPanel'
import { SlidesPresenter } from '@/components/studio/prompter/SlidesPresenter'
import { pressCount, readControlCameras, watchCount, type ControlCamera, type ControlCount } from '@/components/studio/record/count-control'
import type { BringBack, Dropped } from '@/components/studio/record/types'
import { CAMERAS_SIZE, CamerasRow, COUNT_SIZE, CountFace, LOST_HEIGHT, LostBox } from './cameras'
import { useCallback, useEffect, useRef, useState } from 'react'

type Phase = 'recording' | 'confirm-cancel' | 'finishing' | 'failed'

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(h > 0 ? 2 : 1, '0')
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}

const PAGE_CSS = `
html, body { height: 100%; min-height: 0 !important; background: transparent !important; color-scheme: normal !important; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; -webkit-user-select: none; user-select: none; }
nextjs-portal { display: none !important; }
@keyframes studio-rec-pulse { 0%, 100% { opacity: 1 } 50% { opacity: .35 } }
`

/** The pill's size, and the panel's first size (then the person's, remembered on this computer): taller with both
 *  the slides and the script, each in its own panel. */
const PILL = { width: 300, height: 56 }
const PANEL_DEFAULT = { width: 420, height: 480 }
const PANEL_BOTH = { width: 440, height: 820 }
const PANEL_KEY = 'ni:studio:prompter-panel-size'
const panelKey = (both: boolean) => (both ? `${PANEL_KEY}-both` : PANEL_KEY)
/** Set while the count holds the window grown (this window only). */
const GROWN_KEY = 'ni:studio:control-grown'
/** Which of the two panels the person folded (remembered on this computer). */
const FOLDED_KEY = 'ni:studio:prompter-folded'
type Folded = { slides: boolean; script: boolean }
/** How often an open panel is fitted to its display again (one unplugged or rearranged). */
const REFIT_MS = 5000

function readPanelSize(both: boolean): { width: number; height: number } {
  try {
    const v = JSON.parse(localStorage.getItem(panelKey(both)) ?? 'null') as { width?: unknown; height?: unknown } | null
    if (v && typeof v.width === 'number' && typeof v.height === 'number') return { width: v.width, height: v.height }
  } catch { /* a preference only */ }
  return both ? PANEL_BOTH : PANEL_DEFAULT
}

function readFolded(): Folded {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? 'null') as Partial<Folded> | null
    return { slides: v?.slides === true, script: v?.script === true }
  } catch { return { slides: false, script: false } }
}

export default function StudioRecorderControlPage() {
  useHudTheme()
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [simulate, setSimulate] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [phase, setPhase] = useState<Phase>('recording')
  const [message, setMessage] = useState<string | null>(null)
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The prompter: the take's content, the words heard, and whether the control is grown into its panel.
  const [content, setContent] = useState<PrompterHandoff | null>(null)
  const [heard, setHeard] = useState<Heard>(NOTHING_HEARD)
  const [panel, setPanel] = useState<'closed' | 'open' | 'unavailable'>('closed')
  const size = useRef(PANEL_DEFAULT)
  // The deck: the page up here (this window presents it). With a script too, each has its own panel, either folded.
  const [slidePage, setSlidePage] = useState<number | null>(null)
  const [folded, setFolded] = useState<Folded>({ slides: false, script: false })
  useEffect(() => { setFolded(readFolded()) }, [])
  const fold = useCallback((which: keyof Folded) => setFolded((f) => {
    const next = { ...f, [which]: !f[which] }
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify(next)) } catch { /* a preference only */ }
    return next
  }), [])

  useEffect(() => {
    document.title = 'Recording'
    const params = new URLSearchParams(window.location.search)
    setSessionId(params.get('session'))
    setSimulate(params.get('simulate') === '1')
  }, [])

  // The count this window was opened for, and the cameras of a take with several.
  const [count, setCount] = useState<ControlCount | null>(null)
  const [cameras, setCameras] = useState<ControlCamera[]>([])
  const [pictures, setPictures] = useState<Record<string, string>>({})
  useEffect(() => { if (sessionId && !simulate) return watchCount(sessionId, setCount) }, [sessionId, simulate])
  useEffect(() => {
    if (!sessionId || simulate || count) return
    const several = readControlCameras()
    if (several.length < 2) return
    setCameras(several)
    return studioRecorder.onPreviews((event) => { if (event.sessionId === sessionId) setPictures((p) => ({ ...p, ...event.pictures })) })
  }, [sessionId, simulate, count])
  // A camera or the microphone that went away: a box each until it is back.
  const [away, setAway] = useState<Dropped[]>([])
  useEffect(() => {
    if (!sessionId || simulate || count) return
    return studioRecorder.onSource?.((event) => {
      if (event.sessionId !== sessionId) return
      const role = event.role as Dropped['role']
      setAway((list) => [...list.filter((d) => d.role !== role), ...(event.state === 'lost' ? [{ role, ...(event.name ? { name: event.name } : {}), atMs: event.atMs ?? 0, rejoins: true as const }] : [])])
    })
  }, [sessionId, simulate, count])
  const ask = useCallback(async (role: Dropped['role'], action: BringBack) => (await studioRecorder.source(sessionId!, role, action)).live, [sessionId])
  const several = cameras.length > 1
  // What stands under the pill: the boxes, then the row of cameras.
  const under = (several ? CAMERAS_SIZE.height - PILL.height : 0) + away.length * LOST_HEIGHT
  const wasUnder = useRef(0)
  const counted = count?.cameras.length ?? null
  // The window is as big as what it shows: the count, else the pill with the cameras under it (an open panel sizes itself).
  useEffect(() => {
    if (!sessionId || simulate || panel !== 'closed') return
    // The count leaves the window grown: the take's page (the same window, another address) folds it back to the pill.
    const grown = sessionStorage.getItem(GROWN_KEY) === '1'
    const want = counted !== null ? COUNT_SIZE(counted) : under ? { width: CAMERAS_SIZE.width, height: PILL.height + under } : grown || wasUnder.current ? PILL : null
    wasUnder.current = under
    if (counted !== null) sessionStorage.setItem(GROWN_KEY, '1'); else sessionStorage.removeItem(GROWN_KEY)
    if (want) void studioRecorder.controlSize(want.width, want.height).catch(() => { /* an older build keeps the pill */ })
  }, [sessionId, simulate, panel, counted, under])

  const slides = content?.slides ?? null
  const hasScript = !!content && (content.lines.length > 0 || content.items.length > 0)
  const hasContent = hasScript || !!slides
  const both = !!slides && hasScript
  // The page the deck opens on is the Studio page's (a reload of this window carries on); then this window's own.
  useEffect(() => { if (slides && slidePage === null) setSlidePage(slides.page) }, [slides, slidePage])
  const page = slidePage ?? slides?.page ?? 0
  const goSlide = useCallback((next: number) => {
    setSlidePage(next)
    if (sessionId && !simulate) sendSlidePress({ sessionId, kind: 'go', page: next, at: Date.now() })
  }, [sessionId, simulate])
  const showSlides = useCallback(() => {
    if (sessionId && !simulate) sendSlidePress({ sessionId, kind: 'show', at: Date.now() })
  }, [sessionId, simulate])
  // Any press in this window: a whole-display take sees it as a click, which must not count as one in the app.
  const pressed = useCallback(() => {
    if (slides && sessionId && !simulate) sendSlidePress({ sessionId, kind: 'press', at: Date.now() })
  }, [slides, sessionId, simulate])

  /** Grow into the panel (or fold back): an older desktop build can't, and keeps the pill. */
  const openPanel = useCallback(async (open: boolean) => {
    if (simulate) { setPanel(open ? 'open' : 'closed'); return }
    try {
      if (open) size.current = readPanelSize(both)
      await studioRecorder.controlSize(open ? size.current.width : under ? CAMERAS_SIZE.width : PILL.width, open ? size.current.height : PILL.height + under)
      setPanel(open ? 'open' : 'closed')
    } catch {
      setPanel(open ? 'unavailable' : 'closed')
    }
  }, [simulate, both, under])

  // The script or the deck arrived after the panel opened with the other: the size for both.
  const sizedFor = useRef(both)
  useEffect(() => {
    if (sizedFor.current === both) return
    sizedFor.current = both
    if (panel === 'open') void openPanel(true)
  }, [both, panel, openPanel])

  // The content: the copy the Studio page left for this take, then the page's own answer (and any later change).
  useEffect(() => {
    if (!sessionId || simulate) return
    const left = readHandoff(sessionId)
    if (left) setContent(left)
    let got = !!left
    const off = askForContent(sessionId, (handoff) => { got = true; setContent(handoff) })
    // The page may not be listening yet at the very start: ask again a few times.
    let tries = 0
    const again = setInterval(() => {
      if (got || ++tries > 10) { clearInterval(again); return }
      const stored = readHandoff(sessionId)
      if (stored) { got = true; setContent(stored); return }
      sayHello(sessionId)
    }, 1500)
    return () => { off(); clearInterval(again) }
  }, [sessionId, simulate])

  // Opened on its own the first time there is something to show.
  const autoOpened = useRef(false)
  useEffect(() => {
    if (!hasContent || autoOpened.current) return
    autoOpened.current = true
    void openPanel(true)
  }, [hasContent, openPanel])

  // An open panel stays on its display (one unplugged or rearranged).
  useEffect(() => {
    if (panel !== 'open' || simulate) return
    const t = setInterval(() => { void studioRecorder.controlSize(size.current.width, size.current.height).catch(() => {}) }, REFIT_MS)
    return () => clearInterval(t)
  }, [panel, simulate])

  // Development: a made-up take (the production build has no such branch).
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' && simulate) {
      let stop = () => {}
      void import('./dev-harness').then(({ DEMO, DEMO_SLIDES, playTake, devHarnessAllowed }) => {
        if (!devHarnessAllowed()) return
        // ?slides=1 adds a deck to present.
        setContent(new URLSearchParams(location.search).get('slides') === '1' ? { ...DEMO, slides: DEMO_SLIDES } : DEMO)
        stop = playTake((event) => setHeard((h) => hear(h, event)), setElapsedMs)
      })
      return () => stop()
    }
  }, [simulate])

  useEffect(() => {
    if (!sessionId || simulate) return
    const offStatus = studioRecorder.onStatus((status) => {
      if (status.sessionId !== sessionId) return
      setElapsedMs(status.elapsedMs)
      // Ease the meter down so it reads as a level, not a flicker.
      setLevel((prev) => Math.max(status.levels?.mic ?? 0, prev * 0.6))
    })
    const offWords = studioRecorder.onLiveWords((event: LiveWordsEvent) => {
      if (event.sessionId === sessionId) setHeard((h) => hear(h, event))
    })
    const offStopped = studioRecorder.onStopped((event) => {
      if (event.sessionId !== sessionId) return
      dropHandoff(sessionId)
      void studioRecorder.hideControl().catch(() => {})
    })
    const offError = studioRecorder.onError((event) => {
      if (event.sessionId && event.sessionId !== sessionId) return
      if (event.fatal) {
        setMessage(event.message || 'The recording stopped.')
        setPhase('failed')
      }
    })
    return () => {
      offStatus()
      offWords()
      offStopped()
      offError()
    }
  }, [sessionId, simulate])

  useEffect(() => () => {
    if (confirmTimer.current) clearTimeout(confirmTimer.current)
  }, [])

  const stop = useCallback(async () => {
    if (!sessionId || phase === 'finishing') return
    setPhase('finishing')
    if (simulate) return
    try {
      await studioRecorder.stop(sessionId)
      dropHandoff(sessionId)
      void studioRecorder.hideControl().catch(() => {})
    } catch (e) {
      if (e instanceof StudioRecorderError && e.code === 'not-found') {
        void studioRecorder.hideControl().catch(() => {})
        return
      }
      setMessage(e instanceof Error ? e.message : 'The take could not be saved.')
      setPhase('failed')
    }
  }, [sessionId, phase, simulate])

  const cancel = useCallback(async () => {
    if (!sessionId || phase === 'finishing') return
    if (phase !== 'confirm-cancel') {
      setPhase('confirm-cancel')
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => setPhase((p) => (p === 'confirm-cancel' ? 'recording' : p)), 3000)
      return
    }
    setPhase('finishing')
    if (simulate) return
    await studioRecorder.cancel(sessionId).catch(() => {})
    dropHandoff(sessionId)
    void studioRecorder.hideControl().catch(() => {})
  }, [sessionId, phase, simulate])

  // The panel's corner: drag to resize (the app clamps it and keeps it on screen).
  const resize = useRef<{ x: number; y: number; w: number; h: number; frame: number } | null>(null)
  const onResizeDown = (e: React.PointerEvent) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    resize.current = { x: e.screenX, y: e.screenY, w: size.current.width, h: size.current.height, frame: 0 }
  }
  const onResizeMove = (e: React.PointerEvent) => {
    const r = resize.current
    if (!r || r.frame) return
    const want = { width: r.w + e.screenX - r.x, height: r.h + e.screenY - r.y }
    r.frame = requestAnimationFrame(async () => {
      try { if (!simulate) size.current = await studioRecorder.controlSize(want.width, want.height) } catch { /* stays as it was */ }
      if (resize.current) resize.current.frame = 0
    })
  }
  const onResizeUp = () => {
    resize.current = null
    try { localStorage.setItem(panelKey(both), JSON.stringify(size.current)) } catch { /* a preference only */ }
  }

  const finishing = phase === 'finishing'
  const meter = Math.min(1, Math.max(0, level))
  const open = panel === 'open' && hasContent

  const pill = (
    <div
      data-tauri-drag-region
      className="flex h-full w-full items-center gap-3 rounded-full border border-black/10 bg-white/90 pl-4 pr-1.5 text-neutral-900 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/90 dark:text-neutral-100"
    >
      <span
        data-tauri-drag-region
        aria-hidden
        className="size-2.5 shrink-0 rounded-full bg-red-500"
        style={{ animation: phase === 'recording' || phase === 'confirm-cancel' ? 'studio-rec-pulse 1.4s ease-in-out infinite' : undefined }}
      />
      {phase === 'failed' ? (
        <span data-tauri-drag-region className="min-w-0 flex-1 truncate text-xs text-red-600 dark:text-red-400" title={message ?? undefined}>
          {message}
        </span>
      ) : (
        <>
          <span data-tauri-drag-region className="w-14 shrink-0 font-mono text-sm tabular-nums" aria-label="Recording time">
            {finishing ? 'Saving' : clock(elapsedMs)}
          </span>
          <span
            data-tauri-drag-region
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
            role="meter"
            aria-label="Microphone level"
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={Number(meter.toFixed(2))}
          >
            <span
              className="block h-full rounded-full bg-emerald-500 transition-[width] duration-150 ease-out"
              style={{ width: `${Math.round(meter * 100)}%` }}
            />
          </span>
        </>
      )}
      {hasContent && panel !== 'unavailable' ? (
        <button
          type="button"
          onClick={() => void openPanel(!open)}
          className="h-8 shrink-0 rounded-full px-2 text-xs font-medium text-neutral-600 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/10"
          aria-label={`${open ? 'Hide' : 'Show'} the ${both ? 'slides and script' : slides ? 'slides' : 'script and checklist'}`}
          aria-expanded={open}
        >
          {open ? 'Hide' : both ? 'Show' : slides ? 'Slides' : content?.lines.length ? 'Script' : 'List'}
        </button>
      ) : null}
      <button
        type="button"
        onClick={cancel}
        disabled={finishing}
        className="h-8 shrink-0 rounded-full px-2.5 text-xs font-medium text-neutral-600 hover:bg-black/5 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"
        aria-label={phase === 'confirm-cancel' ? 'Confirm: delete this take' : 'Cancel the take'}
      >
        {phase === 'confirm-cancel' ? 'Delete?' : 'Cancel'}
      </button>
      <button
        type="button"
        onClick={stop}
        disabled={finishing || !sessionId}
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-red-500 px-3.5 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-60"
        aria-label="Stop recording"
      >
        <span aria-hidden className="size-2.5 rounded-[2px] bg-white" />
        {phase === 'failed' ? 'Save' : 'Stop'}
      </button>
    </div>
  )

  // Each panel's own card. With both, each folds on its own (the open one takes the room); alone, the pill hides it.
  const extras = <>{away.map((d) => <LostBox key={d.role} lost={d} ask={ask} />)}{several ? <CamerasRow cameras={cameras} pictures={pictures} all={!away.some((d) => d.role !== 'microphone')} /> : null}</>
  const card = 'flex min-h-0 flex-col rounded-2xl border border-black/10 bg-white/95 p-3 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/95'
  const scriptName = content?.lines.length ? 'script' : 'checklist'
  const foldButton = (which: keyof Folded, label: string) => (
    <button type="button" onClick={() => fold(which)} aria-expanded={!folded[which]}
      aria-label={`${folded[which] ? 'Show' : 'Hide'} the ${label}`}
      className="-my-1 h-6 shrink-0 rounded px-1.5 text-[11px] font-medium text-neutral-500 hover:bg-black/5 dark:text-neutral-400 dark:hover:bg-white/10">
      {folded[which] ? 'Show' : 'Hide'}
    </button>
  )
  const slidesFolded = both && folded.slides, scriptFolded = both && folded.script
  const slidesSize = !both ? 'flex-1' : slidesFolded ? 'shrink-0' : scriptFolded ? 'flex-1' : 'shrink-0 basis-[44%]'
  const scriptSize = scriptFolded ? 'shrink-0' : 'flex-1'

  if (count) return <><style>{PAGE_CSS}</style><CountFace count={count} press={(kind) => pressCount({ sessionId: count.sessionId, kind })} /></>

  return (
    <div className="contents" onPointerDownCapture={pressed}>
      <style>{PAGE_CSS}</style>
      {open && content ? (
        <div className="flex h-screen w-screen flex-col gap-1.5 p-1">
          <div className="h-12 shrink-0">{pill}</div>
          {extras}
          <div className="relative flex min-h-0 flex-1 flex-col gap-1.5" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
            {slides ? (
              <section aria-label="Slides panel" className={`${card} ${slidesSize}`}>
                <SlidesPresenter name={slides.name} pages={slides.pages} page={page} go={goSlide} show={showSlides} variant="hud"
                  compact={slidesFolded} aside={both ? foldButton('slides', 'slides') : null} className="min-h-0 flex-1" />
              </section>
            ) : null}
            {hasScript ? (
              <section aria-label={scriptName === 'script' ? 'Script panel' : 'Checklist panel'} className={`${card} ${scriptSize}`}>
                {scriptFolded ? (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                    <span className="flex-1 uppercase tracking-wide">{scriptName === 'script' ? 'Script' : 'Checklist'}</span>
                    {foldButton('script', scriptName)}
                  </div>
                ) : null}
                {/* Folded, it stays mounted (hidden): following and the checks carry on. */}
                <PrompterPanel lines={content.lines} items={content.items} heard={heard} following={content.following} variant="hud"
                  aside={both ? foldButton('script', scriptName) : null} className={scriptFolded ? 'hidden' : 'min-h-0 flex-1'} />
              </section>
            ) : null}
            <span
              role="separator"
              aria-label="Resize"
              onPointerDown={onResizeDown}
              onPointerMove={onResizeMove}
              onPointerUp={onResizeUp}
              onPointerCancel={onResizeUp}
              className="absolute bottom-0.5 right-0.5 size-4 cursor-nwse-resize rounded-br-2xl"
              style={{ background: 'linear-gradient(135deg, transparent 50%, rgba(127,127,127,.45) 50%, rgba(127,127,127,.45) 60%, transparent 60%, transparent 70%, rgba(127,127,127,.45) 70%, rgba(127,127,127,.45) 80%, transparent 80%)' }}
            />
          </div>
        </div>
      ) : under ? (
        <div className="flex h-screen w-screen flex-col gap-1.5 p-1">
          <div className="h-12 shrink-0">{pill}</div>
          {extras}
        </div>
      ) : (
        <div className="flex h-screen w-screen items-center justify-center p-1">{pill}</div>
      )}
    </div>
  )
}
