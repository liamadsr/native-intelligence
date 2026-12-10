/**
 * Editing the main storyline like a real video editor (../storyline.ts): deleting, trimming, moving and cutting clips
 * carries everything on the timeline with them, and every result is a valid project. A made-up 30-second screen take
 * in three 10-second clips, with its microphone synced, a camera beside it, music, a sound effect, text layers,
 * zoom automation, beats and markers.
 */
import { describe, expect, it } from 'vitest'
import { applyOps } from '../ops'
import { defaultCaptions, defaultPresentation, EditorProjectSchema, neutralMotion, type EditorProject } from '../contracts'
import { neutralMotionVisual } from '../motion-contracts'
import { scheduleProject, projectDuration } from '../timeline'
import { syncLabel, syncedAudioSegments } from '../take-project'
import { bladeAll, bladeClips, dropIndex, editPoints, mapFrame, moveClips, moveSpan, rippleDelete, rippleTrim, rippleTrimBy, rollEdit, slideClip, slipClip, timeMap, trimToFrame } from '../storyline'

const FPS = 30
const sha = (c: string) => c.repeat(64)

function base(): EditorProject {
  const project = EditorProjectSchema.parse({
    schemaVersion: 4, id: 'made-up-video', title: 'Fernhill walkthrough', output: { width: 1920, height: 1080, fps: FPS },
    assets: [
      { id: 'screen', name: 'Screen.mp4', kind: 'video', file: `assets/${sha('a')}.mp4`, sha256: sha('a'), bytes: 1, width: 1920, height: 1080, sourceFps: FPS, sourceFrames: 1200, durationSeconds: 40, hasAudio: false, sourceCursorHidden: false },
      { id: 'camera', name: 'Camera.mp4', kind: 'video', file: `assets/${sha('b')}.mp4`, sha256: sha('b'), bytes: 1, width: 1280, height: 720, sourceFps: FPS, sourceFrames: 1200, durationSeconds: 40, hasAudio: false, sourceCursorHidden: false },
      { id: 'mic', name: 'Microphone.m4a', kind: 'audio', file: `assets/${sha('c')}.m4a`, sha256: sha('c'), bytes: 1, durationSeconds: 40, hasAudio: true, sourceCursorHidden: false },
      { id: 'bed', name: 'Bed.mp3', kind: 'audio', file: `assets/${sha('d')}.mp3`, sha256: sha('d'), bytes: 1, durationSeconds: 40, hasAudio: true, sourceCursorHidden: false },
      { id: 'whoosh', name: 'Whoosh.wav', kind: 'audio', file: `assets/${sha('e')}.wav`, sha256: sha('e'), bytes: 1, durationSeconds: 1, hasAudio: true, sourceCursorHidden: false },
    ],
    clips: ['c1', 'c2', 'c3'].map((id, i) => ({ id, assetId: 'screen', trimStartSourceFrame: i * 300, trimEndSourceFrame: (i + 1) * 300, audio: { muted: false, gain: 1 },
      holdEndFrames: 0, zooms: [], motion: neutralMotion(), playbackRate: 1, dismissedActionIndices: [] })),
    presentation: structuredClone(defaultPresentation), cursor: { style: 'glass', size: 24, clickFeedback: true },
    audioTracks: [
      { id: 'music', name: 'Music', role: 'music', gain: 1, muted: false, segments: [{ id: 'bed-1', assetId: 'bed', startFrame: 0, trimStartSeconds: 0, trimEndSeconds: 30 }] },
      { id: 'sfx', name: 'Effects', role: 'sfx', gain: 1, muted: false, segments: [{ id: 'whoosh-1', assetId: 'whoosh', startFrame: 750, trimStartSeconds: 0, trimEndSeconds: 1 }] },
    ],
    presenterTrack: { id: 'presenter', assetId: 'camera', audio: { muted: false, gain: 1 }, segments: [{ id: 'cam', startFrame: 0, endFrame: 900, sourceStartFrame: 0, visual: structuredClone(neutralMotionVisual), tracks: [] }] },
    transcripts: [], captions: { ...defaultCaptions }, captionCorrections: {}, voiceoverDraft: { text: '', targetClipIds: ['c2'] },
    automation: { lanes: [{ param: 'zoom', points: [{ frame: 150, value: 1.2 }, { frame: 450, value: 1.4 }, { frame: 750, value: 1.1 }] }] },
    layers: [],
    storyboard: { beats: [
      { id: 'b1', words: 'Open the inbox', startFrame: 0, durationFrames: 300, source: 'screen', status: 'recorded' },
      { id: 'b2', words: 'Filter the noise', startFrame: 300, durationFrames: 300, source: 'screen', status: 'recorded' },
      { id: 'b3', words: 'Send the reply', startFrame: 600, durationFrames: 300, source: 'screen', status: 'recorded' },
    ] },
    markers: [{ id: 'm1', frame: 120 }, { id: 'm2', frame: 450, name: 'Filter' }, { id: 'm3', frame: 690 }],
  })
  // The microphone, synced to the screen take (one piece under each clip), the third piece quieter with a fade out.
  const mic = project.assets.find(a => a.id === 'mic')!
  const pieces = syncedAudioSegments(project, 'screen', mic, 0).map((s, i) => i === 2 ? { ...s, id: 'voice-3', gain: 0.5, fadeOutSeconds: 0.5 } : { ...s, id: `voice-${i + 1}` })
  const withVoice = { ...project, audioTracks: [{ id: 'voice', name: 'Microphone', role: 'voiceover' as const, gain: 1, muted: false, segments: pieces }, ...project.audioTracks] }
  // Text: over c1, over c2 alone, from c2 into c3, over c3.
  const { project: withText } = applyOps(withVoice, [
    { op: 'add_text', args: { text: 'Inbox', at: 2, duration: 2, name: 'D' } },
    { op: 'add_text', args: { text: 'Noise', at: 11, duration: 3, name: 'B' } },
    { op: 'add_text', args: { text: 'Then reply', at: 18, duration: 4, name: 'C' } },
    { op: 'add_text', args: { text: 'Sent', at: 21, duration: 2, name: 'A' } },
  ])
  return EditorProjectSchema.parse(withText)
}

const layer = (p: EditorProject, name: string) => p.layers?.find(l => l.name === name)
const span = (p: EditorProject, name: string) => { const l = layer(p, name); return l ? [l.startFrame, l.endFrame] : null }
const voice = (p: EditorProject) => p.audioTracks.find(t => t.id === 'voice')!.segments.map(s => [s.startFrame, s.trimStartSeconds, s.trimEndSeconds])
const valid = (p: EditorProject) => { const result = EditorProjectSchema.safeParse(p); if (!result.success) throw new Error(result.error.issues[0]?.message); return p }

describe('the fixture', () => {
  it('is a valid 30-second film with its pieces where the tests expect them', () => {
    const p = base()
    expect(projectDuration(p)).toBe(900)
    expect([span(p, 'D'), span(p, 'B'), span(p, 'C'), span(p, 'A')]).toEqual([[60, 120], [330, 420], [540, 660], [630, 690]])
    expect(voice(p)).toEqual([[0, 0, 10], [300, 10, 20], [600, 20, 30]])
  })
})

describe('rippleDelete', () => {
  it('closes the gap and carries everything attached to the clips after it', () => {
    const before = base(), p = valid(rippleDelete(before, ['c2']))
    expect(p.clips.map(c => c.id)).toEqual(['c1', 'c3'])
    expect(projectDuration(p)).toBe(600)
    // Text over c3 moves up with it; text over c2 alone goes; text that started on c2 starts at the cut with the rest of it.
    expect(span(p, 'A')).toEqual([330, 390])
    expect(span(p, 'B')).toBeNull()
    expect(span(p, 'C')).toEqual([300, 360])
    expect(span(p, 'D')).toEqual([60, 120])
    // The sound effect on c3 moves with it; the music bed stays where it is.
    expect(p.audioTracks.find(t => t.id === 'sfx')!.segments[0]!.startFrame).toBe(450)
    expect(p.audioTracks.find(t => t.id === 'music')!.segments).toEqual(before.audioTracks.find(t => t.id === 'music')!.segments)
    // The microphone is rebuilt under the clips that are left, the third piece keeping its id, gain and fade.
    expect(voice(p)).toEqual([[0, 0, 10], [300, 20, 30]])
    expect(p.audioTracks.find(t => t.id === 'voice')!.segments[1]).toMatchObject({ id: 'voice-3', gain: 0.5, fadeOutSeconds: 0.5 })
    // Content tied to frames: c2's zoom point, beat and marker go; c3's move up.
    expect(p.automation!.lanes[0]!.points.map(pt => pt.frame)).toEqual([150, 450])
    expect(p.storyboard!.beats.map(b => [b.id, b.startFrame, b.durationFrames])).toEqual([['b1', 0, 300], ['b3', 300, 300]])
    expect(p.markers!.map(m => [m.id, m.frame])).toEqual([['m1', 120], ['m3', 390]])
    // The camera beside the screen loses c2's stretch and plays c3's under c3.
    expect(p.presenterTrack!.segments.map(s => [s.startFrame, s.endFrame, s.sourceStartFrame])).toEqual([[0, 300, 0], [300, 600, 600]])
    expect(new Set(p.presenterTrack!.segments.map(s => s.id)).size).toBe(2)
    expect(p.voiceoverDraft.targetClipIds).toEqual([])
  })

  it('deletes several clips in one step and never the last one', () => {
    const p = valid(rippleDelete(base(), ['c1', 'c3']))
    expect(p.clips.map(c => c.id)).toEqual(['c2'])
    expect(span(p, 'B')).toEqual([30, 120])
    expect(() => rippleDelete(base(), ['c1', 'c2', 'c3'])).toThrow(/at least one clip/)
  })

  it('returns the same project when nothing is deleted', () => {
    const p = base()
    expect(rippleDelete(p, ['nope'])).toBe(p)
  })
})

describe('rippleTrim', () => {
  it('shortening a clip pulls the clips after it in, with what is attached to them', () => {
    const p = valid(rippleTrimBy(base(), 'c1', 'end', -60))
    expect(scheduleProject(p).map(s => s.startFrame)).toEqual([0, 240, 540])
    expect(span(p, 'A')).toEqual([570, 630])
    expect(span(p, 'D')).toEqual([60, 120])
    expect(voice(p)).toEqual([[0, 0, 8], [240, 10, 20], [540, 20, 30]])
    expect(p.markers!.map(m => m.frame)).toEqual([120, 390, 630])
  })

  it('trimming the start cuts the head off what started in the trimmed frames', () => {
    const p = valid(rippleTrimBy(base(), 'c2', 'start', 60))
    expect(projectDuration(p)).toBe(840)
    // B started at 330, inside the 60 trimmed frames [300, 360): it starts at the cut, 30 frames shorter.
    expect(span(p, 'B')).toEqual([300, 360])
    expect(span(p, 'A')).toEqual([570, 630])
    expect(p.storyboard!.beats.map(b => [b.startFrame, b.durationFrames])).toEqual([[0, 300], [300, 240], [540, 300]])
  })

  it('lengthening a clip pushes the clips after it out', () => {
    const before = base()
    const shortened = rippleTrim(before, 'c1', 0, 240)
    const p = valid(rippleTrimBy(shortened, 'c1', 'end', 30))
    expect(p.clips[0]!.trimEndSourceFrame).toBe(270)
    expect(scheduleProject(p).map(s => s.startFrame)).toEqual([0, 270, 570])
    expect(span(p, 'A')).toEqual([600, 660])
  })

  it('returns the same project for no change', () => {
    const p = base()
    expect(rippleTrim(p, 'c1', 0, 300)).toBe(p)
    expect(rippleTrimBy(p, 'c1', 'end', 0)).toBe(p)
  })

  it('trims to the playhead (⌥[ and ⌥])', () => {
    const start = valid(trimToFrame(base(), 'start', 100))
    expect(start.clips[0]!.trimStartSourceFrame).toBe(100)
    expect(projectDuration(start)).toBe(800)
    const end = valid(trimToFrame(base(), 'end', 450))
    expect(end.clips[1]!.trimEndSourceFrame).toBe(450)
    expect(projectDuration(end)).toBe(750)
    expect(trimToFrame(base(), 'end', 300)).toStrictEqual(base())
  })
})

describe('moveClips', () => {
  it('moves a clip with everything on it, the others closing up around it', () => {
    const p = valid(moveClips(base(), ['c3'], 0))
    expect(p.clips.map(c => c.id)).toEqual(['c3', 'c1', 'c2'])
    expect(span(p, 'A')).toEqual([30, 90])
    expect(span(p, 'D')).toEqual([360, 420])
    expect(span(p, 'B')).toEqual([630, 720])
    expect(p.audioTracks.find(t => t.id === 'sfx')!.segments[0]!.startFrame).toBe(150)
    // The voice follows its picture.
    expect(voice(p)).toEqual([[0, 20, 30], [300, 0, 10], [600, 10, 20]])
    // The camera's pieces follow theirs too, in time order.
    expect(p.presenterTrack!.segments.map(s => [s.startFrame, s.endFrame, s.sourceStartFrame])).toEqual([[0, 300, 600], [300, 600, 0], [600, 900, 300]])
    expect(p.storyboard!.beats.map(b => b.id)).toEqual(['b3', 'b1', 'b2'])
  })

  it('drops where the pointer is: before the first clip whose middle is after it', () => {
    const p = base()
    expect(dropIndex(p, ['c1'], 0)).toBe(0)
    expect(dropIndex(p, ['c1'], 160)).toBe(1)
    expect(dropIndex(p, ['c1'], 599)).toBe(2)
    expect(moveClips(p, ['c1'], 0)).toBe(p)
  })
})

describe('blade', () => {
  it('cuts the clip under the playhead without moving anything (⌘B)', () => {
    const before = base(), { project: p, created } = bladeClips(before, 450)
    valid(p)
    expect(created).toHaveLength(1)
    expect(p.clips.map(c => c.trimStartSourceFrame)).toEqual([0, 300, 450, 600])
    expect(projectDuration(p)).toBe(900)
    expect(p.layers).toEqual(before.layers)
  })

  it('cuts only the selected clips when some are', () => {
    expect(bladeClips(base(), 450, ['c1']).created).toEqual([])
  })

  it('cuts everything under the playhead (⇧⌘B)', () => {
    let n = 0
    const { project: p, cuts } = bladeAll(base(), 360, () => `cut-${++n}`)
    valid(p)
    // The clip, the microphone piece, the music bed and text B.
    expect(cuts).toBe(4)
    expect(p.layers!.filter(l => l.name === 'B')).toHaveLength(2)
  })
})

describe('roll, slip and slide', () => {
  it('rolls an edit: one clip ends later, the next starts later, nothing else moves', () => {
    const before = base(), p = valid(rollEdit(before, 'c1', 30))
    expect(p.clips.map(c => [c.trimStartSourceFrame, c.trimEndSourceFrame])).toEqual([[0, 330], [330, 600], [600, 900]])
    expect(projectDuration(p)).toBe(900)
    expect(p.layers).toEqual(before.layers)
    expect(voice(p)).toEqual([[0, 0, 11], [330, 11, 20], [600, 20, 30]])
  })

  it('a roll stops where a clip runs out of footage', () => {
    const p = valid(rollEdit(base(), 'c2', 900))
    // c3 can give at most all but one frame of itself; c2 could take more.
    expect(projectDuration(p)).toBe(900)
    expect(p.clips[2]!.trimEndSourceFrame - p.clips[2]!.trimStartSourceFrame).toBe(1)
  })

  it('slips a clip: later footage in the same place, its length and the timeline unchanged', () => {
    const before = base(), p = valid(slipClip(before, 'c2', 60))
    expect(p.clips[1]).toMatchObject({ trimStartSourceFrame: 360, trimEndSourceFrame: 660 })
    expect(projectDuration(p)).toBe(900)
    expect(p.layers).toEqual(before.layers)
    expect(voice(p)[1]).toEqual([300, 12, 22])
  })

  it('slips no further than the recording', () => {
    const p = valid(slipClip(base(), 'c3', 10_000))
    expect(p.clips[2]).toMatchObject({ trimStartSourceFrame: 900, trimEndSourceFrame: 1200 })
  })

  it('slides a clip between its neighbours, taking what is on it along', () => {
    const p = valid(slideClip(base(), 'c2', 30))
    expect(p.clips.map(c => [c.trimStartSourceFrame, c.trimEndSourceFrame])).toEqual([[0, 330], [300, 600], [630, 900]])
    expect(scheduleProject(p).map(s => s.startFrame)).toEqual([0, 330, 630])
    expect(span(p, 'B')).toEqual([360, 450])
    expect(span(p, 'A')).toEqual([630, 690])
  })

  it('does nothing without both neighbours', () => {
    const p = base()
    expect(slideClip(p, 'c1', 30)).toBe(p)
    expect(rollEdit(p, 'c3', 30)).toBe(p)
  })
})

describe('the time map', () => {
  it('maps kept frames, drops cut ones and moves frames after the end with it', () => {
    const before = base(), after = rippleDelete(before, ['c2']), map = timeMap(before, after)
    expect(mapFrame(map, 10)).toBe(10)
    expect(mapFrame(map, 450)).toBeNull()
    expect(mapFrame(map, 610)).toBe(310)
    expect(mapFrame(map, 950)).toBe(650)
    expect(moveSpan(map, 450, 500)).toBeNull()
    expect(moveSpan(map, 450, 700)).toEqual({ start: 300, end: 400, cut: 150 })
  })

  it('lists the storyline’s edit points', () => {
    expect(editPoints(base())).toEqual([0, 300, 600, 900])
  })
})

describe('sound timing', () => {
  it('keeps the voice in sync after every kind of edit', () => {
    const checks = [rippleDelete(base(), ['c1']), rippleTrimBy(base(), 'c3', 'start', 45), moveClips(base(), ['c1'], 3), slipClip(base(), 'c1', 30), rollEdit(base(), 'c2', -45)]
    for (const p of checks) {
      valid(p)
      const pieces = p.audioTracks.find(t => t.id === 'voice')!.segments
      for (const s of scheduleProject(p)) {
        const piece = pieces.find(v => v.startFrame === s.startFrame)!
        expect(piece.trimStartSeconds).toBeCloseTo(s.clip.trimStartSourceFrame / FPS, 5)
        expect(piece.trimEndSeconds).toBeCloseTo(s.clip.trimEndSourceFrame / FPS, 5)
      }
    }
  })
})

describe('a project without anything attached', () => {
  it('edits clips alone', () => {
    const plain: EditorProject = { ...base(), audioTracks: [], layers: undefined, automation: undefined, storyboard: undefined, markers: undefined, presenterTrack: null }
    const p = valid(rippleDelete(plain, ['c1']))
    expect(p.clips.map(c => c.id)).toEqual(['c2', 'c3'])
    expect(p.layers).toBeUndefined()
    expect(syncLabel('screen', 0)).toMatch(/^sync:/)
  })
})
