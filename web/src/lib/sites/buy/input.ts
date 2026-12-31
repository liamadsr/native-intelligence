/** What the page may send about an address, checked before anything else sees it. */
import { z } from 'zod'
import { normalizeE164 } from '@/lib/twilio/phone'

const line = (max: number, min = 1) => z.string().trim().min(min).max(max).regex(/^[^\p{Cc}<>]*$/u)
/** Said in words when something is missing: the registry refuses half an address. */
export const OwnerBody = z.object({
  first: line(60), last: line(60), company: line(120, 0), street: line(120, 3), city: line(80), state: line(60, 0), zip: line(20, 0),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().max(40).transform((v, ctx) => {
    const phone = normalizeE164(v)
    if (!phone) ctx.addIssue({ code: 'custom', message: 'phone' })
    return phone ?? z.NEVER
  }),
}).refine((o) => o.country !== 'US' || (/^[A-Z]{2}$/i.test(o.state) && /^\d{5}(-\d{4})?$/.test(o.zip)), { message: 'zip', path: ['zip'] })

const name = z.string().trim().toLowerCase().max(253).regex(/^[a-z0-9-]+\.[a-z]+$/)
const cents = z.number().int().min(1).max(100_000)
export const DomainBody = z.discriminatedUnion('do', [
  z.object({ do: z.literal('find'), text: z.string().max(253).nullable() }),
  z.object({ do: z.literal('quote'), name }),
  z.object({ do: z.literal('buy'), key: z.string().uuid(), name, first: cents, renewCents: cents, renew: z.boolean(), agreed: z.string().max(200), owner: OwnerBody }),
  z.object({ do: z.literal('seen'), id: z.string().uuid() }),
  z.object({ do: z.literal('renewal'), on: z.boolean() }),
  z.object({ do: z.enum(['renew-price', 'get-back']), cents }),
  z.object({ do: z.enum(['send-again', 'confirmed', 'leave', 'stay', 'use', 'card']) }),
  z.object({ do: z.literal('code') }),
  z.object({ do: z.literal('owner'), owner: OwnerBody }),
])
const FIELDS: Record<string, string> = { first: 'the first name', last: 'the last name', street: 'the street', city: 'the city', state: 'the state', zip: 'the state and ZIP code', country: 'the country', email: 'the email', phone: 'the phone number' }
export function whatIsMissing(error: z.ZodError): string {
  const at = error.issues.find((i) => i.path.includes('owner'))?.path.at(-1)
  return at && FIELDS[String(at)] ? `Check ${FIELDS[String(at)]}. The registry needs it.` : 'That didn’t work. Load the page again.'
}
