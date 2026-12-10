/**
 * A made-up 30-second screen take in three 10-second clips (c1, c2, c3), with its microphone synced (voice-1..3, the
 * third quieter with a fade out), a camera beside it, a music bed, a sound effect, four text layers (D over c1, B over
 * c2, C from c2 into c3, A over c3), zoom automation, three beats and three markers. Shared by the storyline tests.
 */
import { applyOps } from '../ops'
import { defaultCaptions, defaultPresentation, EditorProjectSchema, neutralMotion, type EditorProject } from '../contracts'
import { neutralMotionVisual } from '../motion-contracts'
import { syncedAudioSegments } from '../take-project'

export const FPS = 30
const sha = (c: string) => c.repeat(64)

export function storylineFixture(): EditorProject {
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

