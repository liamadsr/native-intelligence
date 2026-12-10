/**
 * Editing the main storyline like a real video editor (../storyline.ts): deleting, trimming, moving and cutting clips
 * carries everything on the timeline with them, and every result is a valid project. A made-up 30-second screen take
 * in three 10-second clips, with its microphone synced, a camera beside it, music, a sound effect, text layers,
 * zoom automation, beats and markers.
 */
import { describe, expect, it } from 'vitest'
import { EditorProjectSchema, type EditorProject } from '../contracts'
import { scheduleProject, projectDuration } from '../timeline'
import { syncLabel } from '../take-project'
import { FPS, storylineFixture as base } from './storyline-fixture'
import { bladeAll, bladeClips, deleteSelection, dropIndex, edgeRoom, editPoints, mapFrame, moveClips, moveSpan, rippleDelete, rippleTrim, rippleTrimBy, rollEdit, slideClip, slipClip, timeMap, trimToFrame } from '../storyline'
import { deleteTimelineRanges } from '../transcript'
import { marqueeItems, timelineSpans } from '../timeline-selection'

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

  it('drops after every other clip whose middle the dragged block’s middle has passed', () => {
    const p = base()
    // c1 dragged right: it stays first until its middle passes c2's (450), then c3's (750).
    expect(dropIndex(p, ['c1'], 154)).toBe(0)
    expect(dropIndex(p, ['c1'], 460)).toBe(1)
    expect(dropIndex(p, ['c1'], 760)).toBe(2)
    // c3 dragged left: before c2 once past its middle, first once past c1's.
    expect(dropIndex(p, ['c3'], 449)).toBe(1)
    expect(dropIndex(p, ['c3'], 150)).toBe(0)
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

describe("the take's synced sound keeps the person's own edits", () => {
  const mic = (p: EditorProject) => p.audioTracks.find(t => t.id === 'voice')!.segments
  const editMic = (p: EditorProject, fn: (segments: ReturnType<typeof mic>) => ReturnType<typeof mic>) =>
    valid({ ...p, audioTracks: p.audioTracks.map(t => t.id === 'voice' ? { ...t, segments: fn(t.segments) } : t) })

  it('keeps a trimmed head trimmed through an edit elsewhere', () => {
    const p = editMic(base(), segments => segments.map(s => s.id === 'voice-2' ? { ...s, startFrame: 360, trimStartSeconds: 12 } : s))
    const q = valid(slipClip(p, 'c3', 30))
    expect(mic(q).find(s => s.id === 'voice-2')).toMatchObject({ startFrame: 360, trimStartSeconds: 12, trimEndSeconds: 20 })
    // Lengthening that clip's head does not bring back the sound cut from it.
    expect(mic(valid(rippleTrimBy(p, 'c2', 'start', -30))).map(s => [s.id, s.startFrame, s.trimStartSeconds])).toContainEqual(['voice-2', 390, 12])
  })

  it('keeps a deleted piece deleted', () => {
    const p = editMic(base(), segments => segments.filter(s => s.id !== 'voice-2'))
    expect(voice(valid(rippleTrimBy(p, 'c3', 'end', -30)))).toEqual([[0, 0, 10], [600, 20, 29]])
    expect(voice(valid(moveClips(p, ['c2'], 0)))).toEqual([[300, 0, 10], [600, 20, 30]])
  })

  it('keeps a split and each half its own gain, wherever the clip goes', () => {
    const p = editMic(base(), segments => segments.flatMap(s => s.id !== 'voice-2' ? [s] : [{ ...s, trimEndSeconds: 15, gain: 0.8 }, { ...s, id: 'voice-2b', startFrame: 450, trimStartSeconds: 15, gain: 0.3 }]))
    const q = valid(moveClips(p, ['c2'], 0))
    expect(mic(q).filter(s => s.startFrame < 300).map(s => [s.id, s.startFrame, s.trimStartSeconds, s.trimEndSeconds, s.gain])).toEqual([['voice-2', 0, 10, 15, 0.8], ['voice-2b', 150, 15, 20, 0.3]])
  })

  it('gives footage an edit newly shows its sound', () => {
    expect(voice(valid(rippleTrimBy(base(), 'c3', 'start', -30)))).toEqual([[0, 0, 10], [300, 10, 20], [600, 19, 30]])
  })

  it("gives each piece its own gain, fades and id when a clip's head grows into the clip before it", () => {
    for (const p of [rollEdit(base(), 'c2', -9), rippleTrimBy(base(), 'c3', 'start', -9)]) {
      const last = mic(valid(p)).at(-1)!
      expect(last).toMatchObject({ id: 'voice-3', gain: 0.5, fadeOutSeconds: 0.5, trimStartSeconds: 19.7, trimEndSeconds: 30 })
      expect(mic(p).filter(s => s.id === 'voice-2')).toHaveLength(1)
    }
    expect(mic(valid(slipClip(base(), 'c3', -9))).at(-1)).toMatchObject({ id: 'voice-3', gain: 0.5, trimStartSeconds: 19.7 })
  })
})

describe('a clip that holds its last picture', () => {
  /** A made-up blank-canvas ad: ten seconds of picture, then ten held. */
  const held = () => {
    const p = base()
    return valid({ ...p, clips: [{ ...p.clips[0]!, holdEndFrames: 300 }], presenterTrack: null, audioTracks: p.audioTracks.filter(t => t.id !== 'voice'),
      storyboard: undefined, markers: [], layers: p.layers!.filter(l => l.name === 'D' || l.name === 'B'), automation: undefined, voiceoverDraft: { ...p.voiceoverDraft, targetClipIds: [] } })
  }

  it('shortens and lengthens the hold from its end edge, keeping what sits on it', () => {
    const q = valid(rippleTrimBy(held(), 'c1', 'end', -30))
    expect([projectDuration(q), q.clips[0]!.holdEndFrames, q.clips[0]!.trimEndSourceFrame]).toEqual([570, 270, 300])
    expect([span(q, 'D'), span(q, 'B')]).toEqual([[60, 120], [330, 420]])
    const r = valid(rippleTrimBy(held(), 'c1', 'end', 60))
    expect([projectDuration(r), r.clips[0]!.holdEndFrames, span(r, 'B')]).toEqual([660, 360, [330, 420]])
  })

  it('trims into the picture once the hold is gone, to exactly the frame asked', () => {
    const q = valid(trimToFrame(held(), 'end', 200))
    expect([projectDuration(q), q.clips[0]!.holdEndFrames, q.clips[0]!.trimEndSourceFrame]).toEqual([200, 0, 200])
    expect([span(q, 'D'), span(q, 'B')]).toEqual([[60, 120], null])
  })

  it('lets its end edge go back through the hold and on into the picture', () => {
    const s = scheduleProject(held())[0]!
    const [left, right] = edgeRoom(s, 'end', FPS)
    expect(left).toBeLessThan(-300)
    expect(right).toBeGreaterThan(0)
  })
})

describe('the camera beside the screen', () => {
  it('shows the screen on clips that showed the camera once none of the camera is left', () => {
    const p0 = base()
    const p = valid({ ...p0, presenterTrack: { ...p0.presenterTrack!, segments: [{ ...p0.presenterTrack!.segments[0]!, startFrame: 300, endFrame: 600, sourceStartFrame: 300 }] },
      clips: p0.clips.map(c => c.id === 'c1' ? { ...c, view: { main: 'camera', bubble: false } } : c) })
    const q = valid(rippleDelete(p, ['c2']))
    expect(q.presenterTrack).toBeNull()
    expect(q.clips.find(c => c.id === 'c1')!.view).toMatchObject({ main: 'screen', bubble: false })
  })
})

describe('markers through a range delete', () => {
  it('go with the frames cut and move up with the rest', () => {
    const p = valid(deleteTimelineRanges(base(), [{ startFrame: 400, endFrame: 500 }]))
    expect(p.markers!.map(m => [m.id, m.frame])).toEqual([['m1', 120], ['m3', 590]])
  })
})


describe('cutting everything at two points and deleting what lies between', () => {
  const cutTwice = () => { let n = 0; const once = bladeAll(base(), 360, () => `cut-${++n}`).project; return valid(bladeAll(once, 480, () => `cut-${++n}`).project) }
  const music = (p: EditorProject) => p.audioTracks.find(t => t.id === 'music')!.segments.map(s => [s.startFrame, s.trimStartSeconds, s.trimEndSeconds])
  const between = (p: EditorProject) => scheduleProject(p).filter(s => s.startFrame === 360).map(s => s.clip.id)

  it('takes that stretch out of every track at once, the music too', () => {
    const p = cutTwice(), lanes = new Set(timelineSpans(p).map(s => s.lane))
    // Everything between the two cuts, as a rubber band across every lane picks it (the clip lane picks the clip).
    const items = marqueeItems(p, 360, 479, lanes)
    const after = valid(deleteSelection(p, between(p), items))
    expect(projectDuration(after)).toBe(780)
    expect(scheduleProject(after).map(s => [s.startFrame, s.clip.trimStartSourceFrame])).toEqual([[0, 0], [300, 300], [360, 480], [480, 600]])
    // Text B keeps its piece before the first cut; the text after the second cut moves up 120 frames with its picture.
    expect(after.layers!.filter(l => l.name === 'B').map(l => [l.startFrame, l.endFrame])).toEqual([[330, 360]])
    expect([span(after, 'C'), span(after, 'A'), span(after, 'D')]).toEqual([[420, 540], [510, 570], [60, 120]])
    // The music loses the same 4 seconds and closes up; the microphone stays in step with its picture.
    expect(music(after)).toEqual([[0, 0, 12], [360, 16, 30]])
    expect(voice(after)).toEqual([[0, 0, 10], [300, 10, 12], [360, 16, 20], [480, 20, 30]])
    expect(after.audioTracks.find(t => t.id === 'sfx')!.segments[0]!.startFrame).toBe(630)
    // The marker in the cut goes, the beat over it shrinks, and the rest move up.
    expect(after.markers!.map(m => [m.id, m.frame])).toEqual([['m1', 120], ['m3', 570]])
    expect(after.storyboard!.beats.map(b => [b.id, b.startFrame, b.durationFrames])).toEqual([['b1', 0, 300], ['b2', 300, 180], ['b3', 480, 300]])
  })

  it('does the same when only the clip between the cuts is deleted: what sits on it goes with it', () => {
    const p = cutTwice(), after = valid(deleteSelection(p, between(p), []))
    expect(projectDuration(after)).toBe(780)
    expect(music(after)).toEqual([[0, 0, 12], [360, 16, 30]])
    expect(after.layers!.filter(l => l.name === 'B').map(l => [l.startFrame, l.endFrame])).toEqual([[330, 360]])
  })

  it('leaves the music where it is when none of it lies wholly under the deleted picture', () => {
    const before = base(), after = valid(deleteSelection(before, ['c2'], []))
    expect(projectDuration(after)).toBe(600)
    expect(music(after)).toEqual(music(before))
  })

  it('with only items selected, lifts them and leaves the film as long as it was', () => {
    const p = cutTwice(), items = marqueeItems(p, 360, 479, new Set(timelineSpans(p).map(s => s.lane))), after = valid(deleteSelection(p, [], items))
    expect(projectDuration(after)).toBe(900)
    expect(music(after)).toEqual([[0, 0, 12], [480, 16, 30]])
  })
})
