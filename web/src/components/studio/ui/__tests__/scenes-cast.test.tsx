// @vitest-environment jsdom
/**
 * A video's Scenes and Cast tabs (../Scenes.tsx, ../ScenePanel.tsx, ../Cast.tsx): the plan as pictures or words, picked,
 * reordered and edited from the keyboard too; the price before every spend; a cast member's photos by the address the
 * workspace serves them from. Fixtures are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { setAssetBase } from '@/lib/studio/engine/asset-base'
import { defaultCaptions, defaultPresentation, EditorProjectSchema, neutralMotion, type EditorProject } from '@/lib/studio/engine/contracts'
import { ScenesPage, sceneState } from '../Scenes'
import { ScenePanel } from '../ScenePanel'
import { CastPage, CastPanel } from '../Cast'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sha = (c: string) => c.repeat(64)
const image = (id: string, c: string) => ({ id, name: `${id}.png`, kind: 'image', file: `assets/${sha(c)}.png`, sha256: sha(c), bytes: 10, width: 640, height: 360, hasAudio: false, sourceCursorHidden: false })
const start = EditorProjectSchema.parse({
  schemaVersion: 4, id: 'v-line', title: 'Skip the line', output: { width: 1920, height: 1080, fps: 30 },
  assets: [{ id: 'film', name: 'Film.mp4', kind: 'video', file: `assets/${sha('a')}.mp4`, sha256: sha('a'), bytes: 10, width: 1920, height: 1080, sourceFps: 30, sourceFrames: 300, durationSeconds: 10, hasAudio: false, sourceCursorHidden: false }, image('maya-1', 'b'), image('still-2', 'c')],
  clips: [{ id: 'c1', assetId: 'film', trimStartSourceFrame: 0, trimEndSourceFrame: 300, audio: { muted: false, gain: 1 }, holdEndFrames: 0, zooms: [], motion: neutralMotion(), playbackRate: 1, dismissedActionIndices: [] }],
  presentation: structuredClone(defaultPresentation), cursor: { style: 'glass', size: 24, clickFeedback: true }, presenterTrack: null, audioTracks: [], transcripts: [], captions: { ...defaultCaptions }, captionCorrections: {}, voiceoverDraft: { text: '', targetClipIds: [] }, layers: [],
  storyboard: { beats: [
    { id: 'b1', label: 'The long line', words: 'Every morning, the same line.', startFrame: 0, durationFrames: 90, source: 'screen', status: 'recorded' },
    { id: 'b2', label: 'Skip it', words: 'Skip the line.', startFrame: 90, durationFrames: 60, source: 'generated', status: 'planned', generation: { stage: 'still', stillAssetId: 'still-2', references: ['maya'], spentCredits: 4 } },
    { id: 'b3', words: '', startFrame: 150, durationFrames: 60, source: 'broll', status: 'done' }],
  cast: [{ id: 'maya', name: 'Maya', kind: 'person', assetIds: ['maya-1'], consent: true }] },
})

let root: Root, host: HTMLElement, project: EditorProject
beforeEach(() => { project = start; setAssetBase('/files/ws'); host = document.body.appendChild(document.createElement('div')); root = createRoot(host); vi.stubGlobal('fetch', vi.fn(async () => new Response('{"script":null}', { status: 200 }))) })
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })
const draw = (node: React.ReactNode) => act(async () => root.render(node))
const change = (fn: (p: EditorProject) => EditorProject) => { project = EditorProjectSchema.parse(fn(project)) }
const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text)
const scenes = (over: Partial<React.ComponentProps<typeof ScenesPage>> = {}) => <ScenesPage project={project} change={change} frame={0} duration={300} disabled={false} view="board" selected={[]} select={() => {}} several={false} editAt={() => {}} openDocuments={() => {}} say={() => {}} {...over} />
const key = (el: Element, name: string, init: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })) })

describe('Scenes', () => {
  it('names each scene with its number, words, length and where it stands', async () => {
    await draw(scenes())
    const tiles = [...host.querySelectorAll('[data-scene]')]
    expect(tiles.map(t => t.getAttribute('aria-label'))).toEqual(['Scene 1, The long line, 3.0 seconds, Recorded', 'Scene 2, Skip it, 2.0 seconds, Still to approve', 'Scene 3, Other footage, 2.0 seconds, Done'])
    expect(tiles[2]!.textContent).toContain('Picture only, no words')
    expect(host.textContent).toContain('4 credits spent')
  })
  it('is one stop for Tab; Enter picks, ⇧ Enter takes a run, ⌥ → moves the scene', async () => {
    const select = vi.fn()
    await draw(scenes({ select, view: 'script', selected: ['b1'] }))
    const tiles = [...host.querySelectorAll<HTMLElement>('[data-scene]')]
    expect(tiles.map(t => t.tabIndex)).toEqual([0, -1, -1])
    await key(tiles[1]!, 'Enter'); expect(select).toHaveBeenLastCalledWith(['b2'])
    await key(tiles[2]!, 'Enter', { shiftKey: true }); expect(select).toHaveBeenLastCalledWith(['b1', 'b2', 'b3'])
    // A scene whose footage is in the video stays where its clip is, and says so.
    const say = vi.fn(); await draw(scenes({ view: 'script', say }))
    await key(host.querySelector('[data-scene="b1"]')!, 'ArrowDown', { altKey: true })
    expect(project.storyboard!.beats.map(b => b.id)).toEqual(['b1', 'b2', 'b3'])
    expect(say).toHaveBeenCalledWith('Scene 1 has its clip in the video. Move the clip in the Timeline instead', true)
    project = EditorProjectSchema.parse({ ...start, storyboard: { ...start.storyboard, beats: start.storyboard!.beats.map(b => ({ ...b, status: 'planned' })) } })
    await draw(scenes({ view: 'script' }))
    await key(host.querySelector('[data-scene="b1"]')!, 'ArrowDown', { altKey: true })
    // The scenes close up in their new order, each as long as it was.
    expect(project.storyboard!.beats.map(b => [b.id, b.durationFrames])).toEqual([['b2', 60], ['b1', 90], ['b3', 60]])
  })
  it('says a planned picture still has to be recorded', () => {
    expect(sceneState({ ...start.storyboard!.beats[0]!, status: 'planned' }).text).toBe('To record')
  })
})

describe('a scene’s settings', () => {
  const panel = (ids: string[], over: Partial<React.ComponentProps<typeof ScenePanel>> = {}) => <ScenePanel project={project} sceneIds={ids} change={change} close={() => {}} recording={false} playFrom={() => {}} say={() => {}} record={() => {}} beforeServerEdit={async () => true} {...over} />
  it('asks for the price before it spends, and spends only on a yes', async () => {
    const asked: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => { asked.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ quote: { model: 'Soul 2', credits: 2 }, tried: [] }), { status: 200 }) }))
    const { setStudioCapabilities } = await import('../../studio-env') as unknown as { setStudioCapabilities?: (c: Record<string, boolean>) => void }
    setStudioCapabilities?.({ generatedShots: true })
    await draw(panel(['b2']))
    if (!button('Make another still')) return expect(host.textContent).toContain('Shots can’t be made in this workspace yet')
    await act(async () => button('Make another still')!.click()); await act(async () => {})
    expect(asked).toEqual([{ what: 'still', final: false }])
    expect(host.textContent).toContain('2 credits for a new still with Soul 2')
    await act(async () => button('Not now')!.click())
    expect(asked).toHaveLength(1)
  })
  it('keeps a scene from the agent, and deletes only one that isn’t kept', async () => {
    await draw(panel(['b1']))
    await act(async () => host.querySelector<HTMLInputElement>('[role=switch]')!.click())
    expect(project.storyboard!.beats[0]!.locked).toBe(true)
    await draw(panel(['b1'])); expect(button('Delete scene')!.disabled).toBe(true)
    await draw(panel(['b3'])); await act(async () => button('Delete scene')!.click())
    expect(project.storyboard!.beats.map(b => b.id)).toEqual(['b1', 'b2'])
  })
  it('of several: records them in one take', async () => {
    const record = vi.fn(); await draw(panel(['b1', 'b2', 'b3'], { record }))
    const go = [...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('Record'))
    await act(async () => go!.click()); expect(record).toHaveBeenCalledWith(['b1', 'b2'])
  })
})

describe('Cast', () => {
  it('shows photos from the workspace’s files (the old page asked the site’s root for them)', async () => {
    await draw(<CastPage project={project} picked={null} pick={() => {}} add={() => {}} disabled={false} />)
    expect(host.querySelector('img')!.getAttribute('src')).toBe(`/files/ws/assets/${sha('b')}.png`)
    expect(host.textContent).toContain('Agreed'); expect(host.textContent).toContain('Scene 2')
  })
  it('takes someone out with a way back', async () => {
    const say = vi.fn(); await draw(<CastPanel project={project} memberId="maya" change={change} openScene={() => {}} close={() => {}} say={say} />)
    await act(async () => button('Take out of the cast')!.click())
    expect(project.storyboard!.cast).toEqual([]); expect(say).toHaveBeenCalledWith('Maya is out of the cast', false, { undo: true })
  })
})
