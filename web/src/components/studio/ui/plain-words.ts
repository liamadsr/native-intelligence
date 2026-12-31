import type { Check } from '@/lib/studio/engine/checklist';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { beatEnd, sortBeats } from '@/lib/studio/engine/storyboard';

/**
 * The checks before an export (engine/checklist.ts, which the agent reads too) in the person's words. The check's own
 * sentence stays as the agent has it; here "beat" is a scene, a scene is named by its number, and each problem has the
 * button that goes to its fix.
 */
export const CHECK_NAMES: Record<string, string> = { Takes: 'Takes', 'Generated shots': 'Generated shots', 'Words fit': 'Words fit', 'Readable text': 'Readable text', 'No flashes': 'No flashes', 'Face clear': 'Faces clear', 'Clear of you': 'Nothing over you', 'Text legible': 'Text you can read', 'Visual check': 'How it looks', Rhythm: 'Rhythm', Sound: 'Sound' };
export const checkName = (check: string) => CHECK_NAMES[check] ?? check;

export type Fix = { label: string } & ({ to: 'scene'; id: string } | { to: 'time'; frame: number } | { to: 'sound' } | { to: 'agent'; ask: string });
export interface Problem { title: string; detail: string; fix: Fix | null }

const sentence = (text: string) => { const t = text.trim().replace(/\s*;\s*/g, '. ').replace(/(^|\. )([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()); return /[.?!…]$/.test(t) ? t : `${t}.`; };
export const plainWords = (text: string) => text.replace(/\bStoryboard track\b/g, 'Scenes tab').replace(/\bbeats\b/g, 'scenes').replace(/\bbeat\b/g, 'scene').replace(/\bBeats\b/g, 'Scenes').replace(/\bBeat\b/g, 'Scene');

/** One failed check as a row: what is wrong, why it matters, and where its button goes. */
export function problemOf(project: EditorProject, check: Check): Problem {
  const fps = project.output.fps, beats = sortBeats(project.storyboard?.beats ?? []), frame = check.at === undefined ? null : Math.round(check.at * fps);
  // The check gives its time to a tenth of a second: the scene is the one that starts nearest to it.
  const index = frame === null ? -1 : beats.findIndex(b => Math.abs(b.startFrame - frame) <= Math.ceil(fps * 0.06)), beat = beats[index], n = index + 1;
  const scene: Fix | null = beat ? { to: 'scene', id: beat.id, label: `Open scene ${n}` } : null, time: Fix | null = frame === null ? null : { to: 'time', frame, label: 'Show me' };
  const rest = sentence(plainWords(check.detail));
  if (beat) {
    if (check.check === 'Takes') return { title: `Scene ${n} still needs recording`, detail: beat.label ?? 'It has no take yet.', fix: scene };
    if (check.check === 'Generated shots') { const stage = beat.generation?.stage;
      return stage === 'still' ? { title: `Scene ${n} has a new still`, detail: 'Say yes to it and the clip can be made from it.', fix: { ...scene!, label: 'Look at it' } }
        : stage === 'clip' ? { title: `Scene ${n} has a draft clip`, detail: 'Make the final one when you like how it moves.', fix: scene }
        : { title: `Scene ${n} has no clip yet`, detail: stage === 'still-approved' ? 'Its still is approved, so the clip can be made from it.' : 'Your agent can make its shot.', fix: scene }; }
    if (check.check === 'Words fit') { const m = /(\d+) words in ([\d.]+) s \(about (\d+) fit\)/.exec(check.detail);
      if (m) { const over = Number(m[1]) - Number(m[3]); return { title: `Scene ${n} has ${NUMBER[over] ?? over} ${over === 1 ? 'word' : 'words'} too many`, detail: `Its ${m[2]} seconds hold about ${NUMBER[Number(m[3])] ?? m[3]} ${m[3] === '1' ? 'word' : 'words'}.`, fix: scene }; } }
  }
  if (check.check === 'Sound') return /music/.test(check.detail) ? { title: 'There is no music', detail: 'Add a track under the video, or leave it if you want it quiet.', fix: { to: 'sound', label: 'Add music' } }
    : { title: 'The loudness isn’t set', detail: 'Websites and apps play videos at about the same loudness.', fix: { to: 'sound', label: 'Set it' } };
  if (check.check === 'Visual check') return { title: 'Nobody has looked at this version yet', detail: 'Your agent can look for text that is too small and anything over a face.', fix: { to: 'agent', label: 'Ask your agent', ask: 'Look at this video and check nothing covers a face and all the text can be read.' } };
  const over = frame === null ? undefined : beats.find(b => frame >= b.startFrame && frame < beatEnd(b));
  return { title: checkName(check.check), detail: rest, fix: time ?? (over ? { to: 'scene', id: over.id, label: 'Open scene' } : null) };
}
const NUMBER: Record<number, string> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };
export const inWords = (n: number) => NUMBER[n] ?? String(n);
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Scenes 4 and 5, in one take. Next line marks where each one starts.": what a recording into scenes fills. */
export function scenesInOneTake(beats: NonNullable<EditorProject['storyboard']>['beats'], ids: string[]): string {
  const all = sortBeats(beats), numbers = all.flatMap((b, i) => ids.includes(b.id) ? [i + 1] : []);
  if (numbers.length < 2) return `Your take goes into scene ${numbers[0] ?? 1}.`;
  return `Scenes ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}, in one take. Next line marks where each one starts.`;
}
