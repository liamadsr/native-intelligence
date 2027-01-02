// Where a camera dropped out while a take recorded. Its file goes on with its last picture (the Mac) or ends there (a
// browser), so the edit shows the next camera that was recording instead, starting with A, and the screen when none was.
// The stretches are registered with the camera's file when it is imported (`provenance.gaps`, seconds of the file), so choosing another
// camera later is covered the same way. Edit-side only: what shows is ordinary shots, and the export knows nothing of this.
import type { ClipView, EditorProject } from './contracts'
import { availableShotSources, clipView, isCameraSource, mergeShotClips, setShotForClips, setShotRange, sourceLabel, syncedTake, type ShotSource } from './shots'
import { scheduleProject } from './timeline'

export type Gap = [from: number, to: number]
/** A shorter one is not worth a cut: the last picture is held through it. */
const SHORTEST = 0.3
/** Files of one take end a little apart; only one that stopped well before the shot did dropped out. */
const EARLY_END = 0.5

/** Stretches as they arrive (the Mac's recorder, a request), cleaned: in order, real ones only. */
export function readGaps(raw: unknown): Gap[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((g): Gap[] => Array.isArray(g) && g.length === 2 && g.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) && g[1] > g[0] ? [[g[0], g[1]]] : [])
    .sort((a, b) => a[0] - b[0]).slice(0, 200)
}

/** When `source` has no picture of its own between two times of a screen take (seconds of the screen). */
function missing(project: EditorProject, source: ShotSource, screenAssetId: string, from: number, to: number): Gap[] {
  const take = syncedTake(project, source, screenAssetId)
  const asset = take && project.assets.find((a) => a.id === take.assetId)
  if (!take || !asset) return [[from, to]]
  const end = asset.sourceFrames && asset.sourceFps ? asset.sourceFrames / asset.sourceFps : asset.durationSeconds ?? Infinity
  const gaps = readGaps(asset.provenance?.gaps).map(([a, b]): Gap => [a + take.offsetSeconds, b + take.offsetSeconds])
  if (to - (end + take.offsetSeconds) > EARLY_END) gaps.push([end + take.offsetSeconds, to])
  return gaps.map(([a, b]): Gap => [Math.max(from, a), Math.min(to, b)]).filter(([a, b]) => b - a >= SHORTEST)
}

const nameOf = (project: EditorProject, source: ShotSource) => (source === 'camera' ? 'Camera A' : sourceLabel(project, source))

/** The same edit with every missing stretch of a shown camera covered; `clipIds`: only in these clips. */
export function coverGaps(project: EditorProject, clipIds?: readonly string[]): EditorProject {
  const cameras = availableShotSources(project).filter((id) => isCameraSource(project, id))
  if (!cameras.length) return project
  const only = clipIds && new Set(clipIds)
  const changes: { from: number; to: number; patch: Partial<ClipView> }[] = []
  for (const s of scheduleProject(project)) {
    const view = clipView(s.clip), fps = s.asset.sourceFps
    if (!fps || view.layout || (only && !only.has(s.clip.id))) continue
    const bubble = view.bubble && view.main !== 'camera' && !!project.presenterTrack
    const wanted: ShotSource | null = isCameraSource(project, view.main) ? view.main : bubble ? 'camera' : null
    // Footage of another recording: nothing of this camera belongs to it.
    if (!wanted || !syncedTake(project, wanted, s.asset.id)) continue
    const from = s.clip.trimStartSourceFrame / fps, to = s.clip.trimEndSourceFrame / fps
    const gaps = missing(project, wanted, s.asset.id, from, to)
    if (!gaps.length) continue
    const at = (seconds: number) => s.startFrame + Math.round(((seconds - from) / s.clip.playbackRate) * project.output.fps)
    const reason = `${nameOf(project, wanted)} dropped out here.`
    if (view.main !== wanted) { for (const [a, b] of gaps) changes.push({ from: at(a), to: at(b), patch: { bubble: false, reason } }); continue }
    const out = new Map(cameras.map((id) => [id, missing(project, id, s.asset.id, from, to)]))
    for (const [a, b] of gaps) {
      // Cut again wherever one of the others comes or goes within the stretch.
      const edges = [...new Set([a, b, ...[...out.values()].flat(2).filter((t) => t > a && t < b)])].sort((x, y) => x - y)
      for (const [i, start] of edges.slice(0, -1).entries()) {
        const middle = (start + edges[i + 1]!) / 2
        const next = cameras.find((id) => !out.get(id)!.some(([x, y]) => middle >= x && middle < y)) ?? 'screen'
        changes.push({ from: at(start), to: at(edges[i + 1]!), patch: { main: next, bubble: false, reason } })
      }
    }
  }
  return changes.reduce((edit, c) => setShotRange(edit, c.from, c.to, c.patch), project)
}

/** Show one picture for some clips or the whole video, its missing stretches covered. */
export function showPicture(project: EditorProject, clips: readonly string[] | 'all', source: ShotSource): EditorProject {
  const ids = clips === 'all' ? project.clips.map((clip) => clip.id) : [...clips]
  // The automatic choice's reason goes with it. A camera already filling the picture has no bubble of itself.
  const patch: Partial<ClipView> = { main: source, reason: undefined, ...(source === 'camera' ? { bubble: false } : {}) }
  const set = setShotForClips(project, ids, patch)
  return clips === 'all' ? coverGaps(mergeShotClips(set)) : coverGaps(set, ids)
}

/** The same for a stretch of the video, such as a recorded scene (frames of the video). */
export function showPictureBetween(project: EditorProject, from: number, to: number, source: ShotSource): EditorProject {
  const set = setShotRange(project, from, to, { main: source, layout: undefined, reason: undefined, ...(source === 'camera' ? { bubble: false } : {}) })
  return coverGaps(set, scheduleProject(set).filter((s) => s.startFrame >= from && s.startFrame < to).map((s) => s.clip.id))
}
