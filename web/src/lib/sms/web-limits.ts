/**
 * A small brake on a public request that has nothing of its own to count in the
 * database: `max` an hour per key, in this process's memory. Only a brake: what
 * it protects (an account's links) has its own limit there.
 */
const HOUR_MS = 60 * 60_000
const KEYS_MAX = 5_000
const seen = new Map<string, { from: number; n: number }>()

export function allowed(key: string, max: number, now: number = Date.now()): boolean {
  const entry = seen.get(key)
  if (entry && now - entry.from < HOUR_MS) return ++entry.n <= max
  if (seen.size >= KEYS_MAX) for (const [k, v] of seen) if (now - v.from >= HOUR_MS) seen.delete(k)
  if (seen.size >= KEYS_MAX) return false
  seen.set(key, { from: now, n: 1 })
  return true
}
