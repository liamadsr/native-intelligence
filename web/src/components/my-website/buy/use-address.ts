'use client'

/** The calls about buying and looking after an address (app/api/account/my-website/domain). */
import type { OwnerInput } from './owner'
import type { Found, OrderWhy } from '@/lib/sites/buy/types'

type Body =
  | { do: 'find'; text: string | null }
  | { do: 'quote'; name: string }
  | { do: 'buy'; key: string; name: string; first: number; renewCents: number; renew: boolean; agreed: string; owner: OwnerInput }
  | { do: 'seen'; id: string }
  | { do: 'renewal'; on: boolean }
  | { do: 'renew-price' | 'get-back'; cents: number }
  | { do: 'send-again' | 'confirmed' | 'leave' | 'stay' | 'use' | 'card' | 'code' }
  | { do: 'owner'; owner: OwnerInput }
/** `lost`: nobody answered, so nobody can say whether it was done. */
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string; lost?: true; why?: OrderWhy; found?: Found }

export async function callAddress<T>(body: Body): Promise<Reply<T>> {
  const res = await fetch('/api/account/my-website/domain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  const json = (await res?.json().catch(() => null)) as (T & { error?: string; code?: string; details?: Found }) | null
  if (res?.ok && json) return { ok: true, value: json }
  const known = res && res.status < 500
  return { ok: false, error: json?.error ?? 'That didn’t work. Check your connection and try again.', ...(known ? {} : { lost: true as const }), ...(json?.code ? { why: json.code as OrderWhy } : {}), ...(json?.details ? { found: json.details } : {}) }
}

/** Stripe's own page for the card. False: there is none on file yet. */
export async function openCardPage(): Promise<boolean> {
  const { openExternalUrl } = await import('@/lib/open-external')
  const res = await fetch('/api/billing/portal', { method: 'POST' }).catch(() => null)
  const url = res?.ok ? ((await res.json().catch(() => null)) as { url?: string } | null)?.url : null
  if (url) await openExternalUrl(url)
  return !!url
}
