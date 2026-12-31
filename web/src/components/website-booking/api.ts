/** Asking the server, from the "Your website" screens. The server's own sentence is what a person reads. */
import { unlessShown } from '@/lib/no-ai'

export type Answer<T> = { ok: true; data: T } | { ok: false; status: number; error: string | null }

export async function ask<T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET', body?: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(`/api/account/${path}`, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null
    if (res.ok && data) return { ok: true, data }
    return { ok: false, status: res.status, error: unlessShown(data?.error ?? 'That didn’t work. Try again') }
  } catch {
    return { ok: false, status: 0, error: method === 'GET' ? 'Could not reach the server. Try again' : 'Could not reach the server. Look again before you try once more' }
  }
}
