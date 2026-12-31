/**
 * What travels between the website and here, checked on the way in
 * (docs/WEBSITE_BOOKING.md). A price is the website's: its lines must add up,
 * and one without a price leaves the whole order "no price yet". Pure.
 */
import { z } from 'zod'
import { normalizeEmail } from '@/lib/crm/import/record'
import { normalizeE164 } from '@/lib/twilio/phone'
import type { BookingDetail } from './types'

export const REFERENCE = /^[A-Za-z0-9_:.-]{1,100}$/

const reference = z.string().regex(REFERENCE)
const instant = z.string().max(40).refine((v) => /T.*(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)), 'not an instant').transform((v) => new Date(v).toISOString())
const cents = z.number().int().min(0).max(100_000_000)
/** One line: a name goes into an email's subject. */
const words = (max: number) => z.string().transform((v) => v.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max))
const lines = (max: number) => z.string().transform((v) => v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max))

const order = {
  lines: z.array(z.object({ what: words(160).refine((v) => !!v), detail: words(200).nullish(), quantity: z.number().int().min(1).max(100).default(1), cents: cents.nullable() })).max(50),
  subtotal_cents: cents.nullable(),
  tax_cents: cents.nullable(),
  total_cents: cents.nullable(),
}

export const bookBody = z
  .object({
    reference,
    start: instant,
    came_by: z.enum(['web', 'assistant']).default('web'),
    customer: z.object({ name: words(120).refine((v) => !!v), email: z.string().max(254).nullish(), phone: z.string().max(40).nullish(), phone_checked: z.boolean().default(false) }),
    address: words(300).nullish(),
    note: lines(1000).nullish(),
    ...order,
    copied: z.boolean().default(false),
  })
  .superRefine((b, ctx) => {
    if (!sumsUp(b)) ctx.addIssue({ code: 'custom', message: 'the prices do not add up', path: ['total_cents'] })
  })
export type BookBody = z.infer<typeof bookBody>

/** Its lines make its total, or, with a line that has no price, it has none. Pure. */
export function sumsUp(o: { lines: ReadonlyArray<{ cents: number | null }>; subtotal_cents: number | null; tax_cents: number | null; total_cents: number | null }): boolean {
  if (o.lines.some((l) => l.cents === null) || !o.lines.length) return o.total_cents === null
  const sum = o.lines.reduce((n, l) => n + (l.cents ?? 0), 0)
  return o.subtotal_cents === sum && o.total_cents === sum + (o.tax_cents ?? 0)
}

export const holdBody = z.object({ reference, start: instant })
export const moveBody = z.object({ reference, start: instant, seq: z.number().int().min(0) })
export const referenceBody = z.object({ reference })
export const timesBody = z.object({ watch: z.boolean().optional() })

/** The booking as we keep it. Pure. */
export function detailOf(b: BookBody): BookingDetail {
  return {
    name: b.customer.name,
    email: normalizeEmail(b.customer.email ?? '') ?? null,
    phone: normalizeE164(b.customer.phone ?? null),
    phone_checked: b.customer.phone_checked && !!normalizeE164(b.customer.phone ?? null),
    address: b.address || null,
    note: b.note || null,
    lines: b.lines.map((l) => ({ what: l.what, detail: l.detail || null, quantity: l.quantity, cents: l.cents })),
    subtotal_cents: b.subtotal_cents,
    tax_cents: b.tax_cents,
    total_cents: b.total_cents,
  }
}

// ── The website's answers ─────────────────────────────────────────────────────

const day = z.number().int().min(0).max(6)
const clock = z.string().regex(/^\d\d:\d\d$/)

export const checkAnswer = z.object({
  ok: z.literal(true),
  mode: z.enum(['watch', 'on']),
  rules: z.object({ time_zone: z.string().max(60), first: clock, last: clock, days: z.array(day).max(7), minutes: z.number().int(), per_day: z.number().int(), notice_minutes: z.number().int(), window_days: z.number().int() }),
  // Each is checked by itself: one that makes no sense never stops the others.
  waiting: z.array(z.unknown()).max(200).default([]),
  emailed: z.array(z.object({ reference, what: z.enum(['booked', 'moved', 'cancelled']), at: instant })).max(500).default([]),
  coming: z.array(z.unknown()).max(500).optional(),
  practice: z.object({ times: z.boolean().optional(), hold: z.boolean().optional(), book: z.boolean().optional(), move: z.boolean().optional(), cancel: z.boolean().optional(), start: instant.nullish() }).optional(),
})
export type CheckAnswer = z.infer<typeof checkAnswer>

const waitingExtra = z.object({ state: z.enum(['booked', 'cancelled']), seq: z.number().int().min(0).default(0), taken_at: instant })
export type WaitingItem = BookBody & z.infer<typeof waitingExtra>

/** One thing the website did on its own, or null when it can't be read. Pure. */
export function waitingItem(v: unknown): WaitingItem | null {
  const book = bookBody.safeParse(v)
  const extra = waitingExtra.safeParse(v)
  return book.success && extra.success ? { ...book.data, ...extra.data } : null
}

export const changedAnswer = z.object({ ok: z.literal(true), applied: z.boolean(), emailed: z.boolean(), emailed_at: instant.nullish(), unknown: z.boolean().optional() })
export type ChangedAnswer = z.infer<typeof changedAnswer>

/** "rugradiance.example" of what the owner typed, or why it can't be one. Pure. */
export function hostOf(typed: string): { host: string } | { error: string } {
  const raw = typed.trim().toLowerCase()
  if (!raw) return { error: 'Type your website’s address' }
  if (/^http:\/\//.test(raw)) return { error: 'Your website has to use https' }
  let url: URL
  try {
    url = new URL(/^https:\/\//.test(raw) ? raw : `https://${raw}`)
  } catch {
    return { error: 'That isn’t a website address' }
  }
  const host = url.hostname.replace(/\.$/, '')
  if (url.port || url.username || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/.test(host) || !host.includes('.') || /^[\d.]+$/.test(host)) return { error: 'That isn’t a website address' }
  return { host }
}
