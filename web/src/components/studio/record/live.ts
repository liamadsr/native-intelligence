// A take uploaded while it records. Each MediaRecorder hands over a chunk every second; a track gathers them into
// pieces of about PIECE_SECONDS (or PIECE_TARGET_BYTES, whichever comes first) and sends each one to storage as soon as
// it is cut, one after the other, through a link the Studio signs for that piece (POST /live-takes/:id/pieces). So a
// crash or a closed window loses only the last few seconds, and Stop has only the last piece left to send.
//
// Joined in order, the pieces are byte for byte what the recorder wrote: WebM from Chromium, fragmented MP4 from
// WebKit or from the Mac app's recorder. The Mac app's pieces are byte ranges of its files (FileRange): their bytes
// never come into the page, the app sends each one from its disk (desktop.ts gives the track `send` and `plan`).
// A piece stays on this device until storage has it; while the connection is down the pieces wait and go up
// when it is back. When the Studio cannot take the recording at all (an older server, too many recordings at once),
// every piece stays here and the take uploads after Stop, as it always did. When it refuses the rest of a take (no
// space left, the take was finished elsewhere), what reached it is kept and the recording stops.
//
// No UI here. The server's side is src/lib/studio/server/live-takes.ts.
import { checkWorkspace } from './workspace-pin'
import { STUDIO_API } from '../studio-env'
import { isExtraCamera, slotOfRole, type ExtraCameraRole, type ExtraCameraSlot } from '@/lib/studio/take-cameras'
import { trackLabel } from './media'
import type { LiveTrackState, LiveTrackStatus, TakeRole } from './types'

/** About how long a piece is: what a crash can lose, at most, beyond what is still going up. */
export const PIECE_SECONDS = 4
/** A piece is cut early once it holds this much (a sharp screen at 12 Mbit/s makes about 6 MB in 4 s). */
export const PIECE_TARGET_BYTES = 8 * 1024 ** 2
/**
 * The least a piece but the last may hold (the Studio refuses less). A silent microphone makes about 2 KB in four
 * seconds: a piece is not cut below this however long it took to gather; the last piece, at Stop, may be any size.
 */
export const PIECE_MIN_BYTES = 1024
/** The longest piece the Studio takes. */
export const PIECE_MAX_BYTES = 16 * 1024 ** 2
/** After Stop, how long the last pieces may keep failing before the take is handed back to be tried again. */
export const GIVE_UP_AFTER_STOP_MS = 120_000

/** A stretch of a file the Mac app holds, by its place in the file: its bytes stay on the computer. */
export type FileRange = { offset: number; size: number }
/** What a piece is made of: bytes here (the browser's recorder) or a stretch of a file on the computer. */
export type PieceBody = Blob | FileRange
const isBlob = (body: PieceBody): body is Blob => typeof (body as Blob).slice === 'function'

/** The server's name for a role. */
export type ServerRole = 'screen' | 'camera' | ExtraCameraRole | 'microphone' | 'systemAudio'
export const serverRole = (role: TakeRole): ServerRole => (role === 'system-audio' ? 'systemAudio' : role)

/** What the Studio (or storage) answered when it did not take a request. Status 0: no answer at all. */
export class LiveError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
    this.name = 'LiveError'
  }
  /** Worth trying again: no answer, a timeout, too many at once, the server's own failure, or someone else's write first. */
  get transient(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500 || this.code === 'BUSY'
  }
}

/** The calls a live take makes. Tests pass their own. */
export type LiveApi = {
  get<T>(path: string): Promise<T>
  post<T>(path: string, body: unknown): Promise<T>
  remove(path: string): Promise<void>
  put(url: string, headers: Record<string, string>, body: Blob): Promise<void>
}

async function answer<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown; code?: unknown }
  if (!response.ok) throw new LiveError(typeof data.error === 'string' ? data.error : `The Studio answered ${response.status}.`, response.status, typeof data.code === 'string' ? data.code : undefined)
  return data as T
}

const unreachable = () => new LiveError('The Studio could not be reached.', 0)
/** How long a call to the Studio, and one piece's upload, may take before it counts as a dropped connection. */
const CALL_MS = 20_000
const PUT_MS = 120_000

/** The live take's calls over fetch: the app's own session, JSON in and out; a piece straight to its signed link. */
export const fetchApi: LiveApi = {
  async get<T>(path: string) {
    checkWorkspace()
    const response = await fetch(path, { signal: AbortSignal.timeout(CALL_MS) }).catch(() => null)
    if (!response) throw unreachable()
    return answer<T>(response)
  },
  async post<T>(path: string, body: unknown) {
    checkWorkspace()
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_MS) }).catch(() => null)
    if (!response) throw unreachable()
    return answer<T>(response)
  },
  async remove(path) {
    checkWorkspace()
    const response = await fetch(path, { method: 'DELETE', signal: AbortSignal.timeout(CALL_MS) }).catch(() => null)
    if (!response) throw unreachable()
    await answer(response)
  },
  async put(url, headers, body) {
    checkWorkspace()
    const response = await fetch(url, { method: 'PUT', headers, body, signal: AbortSignal.timeout(PUT_MS) }).catch(() => null)
    if (!response) throw unreachable()
    await response.arrayBuffer().catch(() => undefined)
    // A link that expired or a part storage dropped: sign it again and send it again. Only "too large" is final.
    if (!response.ok) throw new LiveError(`The upload answered ${response.status}.`, response.status === 413 ? 413 : 503)
  },
}

/**
 * Pieces of at most `max` bytes from a run of chunks, in order: the chunks are joined, and a run longer than `max` is
 * cut into equal pieces (never a small tail, which the Studio would refuse as a piece but the last). Chunks that are
 * stretches of a file must follow on from each other. Pure.
 */
export function piecesOf(chunks: Blob[], max?: number): Blob[]
export function piecesOf(chunks: FileRange[], max?: number): FileRange[]
export function piecesOf(chunks: PieceBody[], max?: number): PieceBody[]
export function piecesOf(chunks: PieceBody[], max = PIECE_MAX_BYTES): PieceBody[] {
  if (!chunks.length) return []
  if (chunks.every(isBlob)) {
    const joined = new Blob(chunks)
    return equalParts(joined.size, max).map(([at, end]) => joined.slice(at, end))
  }
  const ranges = chunks as FileRange[]
  for (let i = 1; i < ranges.length; i++) {
    if (isBlob(ranges[i]!) || ranges[i]!.offset !== ranges[i - 1]!.offset + ranges[i - 1]!.size) throw new Error('The recording’s segments do not follow on from each other.')
  }
  const start = ranges[0]!.offset
  return equalParts(ranges.reduce((n, r) => n + r.size, 0), max).map(([at, end]) => ({ offset: start + at, size: end - at }))
}

/** `[start, end)` of each of the equal parts, at most `max` long, that `total` bytes are cut into. Pure. */
function equalParts(total: number, max: number): [number, number][] {
  if (!total) return []
  const count = Math.ceil(total / max)
  const size = Math.ceil(total / count)
  const out: [number, number][] = []
  for (let at = 0; at < total; at += size) out.push([at, Math.min(total, at + size)])
  return out
}

const sizeOf = (body: PieceBody) => (isBlob(body) ? body.size : body.size)

/** How long to wait before trying again, after `failures` failures in a row: 1 s doubling to 15 s. Pure. */
export const backoffMs = (failures: number) => Math.min(15_000, 1000 * 2 ** Math.max(0, failures - 1))

/** A piece of a track: its number, what it is made of, and how many seconds the track had recorded at its end. */
export type Piece = { index: number; body: PieceBody; seconds: number }

/** What a track leans on: the calls, the clock, and the recorder's word on where this track sits on the screen's clock. */
export type TrackDeps = {
  api: LiveApi
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** Seconds after the screen this track started, once both have started (null before). */
  offset: () => number | null
  /** The server refused the rest of the take: the recording should stop. */
  onFailed: (message: string) => void
  onChange: () => void
  /** Send a piece's bytes to its link (default: the piece is a Blob here, put there with `api.put`). */
  send?: (piece: Piece, link: { url: string; headers: Record<string, string> }) => Promise<void>
  /** Keep the pieces just cut, before any of them is declared to the Studio (the Mac app writes them down on its disk). */
  plan?: (pieces: Piece[]) => Promise<void>
  /**
   * How long a piece gathers before it is cut (default PIECE_SECONDS). The Mac app's chunks are whole segments of
   * about two seconds already: 0 makes each one a piece (once it holds PIECE_MIN_BYTES), so Stop leaves less to send.
   */
  pieceSeconds?: number
}

/** One track's pieces on their way to the server. */
export class LiveTrack {
  readonly label: string
  state: LiveTrackState = 'connecting'
  error: string | undefined
  key: string | null = null
  recordedBytes = 0
  uploadedBytes = 0
  /** How many pieces, from the first, are on the server. */
  uploadedPieces = 0
  private takeId: string | null = null
  private buffer: PieceBody[] = []
  private bufferBytes = 0
  private bufferStartedAt: number | null = null
  private queue: Piece[] = []
  private nextIndex = 0
  private recordedSeconds = 0
  private uploadedSeconds = 0
  private pumping: Promise<void> | null = null
  private closed = false
  private failures = 0
  private failingSince: number | null = null
  private gaveUp = false
  private waiters: (() => void)[] = []
  /** The pieces cut so far, written down (`deps.plan`): a piece is declared only once this settles. */
  private planning: Promise<void> = Promise.resolve()

  constructor(readonly role: TakeRole, private readonly deps: TrackDeps, readonly slot?: ExtraCameraSlot) {
    this.label = trackLabel(role, slot)
  }

  /** A chunk the recorder made, `seconds` into this track. */
  push(chunk: PieceBody, seconds: number): void {
    if (!sizeOf(chunk) || this.state === 'failed' || this.closed) return
    this.buffer.push(chunk)
    this.bufferBytes += sizeOf(chunk)
    this.recordedBytes += sizeOf(chunk)
    this.recordedSeconds = Math.max(this.recordedSeconds, seconds)
    this.bufferStartedAt ??= this.deps.now()
    if (this.bufferBytes >= PIECE_MIN_BYTES && (this.bufferBytes >= PIECE_TARGET_BYTES || this.deps.now() - this.bufferStartedAt >= (this.deps.pieceSeconds ?? PIECE_SECONDS) * 1000)) this.cut()
    this.changed()
  }

  /** The chunks gathered so far become pieces, in line to go up. */
  private cut(): void {
    if (!this.buffer.length) return
    const made = piecesOf(this.buffer).map((body) => ({ index: this.nextIndex++, body, seconds: this.recordedSeconds }))
    this.queue.push(...made)
    if (this.deps.plan) {
      const plan = this.deps.plan
      this.planning = this.planning.then(() => plan(made))
      this.planning.catch(() => undefined)
    }
    this.buffer = []
    this.bufferBytes = 0
    this.bufferStartedAt = null
    this.kick()
  }

  /** The take exists on the server: the pieces start going up. */
  connect(takeId: string, key: string): void {
    if (this.state !== 'connecting') return
    this.takeId = takeId
    this.key = key
    this.state = 'live'
    this.changed()
    this.kick()
  }

  /** The take could not be made on the server: every piece stays here, to be uploaded after Stop the old way. */
  goLocal(): void {
    if (this.state !== 'connecting') return
    this.state = 'local'
    this.changed()
  }

  /** No more chunks will come (the recorder stopped without Stop: the dialog closed): what is gathered goes up as a piece. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.cut()
  }

  /** Thrown away: nothing more goes up. Answers once the piece being sent, if any, has settled. */
  async abandon(): Promise<void> {
    this.closed = true
    this.queue = []
    this.buffer = []
    this.bufferBytes = 0
    if (this.state !== 'local') this.state = 'failed'
    await this.pumping?.catch(() => undefined)
  }

  /** A local track's bytes, whole (it never sent a piece). */
  localBlob(type: string): Blob {
    this.cut()
    return new Blob(this.queue.map((piece) => piece.body).filter(isBlob), { type })
  }

  /**
   * Go on with a take a quit or a crash cut short (the Mac app kept it on its disk): `planned` are the pieces it wrote
   * down before declaring any, `stored` how many of them, from the first, the Studio has. Those after go up as they
   * were planned (the last declared one again, with its length: the Studio answers `stored` or a link); new chunks
   * pushed afterwards follow them.
   */
  resume(planned: Piece[], stored: number): void {
    const kept = planned.slice(0, stored)
    this.nextIndex = planned.length
    this.queue = planned.slice(stored)
    this.uploadedPieces = stored
    this.uploadedBytes = kept.reduce((n, piece) => n + sizeOf(piece.body), 0)
    this.recordedBytes = planned.reduce((n, piece) => n + sizeOf(piece.body), 0)
    this.recordedSeconds = planned.reduce((n, piece) => Math.max(n, piece.seconds), 0)
    this.uploadedSeconds = kept.reduce((n, piece) => Math.max(n, piece.seconds), 0)
    this.changed()
    this.kick()
  }

  status(): LiveTrackStatus {
    const waiting = this.state === 'done' ? 0 : Math.max(0, this.recordedSeconds - this.uploadedSeconds)
    return {
      role: this.role,
      label: this.label,
      state: this.state,
      recordedBytes: this.recordedBytes,
      uploadedBytes: this.uploadedBytes,
      unsavedSeconds: Math.round(waiting * 10) / 10,
      ...(this.error ? { error: this.error } : {}),
    }
  }

  private changed(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const wake of waiters) wake()
    this.deps.onChange()
  }

  private nextChange(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  private kick(): void {
    if ((this.state !== 'live' && this.state !== 'retrying') || this.pumping || this.gaveUp || !this.queue.length) return
    this.pumping = this.pump().finally(() => {
      this.pumping = null
      // A piece cut while the last round was finishing.
      this.kick()
    })
  }

  /** Send the pieces in line, one after the other, each signed and then put. */
  private async pump(): Promise<void> {
    while (this.queue.length && (this.state === 'live' || this.state === 'retrying')) {
      const piece = this.queue[0]!
      try {
        try {
          await this.planning
        } catch (cause) {
          throw new LiveError(`The recording’s pieces could not be kept on this computer${cause instanceof Error ? `: ${cause.message}` : ''}.`, 400, 'NOT_PLANNED')
        }
        const offset = this.deps.offset()
        // `stored`: asked for again after its answer was lost, it is in storage already at its length: nothing to send.
        const link = await this.deps.api.post<{ url?: string; headers?: Record<string, string>; stored?: boolean }>(`${STUDIO_API}/live-takes/${encodeURIComponent(this.takeId!)}/pieces`, {
          role: serverRole(this.role),
          index: piece.index,
          bytes: sizeOf(piece.body),
          seconds: Math.round(piece.seconds * 1000) / 1000,
          ...(offset !== null && Number.isFinite(offset) ? { offsetSeconds: Math.round(offset * 1000) / 1000 } : {}),
        })
        if (!link.stored) {
          if (this.deps.send) await this.deps.send(piece, { url: link.url!, headers: link.headers ?? {} })
          else if (isBlob(piece.body)) await this.deps.api.put(link.url!, link.headers ?? {}, piece.body)
          else throw new LiveError('This piece of the recording has nothing to send it.', 400)
        }
        this.queue.shift()
        this.uploadedBytes += sizeOf(piece.body)
        this.uploadedPieces = piece.index + 1
        this.uploadedSeconds = piece.seconds
        this.failures = 0
        this.failingSince = null
        this.state = 'live'
        this.error = undefined
        this.changed()
      } catch (cause) {
        const error = cause instanceof LiveError ? cause : new LiveError(cause instanceof Error ? cause.message : 'The upload failed.', 0)
        if (!error.transient) {
          this.state = 'failed'
          this.error = error.message
          this.changed()
          // A piece too small for the Studio (only a recorder of an older version cuts one, near silence) ends this
          // track's upload where it stands; the recording goes on, and what reached the Studio is kept.
          if (error.code !== 'TOO_SMALL') this.deps.onFailed(error.message)
          return
        }
        this.failures++
        this.failingSince ??= this.deps.now()
        this.state = 'retrying'
        this.error = 'The connection dropped. The recording is kept here and goes up when it is back.'
        this.changed()
        if (this.closed && this.deps.now() - this.failingSince >= GIVE_UP_AFTER_STOP_MS) {
          this.gaveUp = true
          this.changed()
          return
        }
        await this.deps.sleep(backoffMs(this.failures))
      }
    }
  }

  /**
   * Stop: the last chunk is in. Answers once every piece is on the server: the key and how many pieces make the
   * track (`complete` false when the server refused the rest, so only the start of it is kept). Throws when nothing
   * could go up for a while: the pieces stay here, and calling it again tries again.
   */
  async finish(onProgress?: (fraction: number) => void): Promise<{ key: string; pieces: number; complete: boolean }> {
    this.closed = true
    this.cut()
    const report = () => onProgress?.(this.recordedBytes ? Math.min(1, this.uploadedBytes / this.recordedBytes) : 1)
    report()
    while (this.state === 'connecting') await this.nextChange()
    if (this.state === 'local') throw new Error('This track was not uploaded while it recorded.')
    // Tried again after giving up: another full window.
    this.gaveUp = false
    this.failingSince = null
    this.kick()
    while (this.pumping) {
      const pumping = this.pumping
      await Promise.race([pumping, this.nextChange()])
      report()
    }
    if (this.state === 'failed') {
      if (!this.uploadedPieces || !this.key) throw new Error(this.error ?? 'The recording could not be saved.')
      return { key: this.key, pieces: this.uploadedPieces, complete: false }
    }
    if (this.queue.length || !this.key) throw new Error('The recording could not reach the Studio. It is kept on this device: try again.')
    this.state = 'done'
    this.changed()
    report()
    return { key: this.key, pieces: this.nextIndex, complete: true }
  }
}

/** The take on the server and its tracks. */
export class LiveTake {
  id: string | null = null
  /**
   * The take's id, chosen here: a start sent again (its answer lost) is the same take on the server, never a second
   * one left behind counting against the person's recordings at once.
   */
  readonly requestedId: string = globalThis.crypto.randomUUID()
  readonly tracks = new Map<TakeRole, LiveTrack>()
  /** True once the take exists on the server; false when it could not be made (every track then went local). */
  readonly ready: Promise<boolean>
  private settle!: (value: boolean) => void

  constructor(
    roles: TakeRole[],
    private readonly deps: Omit<TrackDeps, 'offset' | 'send' | 'plan'> & {
      offset: (role: TakeRole) => number | null
      /** An extra camera's letter. */
      slot?: (role: TakeRole) => ExtraCameraSlot | undefined
      send?: (role: TakeRole, piece: Piece, link: { url: string; headers: Record<string, string> }) => Promise<void>
      plan?: (role: TakeRole, pieces: Piece[]) => Promise<void>
    },
  ) {
    this.ready = new Promise((resolve) => (this.settle = resolve))
    for (const role of roles) {
      const { send, plan } = deps
      this.tracks.set(role, new LiveTrack(role, {
        ...deps,
        offset: () => deps.offset(role),
        send: send ? (piece, link) => send(role, piece, link) : undefined,
        plan: plan ? (pieces) => plan(role, pieces) : undefined,
      }, deps.slot?.(role)))
    }
  }

  /** Make the take on the server (a few tries over about ten seconds); the pieces wait here meanwhile. */
  async open(recorder: 'browser' | 'desktop', names: Partial<Record<TakeRole, string>>, frameRates: Partial<Record<TakeRole, number | undefined>> = {}): Promise<boolean> {
    const tracks = [...this.tracks].map(([role, track]) => ({ role: serverRole(role), name: names[role]!, ...(isExtraCamera(role) ? { slot: track.slot ?? slotOfRole(role) } : {}), ...(frameRates[role] ? { frameRate: frameRates[role] } : {}) }))
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { take } = await this.deps.api.post<{ take: { id: string; keys: Partial<Record<ServerRole, string>> } }>(`${STUDIO_API}/live-takes`, { id: this.requestedId, recorder, tracks })
        this.id = take.id
        for (const [role, track] of this.tracks) {
          const key = take.keys[serverRole(role)]
          if (key) track.connect(take.id, key)
          else track.goLocal()
        }
        this.settle(true)
        return true
      } catch (cause) {
        // Refused for good (an older server, too many recordings): record here and upload after Stop.
        if (!(cause instanceof LiveError) || !cause.transient) break
        await this.deps.sleep(attempt ? 5000 : 2000)
      }
    }
    for (const track of this.tracks.values()) track.goLocal()
    this.settle(false)
    return false
  }

  status(): LiveTrackStatus[] {
    return [...this.tracks.values()].map((track) => track.status())
  }

  /** The recorders stopped without Stop (the dialog closed): what each track gathered goes up as its last piece. */
  flush(): void {
    for (const track of this.tracks.values()) track.close()
  }

  /** Throw the take away on the server (Cancel). Best effort. Nothing more goes up first, so nothing lands after it. */
  async discard(): Promise<void> {
    await Promise.all([...this.tracks.values()].map((track) => track.abandon()))
    if (!(await this.ready) || !this.id) return
    await this.deps.api.remove(`${STUDIO_API}/live-takes/${encodeURIComponent(this.id)}`).catch(() => undefined)
  }
}

// ---- takes that stopped before they were finished -------------------------------------------------------------

/** A take the server kept after the recording stopped unexpectedly (src/lib/studio/server/live-takes.ts SavedTake). */
export type SavedTake = {
  id: string
  createdAt: string
  savedAt: string
  seconds: number
  bytes: number
  tracks: { role: ServerRole; pieces: number; bytes: number; seconds: number }[]
}

/** The person's takes that stopped before they were finished (a closed window, a crash), newest first. */
export async function listSavedTakes(api: LiveApi = fetchApi): Promise<SavedTake[]> {
  return (await api.get<{ takes: SavedTake[] }>(`${STUDIO_API}/live-takes`)).takes
}

/** Throw a saved take away. */
export async function discardSavedTake(id: string, api: LiveApi = fetchApi): Promise<void> {
  await api.remove(`${STUDIO_API}/live-takes/${encodeURIComponent(id)}`)
}
