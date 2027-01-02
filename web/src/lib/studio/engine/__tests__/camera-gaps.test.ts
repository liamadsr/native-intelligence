// A camera that dropped out while a take recorded: where its part is missing, the next camera that was recording shows,
// starting with A; the screen when none was. Made-up files.
import { describe, expect, it } from 'vitest'
import type { EditorAsset, EditorProject } from '../contracts'
import { buildTakeProject, placeTake, type SyncedAsset } from '../take-project'
import { scheduleProject } from '../timeline'
import { coverGaps, showPicture } from '../camera-gaps'

const file = (n: number, over: Partial<EditorAsset> = {}): EditorAsset => {
  const sha256 = String(n).repeat(64)
  return { id: `asset-${n}`, name: `Made-up ${n}`, kind: 'video', file: `assets/${sha256}.mp4`, sha256, bytes: 100, width: 1920, height: 1080, sourceFps: 30, sourceFrames: 300, durationSeconds: 10, hasAudio: false, sourceCursorHidden: false, ...over }
}
const synced = (n: number, gaps?: [number, number][], over?: Partial<EditorAsset>, offsetSeconds = 0): SyncedAsset => ({ asset: file(n, { ...over, ...(gaps ? { provenance: { role: 'camera', gaps } } : {}) }), offsetSeconds })
const take = (a: SyncedAsset | null, b?: SyncedAsset, c?: SyncedAsset): EditorProject => buildTakeProject({ id: '11111111-1111-4111-8111-111111111111', title: 'Made up', media: {
  screen: file(1), camera: a, microphone: null, systemAudio: null, extraCameras: [...(b ? [{ ...b, slot: 'B' as const }] : []), ...(c ? [{ ...c, slot: 'C' as const }] : [])] } })
/** What shows, as [from second, picture]. */
const shown = (p: EditorProject) => scheduleProject(p).map((s) => [s.startFrame / p.output.fps, s.clip.view!.main])
const length = (p: EditorProject) => scheduleProject(p).reduce((n, s) => Math.max(n, s.startFrame + s.durationFrames), 0)

describe('a camera that dropped out', () => {
  it('is covered by the next camera that was recording, and shows again when it is back', () => {
    const p = take(synced(2, [[3, 6]]), synced(3))
    expect(shown(p)).toEqual([[0, 'camera'], [3, 'src-camera-b'], [6, 'camera']])
    expect(p.clips[1]!.view!.reason).toBe('Camera A dropped out here.')
    expect(length(p)).toBe(300)
  })
  it('goes past a camera that was out too, and to the screen when none was recording', () => {
    expect(shown(take(synced(2, [[3, 7]]), synced(3, [[4, 7]]), synced(4, [[5, 7]])))).toEqual([[0, 'camera'], [3, 'src-camera-b'], [4, 'src-camera-c'], [5, 'screen'], [7, 'camera']])
  })
  it('reads the gap on the take\'s clock, and a file that ends early as out from there on', () => {
    expect(shown(take(synced(2, [[3, 6]], {}, 0.5), synced(3)))).toEqual([[0, 'camera'], [3.5, 'src-camera-b'], [6.5, 'camera']])
    expect(shown(take(synced(2, undefined, { sourceFrames: 120, durationSeconds: 4 }), synced(3)))).toEqual([[0, 'camera'], [4, 'src-camera-b']])
  })
  it('leaves a take with no gap, a blink of one, or an end a few frames short as one shot', () => {
    expect(shown(take(synced(2), synced(3)))).toEqual([[0, 'camera']])
    expect(shown(take(synced(2, [[3, 3.1]]), synced(3)))).toEqual([[0, 'camera']])
    expect(shown(take(synced(2, undefined, { sourceFrames: 294, durationSeconds: 9.8 }), synced(3)))).toEqual([[0, 'camera']])
  })
  it('takes the bubble away while the only camera is out', () => {
    const p = take(synced(2, [[3, 6]]))
    expect(scheduleProject(p).map((s) => [s.startFrame, s.clip.view!.main, s.clip.view!.bubble])).toEqual([[0, 'screen', true], [90, 'screen', false], [180, 'screen', true]])
  })
  it('stays covered when another camera is chosen for the whole video, and the choice is undone by choosing again', () => {
    const p = take(synced(2, [[3, 6]]), synced(3, [[7, 8]]))
    const b = showPicture(p, 'all', 'src-camera-b')
    expect(shown(b)).toEqual([[0, 'src-camera-b'], [7, 'camera'], [8, 'src-camera-b']])
    expect(b.clips[0]!.view!.reason).toBeUndefined()
    expect(shown(showPicture(b, 'all', 'camera'))).toEqual(shown(p))
    expect(shown(showPicture(b, 'all', 'screen'))).toEqual([[0, 'screen']])
  })
  it('changes one clip and no other', () => {
    const p = take(synced(2, [[3, 6]]), synced(3), synced(4))
    expect(shown(showPicture(p, [p.clips[2]!.id], 'src-camera-c'))).toEqual([[0, 'camera'], [3, 'src-camera-b'], [6, 'src-camera-c']])
  })
  it('keeps its gaps when the take is recorded into another video, and is covered only once', () => {
    const other = buildTakeProject({ id: '22222222-2222-4222-8222-222222222222', title: 'Other', media: { screen: file(5), camera: null, microphone: null, systemAudio: null } })
    const placed = placeTake(other, take(synced(2, [[3, 6]]), synced(3)), { kind: 'punch', fromFrame: 0, toFrame: 150 }, { sessionId: 's', at: '2027-01-01T00:00:00Z', screenAssetId: 'asset-1' })
    expect(shown(placed).slice(0, 3).map(([, main]) => main)).toEqual(['camera', 'src-camera-b', 'camera'])
    expect(coverGaps(placed)).toEqual(placed)
  })
})
