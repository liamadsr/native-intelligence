/**
 * Editing the main storyline the way a real video editor does. The clips are one magnetic row with no gaps
 * (project.clips: each starts where the one before ends), and everything else on the timeline is attached to it:
 *
 * - Connected items (layers, sound effects, narration, imported sound) ride with the picture under their first frame:
 *   delete, trim or move that picture and they go with it, their length kept. When the picture under their first frames
 *   is cut, they start at the cut with the rest of them; when everything under them is cut, they go too.
 * - Content (zoom and picture automation points, the camera recorded beside the screen, storyboard beats, markers) is
 *   tied to the frames it sits on: cut frames take it with them, kept frames carry it to their new place.
 * - The voice recorded with a take (its synced microphone and computer sound) is rebuilt under its clips after every edit,
 *   each piece keeping its gain, fades and id.
 * - Music stays where it is: a bed under the whole film does not jump about when the picture is rearranged.
 *
 * Every function here is pure: it takes a project and returns the edited one (or the same object when nothing
 * changed), so one call is one undo step and a drag recomputes from where it started.
 */
import type { EditorProject, EditorClip } from './contracts'
import { clipTrim } from './interaction'
import { scheduleProject, projectDuration, splitClip, trimClip, type ScheduledClip } from './timeline'
import { parseSyncLabel, resyncAudio } from './take-project'
import { segmentEndFrame } from './audio-segments'
import { sliceMotionTrack } from './motion'
import { splitItem, timelineSpans } from './timeline-selection'

/** Old timeline frames [from, to) now play at [at, atEnd). Frames no piece covers were cut. */
export type Piece = { from: number; to: number; at: number; atEnd: number }
export type TimeMap = { pieces: Piece[]; oldTotal: number; newTotal: number }

const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value))
const playedEnd = (s: ScheduledClip) => s.startFrame + s.durationFrames - s.clip.holdEndFrames

/** The timeline frame where source frame `source` of a scheduled clip plays. */
function timelineFrame(s: ScheduledClip, fps: number, source: number) {
  if (source <= s.clip.trimStartSourceFrame) return s.startFrame
  if (source >= s.clip.trimEndSourceFrame) return playedEnd(s)
  return clamp(s.startFrame + Math.round((source - s.clip.trimStartSourceFrame) / s.asset.sourceFps! * fps / s.clip.playbackRate), s.startFrame, playedEnd(s))
}

/**
 * Where every kept frame of `before` plays in `after`. `origin` names the clip of `before` each clip of `after` was
 * made from (itself by default; the piece a cut made follows the clip it was cut from).
 */
export function timeMap(before: EditorProject, after: EditorProject, origin: (clipId: string) => string | undefined = id => id): TimeMap {
  const fps = before.output.fps, old = new Map(scheduleProject(before).map(s => [s.clip.id, s]))
  const pieces: Piece[] = []
  for (const n of scheduleProject(after)) {
    const o = old.get(origin(n.clip.id) ?? '')
    if (!o || o.asset.id !== n.asset.id || o.clip.playbackRate !== n.clip.playbackRate) continue
    const a = Math.max(n.clip.trimStartSourceFrame, o.clip.trimStartSourceFrame), b = Math.min(n.clip.trimEndSourceFrame, o.clip.trimEndSourceFrame)
    if (b > a) {
      const from = timelineFrame(o, fps, a), to = timelineFrame(o, fps, b), at = timelineFrame(n, fps, a), atEnd = timelineFrame(n, fps, b)
      if (to > from && atEnd > at) pieces.push({ from, to, at, atEnd })
    }
    // The held last picture stays with its clip when both still end on the same source frame.
    if (o.clip.holdEndFrames && n.clip.holdEndFrames && o.clip.trimEndSourceFrame === n.clip.trimEndSourceFrame)
      pieces.push({ from: playedEnd(o), to: o.startFrame + o.durationFrames, at: playedEnd(n), atEnd: n.startFrame + n.durationFrames })
  }
  return { pieces: pieces.sort((x, y) => x.from - y.from), oldTotal: projectDuration(before), newTotal: projectDuration(after) }
}

/** The map of an edit that leaves the timeline where it was (a roll, a slip). */
export const sameTime = (project: EditorProject): TimeMap => { const total = projectDuration(project); return { pieces: [{ from: 0, to: total, at: 0, atEnd: total }], oldTotal: total, newTotal: total } }

/** Where old frame `f` plays now, or null when it was cut. Frames after the film's end move with its end. */
export function mapFrame(map: TimeMap, f: number): number | null {
  if (f >= map.oldTotal) return f - map.oldTotal + map.newTotal
  for (const p of map.pieces) if (f >= p.from && f < p.to) return p.at + Math.round((f - p.from) * (p.atEnd - p.at) / (p.to - p.from))
  return null
}

/** The first old frame at or after `f` that is still in the film (the old end when none is). */
function nextKept(map: TimeMap, f: number) {
  let best = Math.max(f, map.oldTotal)
  for (const p of map.pieces) if (p.to > f) best = Math.min(best, Math.max(p.from, f))
  return best
}

/**
 * A connected item [start, end): with the picture under its first frame, its length kept. Its first frames cut: it
 * starts at the cut with the rest (`cut` = frames taken off its head). Everything under it cut: null.
 */
export function moveSpan(map: TimeMap, start: number, end: number): { start: number; end: number; cut: number } | null {
  const at = mapFrame(map, start)
  if (at !== null) return { start: at, end: at + (end - start), cut: 0 }
  const kept = nextKept(map, start)
  if (kept >= end) return null
  const s = mapFrame(map, kept)!
  return { start: s, end: s + (end - kept), cut: kept - start }
}

/** The kept pieces of old frames [start, end), each with where it plays now (in old order). */
export function keptPieces(map: TimeMap, start: number, end: number): { from: number; to: number; at: number }[] {
  const out: { from: number; to: number; at: number }[] = []
  if (end > map.oldTotal) { const from = Math.max(start, map.oldTotal); out.push({ from, to: end, at: from - map.oldTotal + map.newTotal }) }
  for (const p of map.pieces) {
    const from = Math.max(start, p.from), to = Math.min(end, p.to)
    if (to > from) out.push({ from, to, at: p.at + Math.round((from - p.from) * (p.atEnd - p.at) / (p.to - p.from)) })
  }
  return out.sort((x, y) => x.from - y.from)
}

/** Content [start, end): its first kept stretch, grown by every kept piece that still follows it without a gap. */
export function mapRange(map: TimeMap, start: number, end: number): { start: number; end: number } | null {
  const pieces = keptPieces(map, start, end)
  if (!pieces.length) return null
  const first = pieces[0]!
  let s = first.at, e = first.at + (first.to - first.from)
  for (const p of pieces.slice(1)) { if (p.at !== e) break; e = p.at + (p.to - p.from) }
  return e > s ? { start: s, end: e } : null
}

/** A fresh id from an old one, never one already used. */
function freshId(base: string, used: Set<string>, tag: string) {
  let n = 1, next = `${base.slice(0, 80)}-${tag}${n}`
  while (used.has(next)) next = `${base.slice(0, 80)}-${tag}${++n}`
  used.add(next)
  return next
}

/**
 * Carry everything on the timeline from `before` to the clips of `after` (whose other fields are still `before`'s),
 * through `map`. See the top of this file for what moves how.
 */
export function carryTimeline(before: EditorProject, after: EditorProject, map: TimeMap): EditorProject {
  const fps = after.output.fps, total = map.newTotal
  const point = <P extends { frame: number }>(points: P[]) => {
    const moved = points.flatMap(p => { const frame = mapFrame(map, p.frame); return frame === null ? [] : [{ ...p, frame }] }).sort((a, b) => a.frame - b.frame)
    return moved.filter((p, i) => i === 0 || p.frame !== moved[i - 1]!.frame)
  }
  // Connected sound rides with its picture; music stays; the take's own voice is rebuilt below.
  const audioTracks = after.audioTracks.map(track => {
    if (track.role === 'music') return track
    const segments = track.segments.flatMap(segment => {
      if (parseSyncLabel(segment.label)) return [segment]
      const moved = moveSpan(map, segment.startFrame, segmentEndFrame(segment, fps))
      if (!moved) return []
      return [{ ...segment, startFrame: moved.start, trimStartSeconds: Math.round((segment.trimStartSeconds + moved.cut / fps) * 1e6) / 1e6 }]
    }).filter(segment => segment.trimEndSeconds > segment.trimStartSeconds).sort((a, b) => a.startFrame - b.startFrame)
    return { ...track, segments }
  })
  // Layers ride with their picture (their own automation and word timings with them), kept inside the film.
  const layers = after.layers?.flatMap(layer => {
    const moved = moveSpan(map, layer.startFrame, layer.endFrame)
    if (!moved || moved.start >= total) return []
    const shift = moved.start - layer.startFrame - moved.cut
    return [{ ...layer, startFrame: moved.start, endFrame: Math.min(total, moved.end),
      style: layer.style.wordFrames && moved.cut ? { ...layer.style, wordFrames: layer.style.wordFrames.map(t => Math.max(0, t - moved.cut)) } : layer.style,
      automation: layer.automation.map(lane => ({ ...lane, points: lane.points.map(p => ({ ...p, frame: p.frame + shift })).filter(p => p.frame >= 0) })).filter(lane => lane.points.length) }]
  })
  // The camera recorded beside the screen (not synced to it): its frames go where theirs go, never overlapping.
  const presenter = after.presenterTrack, camera = presenter ? after.assets.find(a => a.id === presenter.assetId) : undefined
  let presenterTrack = presenter
  if (presenter && !presenter.sync && camera?.sourceFps) {
    const used = new Set(presenter.segments.map(s => s.id))
    const pieces = presenter.segments.flatMap(segment => keptPieces(map, segment.startFrame, segment.endFrame).map((piece, index) => {
      const offset = piece.from - segment.startFrame, length = piece.to - piece.from
      return { ...segment, id: index === 0 ? segment.id : freshId(segment.id, used, 'p'), startFrame: piece.at, endFrame: piece.at + length,
        sourceStartFrame: segment.sourceStartFrame + Math.round(offset * camera.sourceFps! / fps), tracks: segment.tracks.map(track => sliceMotionTrack(track, offset, offset + length)) }
    })).sort((a, b) => a.startFrame - b.startFrame)
    const segments: typeof presenter.segments = []
    for (const piece of pieces) {
      const prev = segments.at(-1), start = Math.max(piece.startFrame, prev?.endFrame ?? 0), end = Math.min(piece.endFrame, total)
      if (end <= start) continue
      const head = start - piece.startFrame, tail = end - piece.startFrame
      segments.push(head || end < piece.endFrame ? { ...piece, startFrame: start, endFrame: end, sourceStartFrame: piece.sourceStartFrame + Math.round(head * camera.sourceFps! / fps),
        tracks: piece.tracks.map(track => sliceMotionTrack(track, head, tail)) } : piece)
    }
    presenterTrack = segments.length ? { ...presenter, segments } : null
  }
  // Beats follow their frames and stay in order without overlapping (a beat pushed by the one before keeps its length).
  let storyboard = after.storyboard
  if (storyboard) {
    const beats = storyboard.beats.flatMap(beat => { const range = mapRange(map, beat.startFrame, beat.startFrame + beat.durationFrames); return range ? [{ ...beat, startFrame: range.start, durationFrames: range.end - range.start }] : [] })
      .sort((a, b) => a.startFrame - b.startFrame)
    let last = 0
    storyboard = { ...storyboard, beats: beats.map(beat => { const startFrame = Math.max(beat.startFrame, last); last = startFrame + beat.durationFrames; return startFrame === beat.startFrame ? beat : { ...beat, startFrame } }) }
  }
  const carried: EditorProject = { ...after, audioTracks,
    ...(after.layers ? { layers } : {}),
    presenterTrack: presenterTrack ?? null,
    ...(after.automation ? { automation: { lanes: after.automation.lanes.map(lane => ({ ...lane, points: point(lane.points) })).filter(lane => lane.points.length) } } : {}),
    ...(after.markers ? { markers: point(after.markers).filter(m => m.frame < total) } : {}),
    ...(storyboard ? { storyboard } : {}) }
  return resyncKeeping(before, carried)
}

/**
 * Rebuild the take's synced voice under its clips (take-project's resyncAudio), each new piece keeping the id, gain
 * and fades of the piece it came from: the fade in only when it still starts where it did, the fade out only when it
 * still ends where it did.
 */
export function resyncKeeping(before: EditorProject, project: EditorProject): EditorProject {
  const synced = resyncAudio(project)
  if (synced === project) return project
  const fps = project.output.fps, used = new Set<string>()
  for (const track of synced.audioTracks) for (const s of track.segments) if (!parseSyncLabel(s.label)) used.add(s.id)
  return { ...synced, audioTracks: synced.audioTracks.map(track => {
    const old = (before.audioTracks.find(t => t.id === track.id)?.segments ?? []).filter(s => parseSyncLabel(s.label))
    return { ...track, segments: track.segments.map(s => {
      if (!parseSyncLabel(s.label)) return s
      const match = old.find(o => o.assetId === s.assetId && o.label === s.label && s.trimStartSeconds >= o.trimStartSeconds - 0.5 / fps && s.trimStartSeconds < o.trimEndSeconds)
      if (!match) { used.add(s.id); return s }
      const id = used.has(match.id) ? s.id : match.id
      used.add(id)
      const sameStart = Math.abs(s.trimStartSeconds - match.trimStartSeconds) < 1 / fps, sameEnd = Math.abs(s.trimEndSeconds - match.trimEndSeconds) < 1 / fps
      return { ...s, id, ...(match.gain !== undefined ? { gain: match.gain } : {}),
        ...(sameStart && match.fadeInSeconds !== undefined ? { fadeInSeconds: match.fadeInSeconds } : {}),
        ...(sameEnd && match.fadeOutSeconds !== undefined ? { fadeOutSeconds: match.fadeOutSeconds } : {}) }
    }) }
  }) }
}

/** Which clip of `before` each clip of `after` came from: itself, or (a piece a cut made) the clip just before it. */
export function lineage(before: EditorProject, after: EditorProject) {
  const known = new Set(before.clips.map(c => c.id)), origin = new Map<string, string>()
  let last: string | undefined
  for (const clip of after.clips) { if (known.has(clip.id)) last = clip.id; if (last) origin.set(clip.id, last) }
  return (id: string) => origin.get(id)
}

/** Apply a storyline edit: the new clips, then everything else carried to them. */
function carry(before: EditorProject, after: EditorProject, map = timeMap(before, after, lineage(before, after))) {
  return after === before ? before : carryTimeline(before, after, map)
}

/** Delete clips and close the gap (a ripple delete). Everything attached to them goes; everything after moves up. */
export function rippleDelete(project: EditorProject, clipIds: string[]): EditorProject {
  const gone = new Set(clipIds), clips = project.clips.filter(c => !gone.has(c.id))
  if (clips.length === project.clips.length) return project
  if (!clips.length) throw new Error('A video keeps at least one clip.')
  return carry(project, { ...project, clips, voiceoverDraft: { ...project.voiceoverDraft, targetClipIds: project.voiceoverDraft.targetClipIds.filter(id => !gone.has(id)) } })
}

/** Set a clip's source in and out (source frames) and let the clips after it follow (a ripple trim). */
export function rippleTrim(project: EditorProject, clipId: string, startSourceFrame: number, endSourceFrame: number): EditorProject {
  const clip = project.clips.find(c => c.id === clipId)
  if (!clip || clip.trimStartSourceFrame === startSourceFrame && clip.trimEndSourceFrame === endSourceFrame) return project
  return carry(project, trimClip(project, clipId, startSourceFrame, endSourceFrame))
}

/** Ripple-trim one edge of a clip by `delta` timeline frames (positive moves the edge right). */
export function rippleTrimBy(project: EditorProject, clipId: string, edge: 'start' | 'end', delta: number): EditorProject {
  const s = scheduleProject(project).find(v => v.clip.id === clipId)
  if (!s || !delta) return project
  const [start, end] = clipTrim(s.clip, s.asset, project.output.fps, edge, delta)
  return rippleTrim(project, clipId, start, end)
}

/** Trim the start or end of the clip under `frame` (or `clipId`) to `frame`: ⌥[ and ⌥]. */
export function trimToFrame(project: EditorProject, edge: 'start' | 'end', frame: number, clipId?: string): EditorProject {
  const schedule = scheduleProject(project)
  const s = clipId ? schedule.find(v => v.clip.id === clipId) : schedule.find(v => frame >= v.startFrame && frame < v.startFrame + v.durationFrames)
  const end = s ? s.startFrame + s.durationFrames : 0
  if (!s || frame <= s.startFrame || frame >= end) return project
  return rippleTrimBy(project, s.clip.id, edge, edge === 'start' ? frame - s.startFrame : frame - end)
}

/** Move clips (kept in their order) so they sit before the `toIndex`th of the other clips. Everything on them moves along. */
export function moveClips(project: EditorProject, clipIds: string[], toIndex: number): EditorProject {
  const moving = project.clips.filter(c => clipIds.includes(c.id))
  if (!moving.length) return project
  const rest = project.clips.filter(c => !clipIds.includes(c.id)), at = clamp(Math.round(toIndex), 0, rest.length)
  const clips = [...rest.slice(0, at), ...moving, ...rest.slice(at)]
  if (clips.every((c, i) => c === project.clips[i])) return project
  return carry(project, { ...project, clips })
}

/** Where dropping at `frame` puts moved clips: before the first other clip whose middle is after it. */
export function dropIndex(project: EditorProject, clipIds: string[], frame: number): number {
  const rest = project.clips.filter(c => !clipIds.includes(c.id))
  if (!rest.length) return 0
  const schedule = scheduleProject({ ...project, clips: rest })
  const index = schedule.findIndex(s => frame < s.startFrame + s.durationFrames / 2)
  return index < 0 ? rest.length : index
}

/** Cut the clips under `frame` there (the selected ones when given, else whichever plays then): ⌘B. */
export function bladeClips(project: EditorProject, frame: number, clipIds?: string[]): { project: EditorProject; created: string[] } {
  let next = project
  const created: string[] = []
  for (const s of scheduleProject(project)) {
    if (clipIds && !clipIds.includes(s.clip.id)) continue
    const local = frame - s.startFrame
    if (local <= 0 || local >= s.durationFrames) continue
    if (local >= s.durationFrames - s.clip.holdEndFrames) continue
    const before = new Set(next.clips.map(c => c.id))
    next = splitClip(next, s.clip.id, local)
    created.push(...next.clips.filter(c => !before.has(c.id)).map(c => c.id))
  }
  return { project: next, created }
}

/** Cut everything under the playhead: the clip, and every sound and layer that plays there (⇧⌘B). */
export function bladeAll(project: EditorProject, frame: number, newId: () => string): { project: EditorProject; cuts: number } {
  let { project: next, created } = bladeClips(project, frame)
  let cuts = created.length
  for (const span of timelineSpans(next)) {
    if (frame <= span.startFrame || frame >= span.endFrame) continue
    const result = splitItem(next, span.item, frame, newId())
    if (result.created) { next = result.project; cuts++ }
  }
  return { project: next, cuts }
}

const neighbours = (project: EditorProject, clipId: string) => {
  const schedule = scheduleProject(project), index = schedule.findIndex(s => s.clip.id === clipId)
  return { schedule, index, s: schedule[index], prev: schedule[index - 1], next: schedule[index + 1] }
}

/** Timeline frames an edge can move: [most left, most right] for a clip's start or end edge. */
export function edgeRoom(s: ScheduledClip, edge: 'start' | 'end', fps: number): [number, number] {
  const perSource = fps / s.asset.sourceFps! / s.clip.playbackRate, minimum = Math.max(1, Math.ceil(s.asset.sourceFps! * s.clip.playbackRate / fps))
  const played = s.durationFrames - s.clip.holdEndFrames, shrink = Math.max(0, played - Math.ceil(minimum * perSource))
  return edge === 'start'
    ? [-Math.floor(s.clip.trimStartSourceFrame * perSource), shrink]
    : [-shrink, Math.floor((s.asset.sourceFrames! - s.clip.trimEndSourceFrame) * perSource)]
}

/**
 * Roll the edit between a clip and the next one by `delta` frames: one ends later, the other starts later, the film's
 * length and everything else on the timeline stay. Clamped to what both clips have.
 */
export function rollEdit(project: EditorProject, leftClipId: string, delta: number): EditorProject {
  const { s, next } = neighbours(project, leftClipId), fps = project.output.fps
  if (!s || !next || !delta || s.clip.holdEndFrames) return project
  const [leftMin, leftMax] = edgeRoom(s, 'end', fps), [rightMin, rightMax] = edgeRoom(next, 'start', fps)
  const d = clamp(Math.round(delta), Math.max(leftMin, rightMin), Math.min(leftMax, rightMax))
  if (!d) return project
  const [ls, le] = clipTrim(s.clip, s.asset, fps, 'end', d), [rs, re] = clipTrim(next.clip, next.asset, fps, 'start', d)
  const after = trimClip(trimClip(project, s.clip.id, ls, le), next.clip.id, rs, re)
  return carryTimeline(project, after, { ...sameTime(project), newTotal: projectDuration(after) })
}

/**
 * Slip a clip: show earlier or later footage in the same place (positive `delta` = later footage), its length and
 * everything on the timeline unchanged. Clamped to the recording.
 */
export function slipClip(project: EditorProject, clipId: string, delta: number): EditorProject {
  const { s } = neighbours(project, clipId), fps = project.output.fps
  if (!s || !delta) return project
  const source = Math.round(delta / fps * s.asset.sourceFps! * s.clip.playbackRate)
  const d = clamp(source, -s.clip.trimStartSourceFrame, s.asset.sourceFrames! - s.clip.trimEndSourceFrame)
  if (!d) return project
  const after = { ...project, clips: project.clips.map(c => c.id === clipId ? { ...c, trimStartSourceFrame: c.trimStartSourceFrame + d, trimEndSourceFrame: c.trimEndSourceFrame + d } : c) }
  return carryTimeline(project, after, sameTime(project))
}

/**
 * Slide a clip between its neighbours by `delta` frames: the one before ends later, the one after starts later, the
 * clip keeps its footage and length, and what is attached to it moves with it. Clamped to what the neighbours have.
 */
export function slideClip(project: EditorProject, clipId: string, delta: number): EditorProject {
  const { s, prev, next } = neighbours(project, clipId), fps = project.output.fps
  if (!s || !prev || !next || !delta || prev.clip.holdEndFrames) return project
  const [prevMin, prevMax] = edgeRoom(prev, 'end', fps), [nextMin, nextMax] = edgeRoom(next, 'start', fps)
  const d = clamp(Math.round(delta), Math.max(prevMin, nextMin), Math.min(prevMax, nextMax))
  if (!d) return project
  const [ps, pe] = clipTrim(prev.clip, prev.asset, fps, 'end', d), [ns, ne] = clipTrim(next.clip, next.asset, fps, 'start', d)
  const after = trimClip(trimClip(project, prev.clip.id, ps, pe), next.clip.id, ns, ne)
  const total = projectDuration(project), start = s.startFrame, end = s.startFrame + s.durationFrames
  return carryTimeline(project, after, { pieces: [{ from: 0, to: start, at: 0, atEnd: start }, { from: start, to: end, at: start + d, atEnd: end + d }, { from: end, to: total, at: end, atEnd: total }], oldTotal: total, newTotal: projectDuration(after) })
}

/** The edit points of the storyline (where clips meet), with the film's start and end. */
export function editPoints(project: EditorProject): number[] {
  const schedule = scheduleProject(project)
  return [0, ...schedule.map(s => s.startFrame + s.durationFrames)]
}

/** The clip under `frame` (the last one at the film's end). */
export function clipAt(project: EditorProject, frame: number): EditorClip | undefined {
  const schedule = scheduleProject(project)
  return (schedule.find(s => frame >= s.startFrame && frame < s.startFrame + s.durationFrames) ?? schedule.at(-1))?.clip
}
