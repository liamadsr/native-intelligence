'use client'

/**
 * The player on a shared video's page: the Studio's own controls (play, the time, the position, sound, full screen)
 * under the picture, drawn here because the Studio's stylesheet stays inside the Studio. A press on the picture plays
 * and pauses it. Keys, on the player: Space or K plays, the arrows move five seconds, M is the sound, F full screen.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import { Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react'

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

const button =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2! focus-visible:outline-solid! focus-visible:outline-offset-2 focus-visible:outline-[#2f6bff]!'
const quiet = `${button} hover:bg-foreground/[0.06] in-[:fullscreen]:hover:bg-white/15`

export interface SharedVideoPlayerProps {
  src: string
  poster?: string
  title: string
  /** CSS aspect-ratio, "16 / 9". */
  ratio: string
  /** The length the share says, until the file says its own. */
  seconds: number
  player: MutableRefObject<HTMLVideoElement | null>
  onError: () => void
  onLoaded: () => void
}

export function SharedVideoPlayer({ src, poster, title, ratio, seconds, player, onError, onLoaded }: SharedVideoPlayerProps) {
  const frame = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(seconds)
  useEffect(() => setPlaying(false), [src])

  const toggle = () => {
    const el = player.current
    if (!el) return
    if (el.paused) void el.play().catch(() => undefined)
    else el.pause()
  }
  const move = (to: number) => {
    const el = player.current
    if (!el) return
    el.currentTime = Math.max(0, Math.min(length || to, to))
    setAt(el.currentTime)
  }
  const mute = () => {
    const el = player.current
    if (el) el.muted = !el.muted
  }
  const full = () => {
    const el = player.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    // An iPhone shows only the video itself in full screen, with its own controls.
    else if (frame.current?.requestFullscreen) void frame.current.requestFullscreen().catch(() => undefined)
    else el?.webkitEnterFullscreen?.()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const onButton = (e.target as HTMLElement).closest('button')
    const key = e.key.toLowerCase()
    if (key === 'k' || (key === ' ' && !onButton)) toggle()
    else if (key === 'arrowleft') move(at - 5)
    else if (key === 'arrowright') move(at + 5)
    else if (key === 'm') mute()
    else if (key === 'f') full()
    else return
    e.preventDefault()
  }

  const done = length > 0 ? Math.min(100, (at / length) * 100) : 0
  return (
    <div ref={frame} role="group" aria-label={`Player: ${title}`} onKeyDown={onKeyDown} className="flex flex-col justify-center bg-background [&:fullscreen]:bg-black [&:fullscreen]:p-4 [&:fullscreen_video]:max-h-[calc(100vh-88px)] dark:[&:fullscreen]:text-white">
      <video
        key={src}
        ref={player}
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        onClick={toggle}
        onContextMenu={(e) => e.preventDefault()}
        onError={onError}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration)
          onLoaded()
        }}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onSeeked={(e) => setAt(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        style={{ aspectRatio: ratio, maxHeight: '70vh' }}
        className="mx-auto block w-full cursor-pointer rounded-2xl bg-black object-contain"
        data-shared-video-player=""
      />
      <div className="mt-3 flex items-center gap-2 text-foreground in-[:fullscreen]:text-white">
        <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className={`${button} bg-foreground text-background hover:bg-foreground/85 in-[:fullscreen]:bg-white in-[:fullscreen]:text-black`}>
          {playing ? <Pause className="h-4 w-4 fill-current" aria-hidden="true" /> : <Play className="h-4 w-4 translate-x-px fill-current" aria-hidden="true" />}
        </button>
        <span className="shrink-0 px-1 text-[13px] tabular-nums">
          {clock(at)} <span className="opacity-60">/ {clock(length)}</span>
        </span>
        <input
          type="range"
          min={0}
          max={length || 1}
          step="any"
          value={Math.min(at, length || 1)}
          onChange={(e) => move(Number(e.target.value))}
          aria-label="Position in the video"
          aria-valuetext={`${clock(at)} of ${clock(length)}`}
          className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full accent-current focus-visible:outline-2! focus-visible:outline-solid! focus-visible:outline-offset-8 focus-visible:outline-[#2f6bff]! [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-current [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-current"
          style={{ background: `linear-gradient(90deg, currentColor ${done}%, color-mix(in srgb, currentColor 18%, transparent) ${done}%)` }}
        />
        <button type="button" onClick={mute} aria-label={muted ? 'Turn the sound on' : 'Turn the sound off'} className={quiet}>
          {muted ? <VolumeX className="h-[17px] w-[17px]" aria-hidden="true" /> : <Volume2 className="h-[17px] w-[17px]" aria-hidden="true" />}
        </button>
        <button type="button" onClick={full} aria-label="Full screen" className={quiet}>
          <Maximize className="h-[17px] w-[17px]" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
