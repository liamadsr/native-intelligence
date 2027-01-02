// A finished take as an edit, and a take placed into another video: pure, shared by the Studio's server (which builds
// the edit it files, server/recordings.ts) and the Mac app's page (which opens the same edit at Stop from the files on
// the computer, before the Studio has filed them: components/studio/record/provisional.ts).
import { EditorProjectSchema, defaultCaptions, defaultPresentation, neutralMotion, type EditorAsset, type EditorAudioTrack, type EditorClip, type EditorProject, type EditorTranscript, type PresenterTrack, type RecordedSource, type SlideDeck } from './contracts'
import { neutralMotionVisual } from './motion-contracts'
import { punchIn } from './punch'
import { recordIntoBeats, useTakeForBeat as takeForBeat, type PrompterMark } from './record-take'
import { clipsFromShots, recordedShotTimeline } from './shots'
import { scheduleProject } from './timeline'
import type { CameraSlot } from './storyboard'
import { coverGaps } from './camera-gaps'
import { cameraName, sourceOfSlot, type ExtraCameraSlot } from '../take-cameras'

/** A synced file once it is in the library. */
export type SyncedAsset = { asset: EditorAsset; offsetSeconds: number }
/** The take's media once imported. */
export type TakeMedia = { screen: EditorAsset; camera: SyncedAsset | null; microphone: SyncedAsset | null; systemAudio: SyncedAsset | null;
  /** Cameras B to D, each under its letter. */
  extraCameras?: (SyncedAsset & { slot: ExtraCameraSlot })[] }


const even = (n: number) => Math.max(64, Math.min(8192, Math.round(n / 2) * 2))
const shortId = () => globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)

/** A label for a take: "Recording · 12 Nov 2026, 09:41". */
export function takeTitle(at: Date): string {
  return `Recording · ${at.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}`
}

/** Focus changes in a trace, as recordedShotTimeline reads them: `trace.focus` [{t|ms, slides}] or focus actions. */
export function traceFocus(trace: EditorAsset['trace']): { ms: number; slides: boolean }[] {
  if (!trace) return []
  const raw = (trace as Record<string, unknown>).focus
  const out: { ms: number; slides: boolean }[] = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue
      const e = entry as Record<string, unknown>
      const ms = typeof e.ms === 'number' ? e.ms : typeof e.t === 'number' ? e.t : NaN
      if (Number.isFinite(ms)) out.push({ ms, slides: e.slides === true || e.focus === 'slides' })
    }
  }
  for (const action of trace.actions) {
    if (action.kind !== 'focus') continue
    const a = action as Record<string, unknown>
    out.push({ ms: action.t, slides: a.slides === true || a.focus === 'slides' })
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/** What the person did with a slide deck while recording, on the screen take's clock (ms since its first frame). */
export type SlideEvents = {
  /** The page on screen from each time on; the first is the page the take opened on (at 0). */
  changes: { ms: number; page: number }[]
  /** A press on the slide itself: the slides back on screen without a page change. */
  shows: number[]
  /** The person went back to their app without touching it (they left the Studio's page while presenting there). */
  hides: number[]
  /** Other presses on the floating control (its script, its buttons): a whole-display take sees them as clicks. */
  presses: number[]
  /**
   * What was on screen at the first frame, from the order of what was done before it (the countdown): the slides,
   * unless the person left for their app after their last press on the deck. Every event before the first frame is at
   * 0, so their order is lost there: this keeps it.
   */
  opensOn?: 'slides' | 'screen'
}

/** A deck presented in a take: the deck, its pages in order (images in the library), and what was done with it. */
export type TakeSlides = SlideEvents & { deckId: string; name: string; pages: EditorAsset[] }

/** How far around a press on the control a click is the control's, not the app's (the two clocks are measured apart). */
const PRESS_BEFORE_MS = 500
const PRESS_AFTER_MS = 1000

/** The times the person switched apps during the take (the trace's focus rows whose app changed), on the screen clock. */
function appSwitches(trace: EditorAsset['trace']): number[] {
  const raw = trace ? (trace as Record<string, unknown>).focus : null
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  let last: unknown
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const e = entry as Record<string, unknown>
    const ms = typeof e.t === 'number' ? e.t : typeof e.ms === 'number' ? e.ms : NaN
    const app = e.pid ?? e.bundleId ?? e.app
    if (index > 0 && app !== last && Number.isFinite(ms) && ms > 0) out.push(ms)
    last = app
  })
  return out
}

/**
 * The first cut by what was shown: the whole take as one clip, split where it moved between the slides and the app.
 * With slide events (a deck presented from the Record dialog or the floating control): a page change or a press on
 * the slide shows the slides; a click or typing in the app, switching apps or leaving the Studio's page shows the app.
 * Without them, the trace's focus rows marked `slides` (takes made before). With no deck every shot is the screen and
 * the take stays one clip, its webcam bubble on when there is a camera.
 */
export function firstCut(clip: EditorClip, screen: EditorAsset, options: { camera: boolean; slides: boolean; events?: SlideEvents | null }): EditorClip[] {
  const fps = screen.sourceFps!
  const durationMs = (screen.sourceFrames! / fps) * 1000
  const whole = [{ ...clip, view: { main: 'screen' as const, bubble: options.camera } }]
  if (!options.slides) return whole
  const actions = screen.trace?.actions ?? []
  const events = options.events
  if (!events) {
    const focus = traceFocus(screen.trace)
    if (!focus.length) return whole
    const shots = recordedShotTimeline({ focus, slideChanges: [], appInput: actions.filter((a) => a.kind === 'click').map((a) => a.t), durationMs })
    return shots.length > 1 ? clipsFromShots(clip, fps, shots, options.camera) : whole
  }
  const pressed = [...events.changes.map((c) => c.ms), ...events.shows, ...events.presses]
  const appInput = actions
    .filter((a) => a.kind === 'click' || a.kind === 'type')
    .map((a) => a.t)
    .filter((t) => !pressed.some((p) => t >= p - PRESS_BEFORE_MS && t <= p + PRESS_AFTER_MS))
  // What opens the take is said once, at 0; everything else counts from after the first frame.
  const after = (ms: number) => ms > 0
  const focus = [
    { ms: 0, slides: events.opensOn !== 'screen' },
    ...appSwitches(screen.trace).map((ms) => ({ ms, slides: false })),
    ...events.shows.filter(after).map((ms) => ({ ms, slides: true })),
    ...events.hides.filter(after).map((ms) => ({ ms, slides: false })),
  ]
  const shots = recordedShotTimeline({ focus, slideChanges: events.changes.map((c) => c.ms).filter(after), appInput: appInput.filter(after), durationMs })
  return shots.length > 1 || shots[0]?.main === 'slides' ? clipsFromShots(clip, fps, shots, options.camera) : whole
}

/**
 * A take's deck as the edit keeps it, with its events cleaned: inside the take, in order, on pages the deck has, the
 * opening page at 0. Null when the deck has no page the take can show.
 */
export function takeDeck(slides: TakeSlides, screen: EditorAsset, durationMs: number): { deck: SlideDeck; pages: EditorAsset[]; events: SlideEvents } | null {
  const pages = slides.pages.filter((page) => page.kind === 'image').slice(0, 500)
  if (!pages.length || pages.length !== slides.pages.length || !/^[a-f0-9]{64}$/.test(slides.deckId)) return null
  const at = (ms: number) => Math.max(0, Math.min(durationMs, Math.round(ms)))
  const times = (list: number[]) => list.filter(Number.isFinite).map(at).sort((a, b) => a - b).slice(0, 20_000)
  const changes = slides.changes
    .filter((c) => Number.isFinite(c.ms) && Number.isInteger(c.page) && c.page >= 0 && c.page < pages.length)
    .map((c) => ({ ms: at(c.ms), page: c.page }))
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 19_999)
  if (!changes.length || changes[0]!.ms > 0) changes.unshift({ ms: 0, page: 0 })
  const events: SlideEvents = { changes, shows: times(slides.shows), hides: times(slides.hides), presses: times(slides.presses), ...(slides.opensOn === 'screen' ? { opensOn: 'screen' as const } : {}) }
  const deck: SlideDeck = { id: slides.deckId, name: (slides.name || 'Slides').slice(0, 250), pageAssetIds: pages.map((p) => p.id), screenAssetId: screen.id, changes }
  return { deck, pages, events }
}

/** The camera as the presenter bubble (bottom right), synced to the screen take's clock. */
export function syncedPresenter(project: EditorProject, screen: EditorAsset, camera: SyncedAsset): PresenterTrack | null {
  const asset = camera.asset
  if (asset.kind !== 'video' || !asset.sourceFps || !asset.sourceFrames) return null
  const fps = project.output.fps
  const total = Math.round((screen.sourceFrames! / screen.sourceFps!) * fps)
  const start = Math.max(0, Math.round(camera.offsetSeconds * fps))
  // The master segment cannot run past the camera's own frames (in project frames).
  const frames = Math.min(total - start, Math.floor((asset.sourceFrames / asset.sourceFps) * fps))
  if (frames < 1) return null
  const side = Math.min(project.output.width * 0.22, project.output.height * 0.28)
  const width = side / project.output.width
  const height = side / project.output.height
  return {
    id: `presenter-${shortId()}`,
    assetId: asset.id,
    audio: { muted: true, gain: 1 },
    segments: [{
      id: `presenter-segment-${shortId()}`,
      startFrame: start,
      endFrame: start + frames,
      sourceStartFrame: 0,
      visual: { ...structuredClone(neutralMotionVisual), rect: { x: 1 - width - 0.04, y: 1 - height - 0.04, width, height } },
      tracks: [],
    }],
    sync: { screenAssetId: screen.id, offsetSeconds: camera.offsetSeconds },
  }
}

/** The label that marks an audio segment as following a screen take's clock: `sync:<screen asset>@<offset s>`. */
export const syncLabel = (screenAssetId: string, offsetSeconds: number) => `sync:${screenAssetId}@${Math.round(offsetSeconds * 1000) / 1000}`
const SYNC_LABEL = /^sync:([a-zA-Z0-9_-]{1,100})@(-?\d+(?:\.\d+)?)$/

/** Read a sync label back. */
export function parseSyncLabel(label: string | undefined): { screenAssetId: string; offsetSeconds: number } | null {
  const match = label ? SYNC_LABEL.exec(label) : null
  return match ? { screenAssetId: match[1]!, offsetSeconds: Number(match[2]) } : null
}

/**
 * The pieces of a synced audio file under every clip of its screen take, on the timeline: each clip's source time,
 * moved by the offset (audio time = screen time - offset), clamped to the audio's length. Clips played faster than
 * real time get no piece (sped-up typing is silent).
 */
export function syncedAudioSegments(project: EditorProject, screenAssetId: string, audio: EditorAsset, offsetSeconds: number): EditorAudioTrack['segments'] {
  const fps = project.output.fps
  const length = audio.durationSeconds ?? 0
  const label = syncLabel(screenAssetId, offsetSeconds)
  const out: EditorAudioTrack['segments'] = []
  for (const s of scheduleProject(project)) {
    if (s.asset.id !== screenAssetId || s.clip.playbackRate !== 1 || !s.asset.sourceFps) continue
    const from = s.clip.trimStartSourceFrame / s.asset.sourceFps - offsetSeconds
    const to = s.clip.trimEndSourceFrame / s.asset.sourceFps - offsetSeconds
    const start = Math.max(0, from)
    const end = Math.min(length, to)
    if (end - start < 1 / fps) continue
    out.push({
      id: `sync-${shortId()}`,
      assetId: audio.id,
      startFrame: s.startFrame + Math.round((start - from) * fps),
      trimStartSeconds: Math.round(start * 1e6) / 1e6,
      trimEndSeconds: Math.round(end * 1e6) / 1e6,
      label,
    })
  }
  return out
}

/**
 * Rebuild every synced audio piece from the clips it follows. Run after anything that moves clips around (a
 * punch-in, a take into beats): the narration lands under its picture again. Other segments are left alone.
 */
export function resyncAudio(project: EditorProject): EditorProject {
  let changed = false
  const audioTracks = project.audioTracks.map((track) => {
    const synced = new Map<string, { assetId: string; screenAssetId: string; offsetSeconds: number }>()
    for (const segment of track.segments) {
      const sync = parseSyncLabel(segment.label)
      if (sync) synced.set(`${segment.assetId}|${segment.label}`, { assetId: segment.assetId, ...sync })
    }
    if (!synced.size) return track
    changed = true
    const kept = track.segments.filter((segment) => !parseSyncLabel(segment.label))
    const rebuilt = [...synced.values()].flatMap(({ assetId, screenAssetId, offsetSeconds }) => {
      const asset = project.assets.find((a) => a.id === assetId)
      return asset && asset.kind === 'audio' ? syncedAudioSegments(project, screenAssetId, asset, offsetSeconds) : []
    })
    return { ...track, segments: [...kept, ...rebuilt].sort((a, b) => a.startFrame - b.startFrame) }
  })
  return changed ? { ...project, audioTracks } : project
}

/** A voiceover track that follows the screen take. */
function syncedTrack(project: EditorProject, name: string, screen: EditorAsset, audio: SyncedAsset): EditorAudioTrack | null {
  if (audio.asset.kind !== 'audio') return null
  const segments = syncedAudioSegments(project, screen.id, audio.asset, audio.offsetSeconds)
  return segments.length ? { id: `track-${shortId()}`, name, role: 'voiceover', gain: 1, muted: false, segments } : null
}

/** The asset that carries the take's voice: the microphone when it was recorded, else the screen file if it has sound. */
export function voiceAsset(media: TakeMedia): SyncedAsset | null {
  if (media.microphone?.asset.hasAudio) return media.microphone
  if (media.screen.hasAudio) return { asset: media.screen, offsetSeconds: 0 }
  return null
}

/** Words on the screen clock moved onto the voice file's own clock, kept inside it. */
export function wordsOnVoiceClock(words: { text: string; startMs: number; endMs: number }[], voice: SyncedAsset): { text: string; startMs: number; endMs: number }[] {
  const shift = voice.offsetSeconds * 1000
  const length = (voice.asset.durationSeconds ?? 0) * 1000
  let last = 0
  return words.flatMap((w) => {
    const startMs = Math.max(last, Math.round(w.startMs - shift))
    const endMs = Math.min(length, Math.round(w.endMs - shift))
    if (endMs <= 0 || startMs >= length) return []
    last = startMs
    return [{ text: w.text, startMs, endMs: Math.max(startMs, endMs) }]
  })
}

/** An extra camera of a take as a source of its edit, on the screen take's clock; null when it is not a picture. */
function cameraSource(screen: EditorAsset, slot: ExtraCameraSlot, camera: SyncedAsset): RecordedSource | null {
  if (camera.asset.kind !== 'video' || !camera.asset.sourceFps || !camera.asset.sourceFrames) return null
  return { id: `src-camera-${slot.toLowerCase()}`, kind: 'camera', name: cameraName(slot), assetId: camera.asset.id, sync: { screenAssetId: screen.id, offsetSeconds: camera.offsetSeconds } }
}

/** The edit a finished take opens as (or the take that is placed into another video), with the deck it presented. */
export function buildTakeProject(input: { id: string; title: string; media: TakeMedia; transcript?: EditorTranscript | null; slides?: TakeSlides | null }): EditorProject {
  const { screen, camera, microphone, systemAudio } = input.media
  if (screen.kind !== 'video' || !screen.sourceFps || !screen.sourceFrames || !screen.width || !screen.height) throw new Error('The screen recording could not be read as a video.')
  const fps = Math.max(1, Math.min(60, Math.round(screen.sourceFps)))
  const whole: EditorClip = {
    id: `clip-${shortId()}`,
    assetId: screen.id,
    trimStartSourceFrame: 0,
    trimEndSourceFrame: screen.sourceFrames,
    audio: { muted: !screen.hasAudio, gain: 1 },
    holdEndFrames: 0,
    zooms: [],
    motion: neutralMotion(),
    playbackRate: 1,
    dismissedActionIndices: [],
  }
  let project: EditorProject = {
    schemaVersion: 4,
    id: input.id,
    title: input.title.slice(0, 250),
    output: { width: even(screen.width), height: even(screen.height), fps },
    assets: [screen],
    clips: [whole],
    presentation: structuredClone(defaultPresentation),
    // With a trace the editor draws its own cursor where the real one was hidden.
    cursor: screen.trace && screen.sourceCursorHidden ? { style: 'glass', size: 18, clickFeedback: true } : { style: 'none', size: 18, clickFeedback: false },
    audioTracks: [],
    presenterTrack: null,
    transcripts: [],
    captions: structuredClone(defaultCaptions),
    captionCorrections: {},
    voiceoverDraft: { text: '', targetClipIds: [] },
  }
  const presenter = camera ? syncedPresenter(project, screen, camera) : null
  if (presenter && camera) project = { ...project, assets: [...project.assets, camera.asset], presenterTrack: presenter }
  const extras = (input.media.extraCameras ?? []).flatMap((extra) => {
    const source = cameraSource(screen, extra.slot, extra)
    return source ? [{ source, asset: extra.asset }] : []
  })
  if (extras.length) project = { ...project, assets: [...project.assets, ...extras.map((extra) => extra.asset).filter((asset) => !project.assets.some((a) => a.id === asset.id))], sources: extras.map((extra) => extra.source) }
  const presented = input.slides ? takeDeck(input.slides, screen, (screen.sourceFrames / screen.sourceFps) * 1000) : null
  // A page is named by its picture's bytes, so two pages that look the same (two blank slides) are one asset, listed once.
  if (presented) {
    const known = new Set(project.assets.map((a) => a.id))
    project = { ...project, assets: [...project.assets, ...presented.pages.filter((p) => !known.has(p.id) && !!known.add(p.id))], slideDeck: presented.deck }
  }
  project = { ...project, clips: firstCut(whole, screen, { camera: !!presenter, slides: !!project.slideDeck, events: presented?.events }) }
  // Several cameras: the video opens on camera A, and the person chooses between them from there.
  if (presenter && extras.length && !project.slideDeck) project = { ...project, clips: project.clips.map((clip) => ({ ...clip, view: { main: 'camera' as const, bubble: false } })) }
  project = coverGaps(project)
  for (const [name, audio] of [['Microphone', microphone], ['Screen sound', systemAudio]] as const) {
    if (!audio) continue
    const track = syncedTrack(project, name, screen, audio)
    if (!track) continue
    project = { ...project, assets: project.assets.some((a) => a.id === audio.asset.id) ? project.assets : [...project.assets, audio.asset], audioTracks: [...project.audioTracks, track] }
  }
  if (input.transcript && project.assets.some((a) => a.id === input.transcript!.assetId)) project = { ...project, transcripts: [input.transcript] }
  return EditorProjectSchema.parse(project)
}

/**
 * A track of a take that reached the Studio after the take was made a video (its import failed and the computer sent
 * it again): the camera as the bubble (when the video has none), an extra camera (`slot`) as a source, or the microphone or the screen's sound as a track
 * that follows the take's screen. A video that has it already (by asset) is answered as it is. Pure; null when the
 * video no longer shows the take's screen (nothing to follow).
 */
export function attachTakeTrack(project: EditorProject, screenAssetId: string, role: 'camera' | 'microphone' | 'systemAudio', asset: EditorAsset, offsetSeconds: number, slot?: ExtraCameraSlot): EditorProject | null {
  if (project.assets.some((a) => a.id === asset.id)) return project
  const screen = project.assets.find((a) => a.id === screenAssetId)
  if (!screen || screen.kind !== 'video') return null
  if (role === 'camera' && slot) {
    const source = cameraSource(screen, slot, { asset, offsetSeconds })
    const sources = project.sources ?? []
    if (!source || sources.length >= 8) return null
    const assets = [...project.assets, asset]
    // The same camera of another take of this video: this take is one more stretch of it.
    const same = sourceOfSlot(sources, slot, [])
    if (same) {
      if (same.sync.screenAssetId === screenAssetId || same.takes?.some((take) => take.screenAssetId === screenAssetId)) return null
      return EditorProjectSchema.parse({ ...project, assets, sources: sources.map((s) => (s.id === same.id ? { ...s, takes: [...(s.takes ?? []), { screenAssetId, assetId: asset.id, offsetSeconds }] } : s)) })
    }
    let id = source.id
    for (let n = 2; sources.some((s) => s.id === id); n++) id = `${source.id}-${n}`
    return EditorProjectSchema.parse({ ...project, assets, sources: [...sources, { ...source, id }] })
  }
  if (role === 'camera') {
    if (project.presenterTrack) return null
    const presenter = syncedPresenter(project, screen, { asset, offsetSeconds })
    return presenter ? EditorProjectSchema.parse({ ...project, assets: [...project.assets, asset], presenterTrack: presenter }) : null
  }
  const track = syncedTrack(project, role === 'microphone' ? 'Microphone' : 'Screen sound', screen, { asset, offsetSeconds })
  return track && project.audioTracks.length < 16 ? EditorProjectSchema.parse({ ...project, assets: [...project.assets, asset], audioTracks: [...project.audioTracks, track] }) : null
}

/** The take's synced audio tracks carried into a video it was placed in (punchIn and recordIntoBeats leave them out). */
function carryTakeAudio(placed: EditorProject, take: EditorProject): EditorProject {
  let audioTracks = placed.audioTracks
  for (const track of take.audioTracks) {
    const synced = track.segments.filter((segment) => parseSyncLabel(segment.label))
    if (!synced.length) continue
    const home = audioTracks.find((t) => t.role === 'voiceover' && t.name === track.name)
    if (home) audioTracks = audioTracks.map((t) => (t.id === home.id ? { ...t, segments: [...t.segments, ...synced] } : t))
    else if (audioTracks.length < 16) audioTracks = [...audioTracks, { ...track, id: audioTracks.some((t) => t.id === track.id) ? `track-${shortId()}` : track.id, segments: synced }]
  }
  const assets = [...placed.assets, ...take.assets.filter((a) => !placed.assets.some((b) => b.id === a.id))]
  return { ...placed, assets, audioTracks }
}

export type Placement =
  | { kind: 'punch'; fromFrame: number; toFrame: number }
  | { kind: 'beats'; beatIds: string[]; marks: PrompterMark[]; extraCameraSlots: CameraSlot[] }
  | { kind: 'use-take'; beatId: string }

/** Put a take into a video: a punch-in, a recording into beats, or a beat switched back to this take. */
export function placeTake(target: EditorProject, take: EditorProject, placement: Placement, info: { sessionId: string; at: string; screenAssetId: string }): EditorProject {
  let placed: EditorProject
  if (placement.kind === 'punch') placed = punchIn(target, take, placement.fromFrame, placement.toFrame)
  else if (placement.kind === 'beats') placed = recordIntoBeats(target, take, placement.beatIds, { ...info, marks: placement.marks, extraCameraSlots: placement.extraCameraSlots })
  else placed = takeForBeat(target, take, placement.beatId, info.sessionId)
  return EditorProjectSchema.parse(resyncAudio(carryTakeAudio(coverGaps(placed, placed.clips.filter((clip) => clip.assetId === info.screenAssetId).map((clip) => clip.id)), take)))
}
