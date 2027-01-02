// Pictures of a video at given times, for the clip strip and a clip's filmstrip. One hidden decoder for the whole page,
// seeking from one picture to the next: a <video> per picture would hold a decoder each, and Safari's engine (the Mac
// app) stops giving them out. Pictures are kept small, the most recent PICTURES_KEPT of them.
import { useEffect, useRef } from 'react';
import { assetHref } from '@/lib/studio/engine/asset-base';

export const PICTURES_KEPT = 160;
const HEIGHT = 124, WAIT_MS = 8000, IDLE_MS = 3000;
type Job = { key: string; url: string; time: number; wanted: Set<(picture: HTMLCanvasElement) => void> };
const kept = new Map<string, HTMLCanvasElement>(), jobs = new Map<string, Job>();
let video: HTMLVideoElement | null = null, loaded = '', running = false, idle: ReturnType<typeof setTimeout> | undefined;

const once = (element: HTMLVideoElement, done: string) => new Promise<void>((resolve, reject) => {
  const end = (fail?: boolean) => () => { clearTimeout(timer); element.removeEventListener(done, good); element.removeEventListener('error', bad); if (fail) reject(new Error('no picture')); else resolve(); };
  const good = end(), bad = end(true), timer = setTimeout(bad, WAIT_MS);
  element.addEventListener(done, good); element.addEventListener('error', bad);
});

async function take(job: Job): Promise<HTMLCanvasElement | null> {
  const element = video ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
  if (loaded !== job.url) { loaded = job.url; const ready = once(element, 'loadeddata'); element.src = job.url; await ready; }
  const time = Math.max(0, Math.min(job.time, (element.duration || job.time) - 0.04));
  if (Math.abs(element.currentTime - time) > 0.01) { const there = once(element, 'seeked'); element.currentTime = time; await there; }
  if (!element.videoWidth) return null;
  const canvas = document.createElement('canvas'); canvas.height = HEIGHT; canvas.width = Math.max(1, Math.round(HEIGHT * element.videoWidth / element.videoHeight));
  canvas.getContext('2d')?.drawImage(element, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function run() {
  if (running) return; running = true; clearTimeout(idle);
  while (jobs.size) {
    // The open file's pictures first: opening another one is the slow part.
    const job = [...jobs.values()].find(j => j.url === loaded) ?? jobs.values().next().value as Job; jobs.delete(job.key);
    if (!job.wanted.size) continue;
    try { const picture = await take(job); if (!picture) continue;
      kept.set(job.key, picture); if (kept.size > PICTURES_KEPT) kept.delete(kept.keys().next().value as string);
      for (const give of job.wanted) give(picture);
    } catch { loaded = ''; /* no picture: the clip's soft fill stays */ }
  }
  running = false;
  // Let the file go once nobody asks: the decoder and its memory with it.
  idle = setTimeout(() => { if (video) { video.removeAttribute('src'); video.load(); video = null; loaded = ''; } }, IDLE_MS);
}

/** Draw the picture of `file` at `time` into the canvas, filling it. */
export function useFramePicture(file: string | null, time: number) {
  const ref = useRef<HTMLCanvasElement>(null), at = Math.round(time * 10) / 10;
  useEffect(() => {
    const canvas = ref.current; if (!canvas || !file) return;
    const url = assetHref(file), key = `${url}@${at}`;
    const draw = (picture: HTMLCanvasElement) => { canvas.width = picture.width; canvas.height = picture.height; canvas.getContext('2d')?.drawImage(picture, 0, 0); canvas.dataset.drawn = ''; };
    const have = kept.get(key); if (have) { draw(have); return; }
    delete canvas.dataset.drawn;
    const job = jobs.get(key) ?? { key, url, time: at, wanted: new Set() }; job.wanted.add(draw); jobs.set(key, job); void run();
    return () => { job.wanted.delete(draw); };
  }, [file, at]);
  return ref;
}
