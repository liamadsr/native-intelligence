'use client'

/**
 * A shared Studio video on /s/<token> (docs/plans/studio-share-link.md §3).
 *
 * Liam, 11-30: share a recording from Studio "without having to export and
 * manually share a file, like a link". The player streams from a signed
 * address that works for ten minutes (share-video.ts); every range request is
 * checked against the share again. When a request fails (the address ran out,
 * or the link was revoked) the page asks /api/share/<token> again: a fresh
 * address resumes where it was, a revoked link says so. While the render is
 * being made the page says "Preparing" and checks back.
 *
 * No download button: captures offer no file download either.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { appUrl } from '@/lib/app-url'
import type { SharedVideoView } from '@/lib/studio/server/share-video'
import { SharedVideoPlayer } from './shared-video-player'

/** How often a "Preparing" page checks back. */
export const PREPARING_POLL_MS = 5000
/** How often a playing video checks its link is still on. */
export const RECHECK_WHILE_PLAYING_MS = 20_000

type Phase = { kind: 'video'; video: SharedVideoView } | { kind: 'gone' }

export interface SharedVideoClientProps {
  token: string
  video: SharedVideoView
  signedIn: boolean
  /** For tests. */
  fetchImpl?: typeof fetch
}

export function SharedVideoClient({ token, video: initial, signedIn, fetchImpl }: SharedVideoClientProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'video', video: initial })
  const player = useRef<HTMLVideoElement | null>(null)
  const resume = useRef<{ at: number; playing: boolean } | null>(null)
  const load = fetchImpl ?? fetch

  /** The share as it is now: a fresh address, still preparing, or gone (revoked, expired, trashed). */
  const reread = useCallback(async (): Promise<Phase | null> => {
    const res = await load(`/api/share/${encodeURIComponent(token)}`, { cache: 'no-store' }).catch(() => null)
    if (!res) return null
    if (!res.ok) return { kind: 'gone' }
    const body = (await res.json().catch(() => null)) as { type?: string; video?: SharedVideoView } | null
    return body?.type === 'studio_video' && body.video ? { kind: 'video', video: body.video } : { kind: 'gone' }
  }, [load, token])

  // Preparing: check back until it is ready (or fails, or goes).
  const preparing = phase.kind === 'video' && phase.video.status === 'preparing'
  useEffect(() => {
    if (!preparing) return
    const timer = setInterval(() => {
      void reread().then((next) => {
        if (next && !(next.kind === 'video' && next.video.status === 'preparing')) setPhase(next)
      })
    }, PREPARING_POLL_MS)
    return () => clearInterval(timer)
  }, [preparing, reread])

  // A paused player near its address's end takes a fresh one, so pressing play later works.
  const expiresAt = phase.kind === 'video' ? phase.video.expiresAt : undefined
  useEffect(() => {
    if (!expiresAt) return
    const wait = Math.max(5_000, Date.parse(expiresAt) - Date.now() - 60_000)
    const timer = setTimeout(() => {
      const el = player.current
      if (el && !el.paused) return
      void reread().then((next) => {
        if (!next) return
        resume.current = el ? { at: el.currentTime, playing: false } : null
        setPhase(next)
      })
    }, wait)
    return () => clearTimeout(timer)
  }, [expiresAt, reread])

  // While it plays, the share is read again every so often: a revoked link stops even on what is already buffered.
  const ready = phase.kind === 'video' && phase.video.status === 'ready'
  useEffect(() => {
    if (!ready) return
    const timer = setInterval(() => {
      const el = player.current
      if (!el || el.paused) return
      void reread().then((next) => {
        if (next?.kind !== 'gone') return
        el.pause()
        setPhase(next)
      })
    }, RECHECK_WHILE_PLAYING_MS)
    return () => clearInterval(timer)
  }, [ready, reread])

  // A failed request: the address ran out, or the link was revoked. Ask again.
  const onError = useCallback(() => {
    const el = player.current
    resume.current = el ? { at: el.currentTime, playing: !el.paused || el.seeking } : null
    void reread().then((next) => {
      if (next) setPhase(next)
    })
  }, [reread])

  const onLoaded = useCallback(() => {
    const el = player.current
    const at = resume.current
    resume.current = null
    if (!el || !at) return
    if (at.at > 0) el.currentTime = at.at
    if (at.playing) void el.play().catch(() => undefined)
  }, [])

  const video = phase.kind === 'video' ? phase.video : null
  const ratio = video?.width && video?.height ? `${video.width} / ${video.height}` : '16 / 9'

  return (
    <div className="min-h-screen bg-background" data-shared-video="">
      <header className="border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/60">
        <div className="mx-auto flex h-12 max-w-4xl items-center justify-between px-4">
          <a href={appUrl()} className="text-sm font-semibold">
            Native Intelligence
          </a>
          {!signedIn && (
            <a
              href={appUrl()}
              className="rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Try it free
            </a>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
        {phase.kind === 'gone' ? (
          <div className="py-16 text-center" data-shared-video-state="gone">
            <h1 className="text-2xl font-semibold tracking-tight">Link not available</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              This shared link is no longer available or may have been revoked.
            </p>
          </div>
        ) : (
          <>
            {video!.status === 'ready' && video!.src ? (
              <SharedVideoPlayer
                src={video!.src}
                poster={video!.poster}
                title={video!.title}
                ratio={ratio}
                seconds={video!.durationSeconds ?? 0}
                player={player}
                onError={onError}
                onLoaded={onLoaded}
              />
            ) : (
              <div
                className="relative mx-auto w-full overflow-hidden rounded-2xl bg-black"
                style={{ aspectRatio: ratio, maxHeight: '75vh' }}
              >
                <div
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-white/80"
                  data-shared-video-state={video!.status}
                >
                  {video!.status === 'preparing' ? (
                    <>
                      <Loader2 className="h-6 w-6 animate-spin" />
                      <p className="text-sm">Preparing this video… It plays here as soon as it’s ready.</p>
                    </>
                  ) : (
                    <p className="text-sm">This video isn’t ready to play yet. Ask the person who shared it to try again.</p>
                  )}
                </div>
              </div>
            )}
            <h1 className="mt-6 text-xl font-semibold tracking-tight sm:text-2xl">{video!.title}</h1>
            {video!.durationSeconds ? (
              <p className="mt-1 text-sm text-muted-foreground">{lengthInWords(video!.durationSeconds)}</p>
            ) : null}
          </>
        )}
      </main>
    </div>
  )
}

/** "24 seconds", "3 minutes and 7 seconds". */
export function lengthInWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const part = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = [h ? part(h, 'hour') : '', m ? part(m, 'minute') : '', !h && (s % 60 || !m) ? part(s % 60, 'second') : ''].filter(Boolean)
  return rest.join(' and ')
}

/** "3:07", "1:02:05". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}
