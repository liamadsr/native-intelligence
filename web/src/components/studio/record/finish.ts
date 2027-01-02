// After Stop: every file of the take goes into storage (the browser uploads its own bytes; the Mac app uploads
// through the native side), then the Studio is told what the take is (POST /recordings) and answers once the take
// is a video, or with its progress while the worker still imports the files (then GET /recordings/<id> is polled).
// A browser take is uploaded while it records (live.ts): at Stop only its last pieces are left to send.
//
// The Studio finishes a recording on its own once its imports are done, so nobody has to wait on it: the dialog may
// stop following it (`isAlive`), and GET /recordings says later where it stands. A take whose window closed before
// it was finished is offered back (listSavedTakes) and made a video from what reached the Studio (recoverSavedTake).
import type { EditorProject } from '@/lib/studio/engine/contracts'
import { request } from '../ui/client'
import { STUDIO_API } from '../studio-env'
import { EXTRA_CAMERA_ROLES, isExtraCamera, slotOfRole } from '@/lib/studio/take-cameras'
import { trackLabel } from './media'
import type { FinishedTake, Recorder, TakeFile, TakeRole } from './types'
import { checkWorkspace, WorkspaceMovedError } from './workspace-pin'

/** Where a take goes once it is a video: a new video, a punch-in, or storyboard beats of an open video. */
export type TakePlacement =
  | { kind: 'new' }
  | { kind: 'punch'; projectId: string; fromFrame: number; toFrame: number }
  | { kind: 'beats'; projectId: string; beatIds: string[]; marks: { ms: number; beat?: number; retake?: number }[]; extraCameraSlots?: ('B' | 'C' | 'D')[] }

/** What the server answers about a recording. */
export type RecordingView = {
  id: string
  status: 'processing' | 'done' | 'failed'
  progress: number
  step: string
  projectId?: string
  placed?: 'new' | 'punch' | 'beats'
  screenAssetId?: string
  voiceAssetId?: string
  note?: string
  error?: string
}
export type RecordingAnswer = { recording: RecordingView; project?: EditorProject; projectDigest?: string }

/**
 * One file's upload, for the "Finishing…" list. `live`: it went up while it recorded, so only its last seconds are
 * left (its fraction starts near 1). `bytes`: the file's size.
 */
export type UploadProgress = { role: TakeRole; label: string; fraction: number; done: boolean; bytes: number; live: boolean;
  /** A camera's device, by name. */
  device?: string
  /** It could not be saved: why. Its bytes are still where it was recorded. */
  failed?: string
  /** Its device dropped out for good: how far it got, in seconds. */
  upTo?: number }

/** What to do about the files that were not saved: send one again, or make the video without them. */
export type SavingChoice = { retry: TakeRole } | 'without'

/** How far a file got when its device never came back; undefined when it is there to the end. */
function endedAt(take: FinishedTake, file: TakeFile): number | undefined {
  const last = file.gaps?.at(-1), length = file.durationSeconds ?? take.durationSeconds - file.offsetSeconds
  if (last && length - last[1] < 1 && last[1] - last[0] >= 1) return Math.round(last[0] + file.offsetSeconds)
  return file.role !== 'screen' && take.durationSeconds - (length + file.offsetSeconds) > 1 ? Math.round(length + file.offsetSeconds) : undefined
}

/** Upload order: the voice first (small, and what the transcript needs), the screen, then the cameras. */
const ORDER: TakeRole[] = ['microphone', 'screen', 'system-audio', 'camera', ...EXTRA_CAMERA_ROLES]

/** The files of a take in upload order, empty ones left out. */
export function uploadOrder(files: TakeFile[]): TakeFile[] {
  return [...files].filter((file) => file.bytes > 0).sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role))
}

/** The body of POST /recordings for a take whose files are uploaded under `keys`. */
export function recordingRequest(take: FinishedTake, keys: Partial<Record<TakeRole, string>>, placement: TakePlacement, title?: string) {
  const file = (role: TakeRole) => take.files.find((f) => f.role === role)
  const screen = file('screen')
  if (!screen || !keys.screen) throw new Error('The screen recording was not uploaded.')
  // A track uploaded while it recorded says how many pieces it is: all of them must be on the Studio before it is queued.
  const pieces = (f: TakeFile) => ({
    ...(f.uploadKey && f.pieces ? { pieces: f.pieces, ...(f.partial ? { partial: true as const } : {}) } : {}),
    // The most the track is conformed to (a screen judged by its moving frames is never made faster than this).
    ...(f.frameRate && Number.isFinite(f.frameRate) && f.frameRate > 0 && f.frameRate <= 240 ? { frameRate: f.frameRate } : {}),
    // The Mac app's hash of the file as it wrote it: the Studio refuses a copy that does not match it.
    ...(f.sha256 && /^[a-f0-9]{64}$/.test(f.sha256) ? { sha256: f.sha256 } : {}),
  })
  const synced = (role: TakeRole) => {
    const f = file(role)
    const key = keys[role]
    return f && key ? { uploadKey: key, name: f.name, offsetSeconds: Math.round(f.offsetSeconds * 1000) / 1000, ...pieces(f), ...(f.gaps?.length ? { gaps: f.gaps } : {}) } : undefined
  }
  const camera = synced('camera')
  const extras = Object.fromEntries(EXTRA_CAMERA_ROLES.flatMap((role) => { const extra = synced(role); return extra ? [[role, { ...extra, slot: file(role)!.slot ?? slotOfRole(role) }]] : [] }))
  const microphone = synced('microphone')
  const systemAudio = synced('system-audio')
  // Files the person chose not to wait for: named, so each can go in when it is sent.
  const left = uploadOrder(take.files).filter((f) => f.role !== 'screen' && !keys[f.role]).map((f) => ({ role: f.role === 'system-audio' ? 'systemAudio' : f.role, name: f.name, offsetSeconds: Math.round(f.offsetSeconds * 1000) / 1000,
    ...(f.gaps?.length ? { gaps: f.gaps } : {}), ...(isExtraCamera(f.role) ? { slot: f.slot ?? slotOfRole(f.role) } : {}) }))
  return {
    ...(title ? { title } : {}),
    recorder: take.kind,
    screen: { uploadKey: keys.screen, name: screen.name, ...pieces(screen) },
    ...(camera ? { camera } : {}),
    ...extras,
    ...(microphone ? { microphone } : {}),
    ...(systemAudio ? { systemAudio } : {}),
    ...(left.length ? { left } : {}),
    ...(take.trace ? { trace: take.trace } : {}),
    sourceCursorHidden: take.sourceCursorHidden,
    ...(take.transcript?.words.length ? { transcript: { words: take.transcript.words.slice(0, 40_000) } } : {}),
    durationSeconds: Math.max(0, take.durationSeconds),
    // The deck by its id (the Studio reads its pages from the library), and what was done with it.
    ...(take.slides ? { slides: { deckId: take.slides.deckId, changes: take.slides.changes, shows: take.slides.shows, hides: take.slides.hides, presses: take.slides.presses, ...(take.slides.opensOn ? { opensOn: take.slides.opensOn } : {}) } } : {}),
    ...(placement.kind === 'punch' ? { punch: { projectId: placement.projectId, fromFrame: placement.fromFrame, toFrame: placement.toFrame } } : {}),
    ...(placement.kind === 'beats'
      ? { beats: { projectId: placement.projectId, beatIds: placement.beatIds, marks: placement.marks, ...(placement.extraCameraSlots ? { extraCameraSlots: placement.extraCameraSlots } : {}) } }
      : {}),
  }
}

/**
 * Upload every file of a take, each on its own; answers the upload keys by role. Progress is reported per file. One that
 * fails waits while the others go up, then `ask` says what to do about it (nobody to ask: it throws, and the next try
 * sends only what is not saved yet). The screen is the exception: without it there is no video.
 */
export async function uploadTake(recorder: Recorder, take: FinishedTake, onProgress: (files: UploadProgress[]) => void, ask?: (failed: UploadProgress[]) => Promise<SavingChoice>): Promise<Partial<Record<TakeRole, string>>> {
  checkWorkspace()
  const files = uploadOrder(take.files)
  const state: UploadProgress[] = files.map((file) => ({ role: file.role, label: trackLabel(file.role, file.slot), ...(file.device ? { device: file.device } : {}), ...(endedAt(take, file) !== undefined ? { upTo: endedAt(take, file) } : {}), fraction: 0, done: false, bytes: file.bytes, live: !!file.uploadKey }))
  const report = () => onProgress(state.map((item) => ({ ...item })))
  report()
  const keys: Partial<Record<TakeRole, string>> = {}
  const causes = new Map<TakeRole, unknown>()
  const send = async (index: number) => {
    const file = files[index]!
    causes.delete(file.role)
    state[index] = { ...state[index]!, failed: undefined }
    try {
      keys[file.role] = file.savedKey ?? (await recorder.upload(take, file, (fraction) => {
        state[index] = { ...state[index]!, fraction: Math.max(0, Math.min(1, fraction)) }
        report()
      }))
      state[index] = { ...state[index]!, fraction: 1, done: true }
    } catch (cause) {
      if (cause instanceof WorkspaceMovedError) throw cause
      causes.set(file.role, cause)
      state[index] = { ...state[index]!, failed: (cause instanceof Error ? cause.message : String(cause)).replace(/\.$/, '') }
    }
    report()
  }
  for (const index of files.keys()) await send(index)
  while (causes.size) {
    if (!ask || causes.has('screen')) {
      // Kept for the next try. Once everything is in, nothing is kept: a later try starts afresh.
      for (const file of files) file.savedKey = keys[file.role]
      const first = state.find((item) => item.failed)!
      throw first.role === 'screen' ? causes.get('screen') : new Error(`${first.label} was not saved: ${first.failed}`)
    }
    const choice = await ask(state.filter((item) => item.failed))
    if (choice === 'without') break
    const index = files.findIndex((file) => file.role === choice.retry)
    if (index >= 0 && causes.has(choice.retry)) await send(index)
  }
  for (const file of files) delete file.savedKey
  return keys
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Tell the Studio about an uploaded take and follow it until it is a video (or failed). */
export async function submitTake(body: ReturnType<typeof recordingRequest> & { projectId?: string }, onProgress: (view: RecordingView) => void, isAlive: () => boolean = () => true): Promise<RecordingAnswer> {
  checkWorkspace()
  return follow(await request<RecordingAnswer>(`${STUDIO_API}/recordings?wait=1`, body), onProgress, isAlive)
}

/**
 * Make a take that stopped before it was finished into a new video, from the pieces that reached the Studio, and
 * follow it as submitTake does.
 */
export async function recoverSavedTake(id: string, onProgress: (view: RecordingView) => void, isAlive: () => boolean = () => true, projectId?: string, sha256?: Record<string, string>): Promise<RecordingAnswer> {
  // A track the Mac app sent whole after the Studio stopped taking its pieces is bound to the take on the Studio
  // (POST /live-takes/:id/whole, desktop.ts sendAll): the Studio uses it in place of its pieces. `sha256`: the Mac's
  // hash of each file on this computer: a track the Studio holds less of is then lost, and sent again whole.
  return follow(await request<RecordingAnswer>(`${STUDIO_API}/live-takes/${encodeURIComponent(id)}/recover?wait=1`, { ...(projectId ? { projectId } : {}), ...(sha256 && Object.keys(sha256).length ? { sha256 } : {}) }), onProgress, isAlive)
}

/** The person's recordings of the last day, newest first; those still being prepared say how far along they are. */
export async function recentRecordings(): Promise<RecordingView[]> {
  return (await request<{ recordings: RecordingView[] }>(`${STUDIO_API}/recordings`)).recordings
}

/** Poll a recording until it is a video (or failed), or until `isAlive` says nobody is watching any more. */
async function follow(first: RecordingAnswer, onProgress: (view: RecordingView) => void, isAlive: () => boolean): Promise<RecordingAnswer> {
  let answer = first
  let failures = 0
  for (;;) {
    onProgress(answer.recording)
    if (answer.recording.status === 'done') return answer
    if (answer.recording.status === 'failed') throw new Error(answer.recording.error || 'The recording could not be put together.')
    if (!isAlive()) return answer
    await sleep(1500)
    try {
      answer = await request<RecordingAnswer>(`${STUDIO_API}/recordings/${encodeURIComponent(answer.recording.id)}`)
      failures = 0
    } catch (error) {
      // A dropped connection is not the end of the take: keep asking for a while.
      if (++failures > 20) throw error
    }
  }
}
