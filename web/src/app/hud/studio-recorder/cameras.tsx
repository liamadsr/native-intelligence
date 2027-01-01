'use client'

/**
 * The floating control's two extra faces (page.tsx): the count before a take (nothing is recorded yet, and the person is
 * switching to what they record), and the row of cameras while several record. During the count each camera is opened
 * here for the look only and let go of before the take starts; while the take records, the pictures are small stills from
 * the recorder itself (`studio-recorder://previews`), so no camera is ever opened twice during a take.
 */
import { openNamedCamera } from '@/components/studio/record/browser'
import { lostBox } from '@/components/studio/record/inputs'
import type { BringBack, Dropped } from '@/components/studio/record/types'
import type { ControlCamera, ControlCount } from '@/components/studio/record/count-control'
import { readyLine } from '@/components/studio/record/inputs'
import { useEffect, useRef, useState } from 'react'

const card = 'rounded-2xl border border-black/10 bg-white/95 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/95'
const WORDS = ['No', 'One', 'Both', 'All 3', 'All 4']

/** A camera opened for the look while `on`; let go of after, its last picture staying. */
function LivePicture({ camera, on }: { camera: ControlCamera; on: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const { deviceId, name } = camera
  useEffect(() => {
    if (!on) return
    let alive = true, stream: MediaStream | null = null
    const element = video.current
    const stop = (s: MediaStream | null) => { for (const track of s?.getTracks() ?? []) track.stop() }
    void openNamedCamera(deviceId ?? null, name).then((opened) => {
      if (!alive) { stop(opened); return }
      stream = opened
      if (element) element.srcObject = opened
    }).catch(() => { /* its name still shows */ })
    return () => { alive = false; element?.pause(); stop(stream) }
  }, [deviceId, name, on])
  return <video ref={video} autoPlay muted playsInline className="size-full object-cover" aria-hidden />
}

function Row({ cameras, picture }: { cameras: ControlCamera[]; picture: (camera: ControlCamera) => React.ReactNode }) {
  return (
    <ul className="flex gap-2" aria-label="Cameras">
      {cameras.map((camera) => (
        <li key={camera.slot} className="min-w-0 max-w-[190px] flex-1">
          <span className="block aspect-[16/10] w-full overflow-hidden rounded-lg bg-black/10 dark:bg-white/10">{picture(camera)}</span>
          <span className="mt-1 block truncate text-[11px] text-neutral-600 dark:text-neutral-300"><b className="font-semibold">{camera.slot}</b> {camera.name}</span>
        </li>
      ))}
    </ul>
  )
}

/** The window's size for a count, or for the pill with the row of cameras under it. */
export const COUNT_SIZE = (cameras: number) => ({ width: 420, height: cameras ? 290 : 116 })
export const CAMERAS_SIZE = { width: 420, height: 204 }

export function CountFace({ count, press }: { count: ControlCount; press: (kind: 'start' | 'cancel') => void }) {
  const [pressed, setPressed] = useState(false)
  const button = 'h-7 rounded-full px-3 text-xs font-medium disabled:opacity-40'
  const ready = readyLine(count.cameras.length, count.microphone)
  return (
    <div data-tauri-drag-region className="flex h-screen w-screen flex-col gap-1.5 p-1 text-neutral-900 dark:text-neutral-100">
      <div data-tauri-drag-region role="status" aria-label={`Recording starts in ${count.left} second${count.left === 1 ? '' : 's'}`} className={`${card} flex items-center gap-4 p-3.5`}>
        <span aria-hidden className="flex size-16 shrink-0 items-center justify-center rounded-full border-2 border-red-500 text-3xl font-light tabular-nums">{count.left}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Recording starts in a moment</p>
          <p className="text-xs text-neutral-600 dark:text-neutral-300">Switch to what you’re recording.</p>
          <div className="mt-2 flex gap-1.5">
            <button type="button" onClick={() => press('cancel')} className={`${button} bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15`}>Cancel</button>
            <button type="button" disabled={pressed} onClick={() => { press('start'); setPressed(true); setTimeout(() => setPressed(false), 1500) }} className={`${button} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`}>Start now</button>
          </div>
        </div>
      </div>
      {count.cameras.length ? (
        <div data-tauri-drag-region className={`${card} p-3`}>
          <Row cameras={count.cameras} picture={(camera) => <LivePicture camera={camera} on={!pressed && count.left > 1} />} />
          {ready ? <p className="mt-1.5 text-xs text-neutral-600 dark:text-neutral-300">{ready}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/** What each box under the pill takes of the window. */
export const LOST_HEIGHT = 120

/** A camera or the microphone that went away while the rest records. Looking for it takes a moment: the button says so. */
export function LostBox({ lost, ask }: { lost: Dropped; ask: (role: Dropped['role'], action: BringBack) => Promise<boolean> }) {
  const [state, setState] = useState<'idle' | 'looking' | 'missing'>('idle')
  const box = lostBox(lost)
  const press = async (action: BringBack) => {
    setState('looking')
    const live = await ask(lost.role, action).catch(() => false)
    setState(live ? 'idle' : 'missing')
  }
  const button = 'h-7 rounded-full px-3 text-xs font-medium disabled:opacity-40'
  return (
    <section role="alert" className={`${card} shrink-0 p-3`}>
      <p className="text-sm font-semibold">{box.title}</p>
      <p className="text-xs text-neutral-600 dark:text-neutral-300">{box.text}</p>
      <div className="mt-2 flex items-center gap-1.5">
        {lost.role === 'microphone' ? <button type="button" disabled={state === 'looking'} onClick={() => void press('own-microphone')} className={`${button} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`}>Use the Mac’s mic</button> : null}
        <button type="button" disabled={state === 'looking'} onClick={() => void press('retry')} className={`${button} bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15`}>Try again</button>
        <span role="status" className="text-xs text-neutral-600 dark:text-neutral-300">{state === 'looking' ? 'Looking…' : state === 'missing' ? 'Not there yet' : ''}</span>
      </div>
    </section>
  )
}

/** The cameras recording now. `pictures`: each file's latest still, by role (`camera` is A, then `camera-1`, … in order). */
export function CamerasRow({ cameras, pictures, all = true }: { cameras: ControlCamera[]; pictures: Record<string, string>; /** False while one is away (its own box says so). */ all?: boolean }) {
  let extra = 0
  const roles = new Map(cameras.map((camera) => [camera.slot, camera.slot === 'A' ? 'camera' : `camera-${++extra}`]))
  return (
    <section aria-label="Cameras recording" className={`${card} shrink-0 p-3`}>
      <Row cameras={cameras} picture={(camera) => {
        const still = pictures[roles.get(camera.slot)!]
        // eslint-disable-next-line @next/next/no-img-element -- a still from the recorder, in memory
        return still ? <img src={`data:image/jpeg;base64,${still}`} alt={`Camera ${camera.slot}`} className="size-full object-cover" /> : null
      }} />
      <p className="mt-1.5 text-xs text-neutral-600 dark:text-neutral-300">{all ? `${WORDS[cameras.length]} are recording. ` : ''}Choose between them later.</p>
    </section>
  )
}
