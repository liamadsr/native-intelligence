// @vitest-environment jsdom
/** "Shows" as pictures: what each camera and the screen had at that moment, for a clip, a scene or the whole video (../SourcePictures.tsx). Made-up files. */
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { buildTakeProject, type SyncedAsset } from '@/lib/studio/engine/take-project'
import { scheduleProject } from '@/lib/studio/engine/timeline'
import { StoryboardSchema } from '@/lib/studio/engine/storyboard'
import type { EditorAsset, EditorProject } from '@/lib/studio/engine/contracts'
import { pictureAt, pictureName } from '../source-pictures'
import { ShotControl } from '../ShotLanes'
import { ScenePicture } from '../SourcePictures'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const file = (n: number): EditorAsset => ({ id: `asset-${n}`, name: `File ${n}.mp4`, kind: 'video', file: `assets/${String(n).repeat(64)}.mp4`, sha256: String(n).repeat(64), bytes: 1000, width: 1920, height: 1080, sourceFps: 30, sourceFrames: 300, durationSeconds: 10, hasAudio: false, sourceCursorHidden: false })
const synced = (n: number, offsetSeconds = 0): SyncedAsset => ({ asset: file(n), offsetSeconds })
const take = (): EditorProject => buildTakeProject({ id: '11111111-1111-4111-8111-111111111111', title: 'Made up', media: { screen: file(1), camera: synced(2), microphone: null, systemAudio: null, extraCameras: [{ ...synced(3, 0.5), slot: 'B' }] } })
const mains = (p: EditorProject) => scheduleProject(p).map(s => s.clip.view!.main)

let root: Root | null = null, host: HTMLElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null })
/** The control over a video that really changes. */
function show(start: EditorProject, ui: (p: EditorProject, change: (fn: (p: EditorProject) => EditorProject) => void) => React.ReactElement | null) {
  let now = start
  function Page() { const [p, set] = React.useState(start); now = p; return ui(p, fn => set(fn)) }
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host); act(() => root!.render(<Page />))
  return { now: () => now, press: (words: string) => act(() => { const b = [...host!.querySelectorAll('button')].find(x => x.textContent === words); if (!b) throw new Error(`no ${words}`); b.click() }),
    pressed: () => [...host!.querySelectorAll('button[aria-pressed=true]')].map(b => b.textContent) }
}
const split = (p: EditorProject): EditorProject => { const [c] = p.clips; return { ...p, clips: [{ ...c!, trimEndSourceFrame: 150 }, { ...c!, id: 'clip-two', trimStartSourceFrame: 150 }] } }

describe('the pictures', () => {
  it('names the cameras by letter once there is more than one', () => {
    const p = take()
    expect(['camera', 'src-camera-b', 'screen'].map(id => pictureName(p, id as 'camera'))).toEqual(['Camera A', 'Camera B', 'Screen'])
    expect(pictureName({ ...p, sources: [] }, 'camera')).toBe('Camera')
  })
  it('takes each one from its own file at the same moment', () => {
    const p = take(), s = scheduleProject(p)[0]!
    expect(pictureAt(p, 'screen', s)).toEqual({ file: p.assets.find(a => a.id === 'asset-1')!.file, time: 5 })
    expect(pictureAt(p, 'src-camera-b', s)).toEqual({ file: p.assets.find(a => a.id === 'asset-3')!.file, time: 4.5 })
  })
})

describe('Shows, for a clip', () => {
  it('lists the cameras that recorded and the screen, and changes only the picked clip', () => {
    const p = split(take()), page = show(p, (now, change) => <ShotControl project={now} clipIds={[p.clips[0]!.id]} change={change} />)
    expect([...host!.querySelectorAll('[aria-label="Shows"] button')].map(b => b.textContent)).toEqual(['Camera A', 'Camera B', 'Screen'])
    page.press('Camera B')
    expect(mains(page.now())).toEqual(['src-camera-b', mains(p)[1]])
    expect(page.pressed()).toContain('Camera B')
    expect(host!.textContent).toContain('Both cameras are kept for the whole take, so you can change your mind later.')
  })
  it('uses it for the whole video when asked, at once and for the next choice', () => {
    const p = split(take()), page = show(p, (now, change) => <ShotControl project={now} clipIds={[now.clips[0]!.id]} change={change} />)
    page.press('Camera B'); page.press('The whole video')
    expect(new Set(mains(page.now()))).toEqual(new Set(['src-camera-b']))
    page.press('Screen')
    expect(new Set(mains(page.now()))).toEqual(new Set(['screen']))
  })
})

describe('a recorded scene’s picture', () => {
  it('lists the same pictures and changes only the scene’s stretch', () => {
    const p = take(), beat = { id: 'b1', startFrame: 0, durationFrames: 120, words: '', source: 'camera:A' as const, status: 'recorded' as const, takes: [{ sessionId: 's1', at: '2026-12-01T10:00:00.000Z', screenAssetId: 'asset-1' }] }
    const board: EditorProject = { ...p, storyboard: StoryboardSchema.parse({ beats: [beat] }) }
    const page = show(board, (now, change) => <ScenePicture project={now} beat={now.storyboard!.beats[0]!} change={change} />)
    page.press('Camera B')
    const now = page.now()
    expect(scheduleProject(now).map(s => [s.startFrame, s.clip.view!.main])).toEqual([[0, 'src-camera-b'], [120, 'camera']])
    expect(now.storyboard!.beats[0]!.source).toBe('camera:B')
    expect(page.pressed()).toEqual(['Camera B'])
  })
  it('is not offered before the scene has been recorded', () => {
    const p = take(), beat = StoryboardSchema.parse({ beats: [{ id: 'b1', startFrame: 0, durationFrames: 120, words: '', source: 'camera:A', status: 'planned' }] }).beats[0]!
    show(p, (now, change) => <ScenePicture project={now} beat={beat} change={change} fallback={<p>A list</p>} />)
    expect(host!.textContent).toBe('A list')
  })
})
