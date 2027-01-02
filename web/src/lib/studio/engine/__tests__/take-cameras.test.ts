// A take recorded with more than one camera: each extra camera (B to D) is a source of the edit, on the screen's clock.
import { describe, expect, it } from 'vitest'
import { EditorProjectSchema, type EditorAsset, type EditorProject } from '../contracts'
import { syncedTake } from '../shots'
import { attachTakeTrack, buildTakeProject, placeTake, type TakeMedia } from '../take-project'
import { useTakeForBeat as takeForBeat } from '../record-take'

const hex = (n: number) => n.toString(16).padStart(64, '0')
const video = (id: string, n: number, seconds: number, fps: number): EditorAsset => ({
  id, name: `${id}.mp4`, kind: 'video', file: `assets/${hex(n)}.mp4`, sha256: hex(n), bytes: 1000 + n, width: 1920, height: 1080,
  sourceFps: fps, sourceFrames: Math.round(seconds * fps), durationSeconds: seconds, hasAudio: false, sourceCursorHidden: false,
})
const screen = video('screen-1', 1, 10, 60)
const a = { asset: video('cam-a', 2, 10, 30), offsetSeconds: 0.1 }
const b = { asset: video('cam-b', 3, 10, 30), offsetSeconds: 0.2, slot: 'B' as const }
const c = { asset: video('cam-c', 4, 10, 30), offsetSeconds: -0.3, slot: 'C' as const }
const take = (media: Partial<TakeMedia> = {}, id = 'take-1') => buildTakeProject({ id, title: 'Take', media: { screen, camera: a, microphone: null, systemAudio: null, extraCameras: [b, c], ...media } })
const info = { sessionId: 'session-1', at: '2027-01-01T09:00:00.000Z', screenAssetId: 'screen-1' }

/** A 6 s video whose first 4 s are two planned scenes, filmed by `first` and `second`. */
function planned(first: string, second: string): EditorProject {
  const base = buildTakeProject({ id: 'video-1', title: 'Video', media: { screen: video('screen-0', 9, 6, 60), camera: null, microphone: null, systemAudio: null } })
  return EditorProjectSchema.parse({ ...base, storyboard: { beats: [
    { id: 'b1', words: 'One', startFrame: 0, durationFrames: 120, source: first, status: 'planned' },
    { id: 'b2', words: 'Two', startFrame: 120, durationFrames: 120, source: second, status: 'planned' },
  ] } })
}
const into = (project: EditorProject, from: EditorProject) => placeTake(project, from, { kind: 'beats', beatIds: ['b1', 'b2'], marks: [{ ms: 5000, beat: 1 }], extraCameraSlots: ['B', 'C', 'D'] }, info)
/** The asset each recorded clip shows. */
const shown = (project: EditorProject) => project.clips.filter((clip) => clip.assetId === 'screen-1').map((clip) => (clip.view!.main === 'screen' ? 'screen-1' : syncedTake(project, clip.view!.main, 'screen-1')?.assetId))

describe('a take with more than one camera', () => {
  it('keeps every extra camera as a source under its letter, on the screen clock', () => {
    const project = take()
    expect(project.sources).toEqual([
      { id: 'src-camera-b', kind: 'camera', name: 'Camera B', assetId: 'cam-b', sync: { screenAssetId: 'screen-1', offsetSeconds: 0.2 } },
      { id: 'src-camera-c', kind: 'camera', name: 'Camera C', assetId: 'cam-c', sync: { screenAssetId: 'screen-1', offsetSeconds: -0.3 } },
    ])
    expect(project.assets.map((asset) => asset.id)).toEqual(['screen-1', 'cam-a', 'cam-b', 'cam-c'])
  })

  it('opens on camera A when several recorded, and as before with one camera', () => {
    expect(take().clips[0]!.view).toEqual({ main: 'camera', bubble: false })
    expect(take({ extraCameras: [] }).clips[0]!.view).toEqual({ main: 'screen', bubble: true })
    expect(take({ camera: null }).clips[0]!.view).toEqual({ main: 'screen', bubble: false })
  })

  it('shows each scene through the camera it was planned for', () => {
    expect(shown(into(planned('camera:C', 'camera:B'), take()))).toEqual(['cam-c', 'cam-b'])
  })

  it('never shows camera C for camera B when B did not make it', () => {
    expect(shown(into(planned('camera:B', 'camera:C'), take({ extraCameras: [c] })))).toEqual(['cam-a', 'cam-c'])
  })

  it('brings an earlier take back through its own camera', () => {
    const project = into(planned('camera:C', 'screen'), take({ extraCameras: [c] }))
    expect(shown(takeForBeat(project, take({ extraCameras: [c] }), 'b1', 'session-1'))[0]).toBe('cam-c')
  })

  it('adds a camera that reached the Studio after the video was made', () => {
    const late = attachTakeTrack(take({ extraCameras: [c] }), 'screen-1', 'camera', b.asset, 0.2, 'B')!
    expect(late.sources?.map((source) => [source.name, source.assetId])).toEqual([['Camera C', 'cam-c'], ['Camera B', 'cam-b']])
    expect(late.presenterTrack?.assetId).toBe('cam-a')
  })
})
