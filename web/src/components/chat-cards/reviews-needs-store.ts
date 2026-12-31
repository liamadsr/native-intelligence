/**
 * How many pull requests wait on the person, for the dot on Reviews in the
 * left column. Read once, again when a GitHub notice arrives (`poke`) and on
 * the window's focus, at most every two minutes: no timer. The Reviews page
 * says its own count as it reads (setReviewsNeedYou), so the dot goes with
 * the last row of "Needs you". Both use lib/github/needs-you.ts.
 *
 * Client-safe: no server imports.
 */
import { useEffect, useSyncExternalStore } from 'react'

const EVERY_MS = 2 * 60_000

let count = 0
let readAt = 0
let reading = false
const listeners = new Set<() => void>()

export function setReviewsNeedYou(next: number): void {
  readAt = Date.now()
  if (next === count) return
  count = next
  for (const listener of [...listeners]) listener()
}

async function read(force = false): Promise<void> {
  if (reading || (!force && Date.now() - readAt < EVERY_MS)) return
  reading = true
  // A failed read waits its turn too: GitHub down is no reason to ask on every focus.
  const asked = (readAt = Date.now())
  try {
    const res = await fetch('/api/account/github/reviews/needs-you')
    const json = (await res.json().catch(() => null)) as { count?: unknown } | null
    // The page said its own count meanwhile: that one is newer.
    if (res.ok && typeof json?.count === 'number' && readAt === asked) setReviewsNeedYou(json.count)
  } catch {
    // Offline: the dot stays as it was.
  } finally {
    reading = false
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useReviewsNeedYou(poke: string | null): boolean {
  useEffect(() => {
    void read(poke !== null)
  }, [poke])
  useEffect(() => {
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
  return useSyncExternalStore(subscribe, () => count, () => 0) > 0
}

export function __resetReviewsNeedYouForTests(): void {
  count = 0
  readAt = 0
  reading = false
}
