// The Transcript tab's transcription block: what is happening to the selected recording's transcript, and the one
// button that moves it on (transcribe, cancel while it runs, try again after a failure or an empty result).
// Transcription runs on the server (useTranscription.ts); there is nothing to set up here.
import React from 'react';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import type { TranscriptionController, TranscriptionTask } from './useTranscription';
import { successfulTranscript } from './transcription-jobs';

type Status = { text: string; tone?: 'warning' };

/** The status line for a recording: its newest task in this edit, else whether it already has word timing. */
function statusOf(task: TranscriptionTask | undefined, hasAudio: boolean, attached: boolean): Status {
  if (!hasAudio) return { text: 'This one has no sound.' };
  const job = task?.job;
  if (task && (task.state === 'queued' || task.state === 'starting')) return { text: 'Starting…' };
  if (task?.state === 'running') return { text: job?.logs.at(-1) && job.logs.at(-1) !== 'Waiting for the Studio worker…' ? `Writing down what’s said… ${job.logs.at(-1)}` : job?.progress ? 'Writing down what’s said…' : 'Waiting for its turn…' };
  if (task?.state === 'failed' || job?.status === 'failed') return { text: `It didn’t work: ${task?.error ?? job?.error ?? 'try again.'}`, tone: 'warning' };
  if (task?.state === 'cancelled' || job?.status === 'cancelled') return { text: task?.reason ?? 'Stopped before it was finished.' };
  if (job?.outcome === 'no-speech') return { text: 'Nobody speaks in this one.' };
  if (job?.outcome === 'no-audio') return { text: 'This one has no sound.' };
  if (attached) return { text: 'The words are in this video.' };
  if (successfulTranscript(job)) return { text: task?.reason ?? 'The words are ready.' };
  return { text: 'Have what’s said written down, then cut the video by its words.' };
}

export function TranscriptionControls({ controller, project, source, busy }: { controller: TranscriptionController; project: EditorProject; source: string; busy: boolean }) {
  const asset = project.assets.find(a => a.id === source);
  const task = asset ? [...controller.tasks].reverse().find(t => t.asset.id === asset.id && t.target.projectId === project.id) : undefined;
  const job = task?.job;
  const attached = !!asset && project.transcripts.some(t => t.assetId === asset.id && t.sourceSha256 === asset.sha256);
  const status = statusOf(task, !!asset?.hasAudio, attached);
  const pending = !!task && ['queued', 'starting', 'running'].includes(task.state);
  const ended = !!task && !pending && (task.state === 'failed' || task.state === 'cancelled' || job?.status === 'failed' || job?.status === 'cancelled' || job?.outcome === 'no-speech' || job?.outcome === 'no-audio');
  const canAttach = !!asset && successfulTranscript(job) && !project.transcripts.some(t => t.id === job!.transcript!.id) && task?.attachment !== 'pending';

  if (attached && !pending && !ended && !canAttach) return null;
  return <section className="sx-sec" aria-label="Writing down what’s said">
    <p className={status.tone === 'warning' ? 'sx-note is-amber' : 'sx-s'} role="status">{status.text}</p>
    {task?.state === 'running' ? <progress className="transcription-progress" aria-label={`Progress for ${task.asset.name}`} value={job?.progress ?? 0} max={1} /> : null}
    {!asset ? <p className="sx-s">Pick a clip first.</p>
      : pending ? <button type="button" className="sx-b is-sm" onClick={() => void controller.cancel(task!)}>Stop</button>
      : ended ? <button type="button" className="sx-b is-sm" disabled={busy || !asset.hasAudio} onClick={() => controller.retry(asset)}>Try again</button>
      : attached ? null
      : <button type="button" className="sx-b is-sm" disabled={busy || !asset.hasAudio} onClick={() => controller.start(asset)}>Write down what’s said</button>}
    {canAttach ? <button type="button" className="sx-b is-sm" disabled={busy} onClick={() => void controller.attach(task!)}>Use these words</button> : null}
  </section>;
}
