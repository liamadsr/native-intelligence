/** The calls to a website and what is let through: no database here. */
import { describe, expect, it, vi } from 'vitest'
import { bearerKey, hashKey, makeKey, makeSecret, signature, signedBy } from '../keys'
import { bookedSubject, bookingEmail, emailHtml, threadId } from '../owner-email'
import { siteMailKind } from '@/lib/leads/site-mail'
import { callSite } from '../site'
import { alertReference } from '../site-alerts'
import { windowWords } from '../types'
import { hostOf, sumsUp } from '../wire'

const c = { host: 'fernhill.example', secret_encrypted: 'ws_x' }
const deps = (res: Response | Error, address = '93.184.216.34') => {
  const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => { if (res instanceof Error) throw res; return res })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, spy: fetchImpl, lookup: async () => [{ address }], secretOf: (s: string) => s, now: () => 1_800_000_000_000 }
}

describe('a signed call', () => {
  it('goes to that host alone, over https, signed over time and body', async () => {
    const d = deps(Response.json({ ok: true }))
    expect(await callSite(c, 'check', { id: '1' }, d)).toEqual({ ok: true, data: { ok: true } })
    const [url, init] = d.spy.mock.calls[0]
    expect(url).toBe('https://fernhill.example/api/calendar/check')
    expect(init).toMatchObject({ redirect: 'manual', headers: { 'X-NI-Time': '1800000000', 'X-NI-Signature': signature('ws_x', '1800000000', '{"id":"1"}') } })
  })
  it.each(['127.0.0.1', '10.0.0.4', '169.254.169.254', '::1', '192.168.1.1'])('never dials %s', async (address) => {
    const d = deps(Response.json({}), address)
    expect((await callSite({ ...c, host: `private-${address.replace(/[:.]/g, '-')}.example` }, 'check', {}, d)).ok).toBe(false)
    expect(d.spy).not.toHaveBeenCalled()
  })
  it('follows no redirect, and says where it led', async () => {
    const d = deps(new Response(null, { status: 308, headers: { location: 'https://www.fernhill.example/api/calendar/check' } }))
    expect(await callSite(c, 'check', {}, d)).toEqual({ ok: false, why: 'It sends calls on to www.fernhill.example. Connect that address instead' })
    expect(d.spy).toHaveBeenCalledTimes(1)
  })
  it.each([[new Response('{}', { status: 401 }), /signature/], [new Response('', { status: 404 }), /set up/], [new Response('<html>'), /no sense/], [new TypeError('x'), /didn’t answer/], [new Response('x'.repeat(2_000_001)), /too long/]] as const)('says plainly what went wrong', async (res, words) => {
    expect(await callSite(c, 'check', {}, deps(res))).toEqual({ ok: false, why: expect.stringMatching(words) })
  })
})

describe('keys', () => {
  it('a key is kept as its hash, and only its own shape is read', () => {
    const k = makeKey()
    expect(k.key).toMatch(/^wk_[A-Za-z0-9_-]{43}$/)
    expect([k.hash, k.last4]).toEqual([hashKey(k.key), k.key.slice(-4)])
    expect(bearerKey(`Bearer ${k.key}`)).toBe(k.key)
    for (const bad of [null, '', k.key, 'Bearer wk_short', `Bearer ${k.key} `, `bearer ${k.key}`]) expect(bearerKey(bad)).toBeNull()
  })
  it('a signature holds for its secret, body and five minutes', () => {
    const s = makeSecret()
    const sig = signature(s, '1800000000', '{}')
    const at = 1_800_000_000_000
    expect(signedBy(s, '1800000000', '{}', sig, at)).toBe(true)
    for (const [secret, time, body, now] of [[makeSecret(), '1800000000', '{}', at], [s, '1800000001', '{}', at], [s, '1800000000', '{ }', at], [s, '1800000000', '{}', at + 301_000], [s, '1800000000', '{}', at - 301_000]] as const) expect(signedBy(secret, time, body, sig, now)).toBe(false)
  })
})

describe('what comes in', () => {
  it('a website address is a bare public name', () => {
    for (const ok of ['fernhill.example', 'https://Fernhill.example/', ' www.fernhill.example/book ']) expect(hostOf(ok)).toHaveProperty('host')
    for (const bad of ['', 'http://fernhill.example', 'localhost', '10.0.0.1', 'https://a@fernhill.example', 'fernhill.example:8080', 'ftp://x.y']) expect(hostOf(bad)).toHaveProperty('error')
  })
  it('prices add up to the cent', () => {
    const o = { lines: [{ cents: 100 }, { cents: 250 }], subtotal_cents: 350, tax_cents: 31, total_cents: 381 }
    expect(sumsUp(o)).toBe(true)
    expect(sumsUp({ ...o, total_cents: 382 })).toBe(false)
    expect(sumsUp({ ...o, lines: [{ cents: 100 }, { cents: null }] })).toBe(false)
  })
})

describe('the owner’s email', () => {
  const about = { kind: 'rug pickup', timeZone: 'America/New_York', host: 'fernhill.example', row: { id: 'w1', contact_id: 'p1', came_by: 'web' as const }, detail: { name: 'Helen <b>Osei</b>', email: null, phone: null, phone_checked: false, address: '1 Elm', note: 'a\nb', lines: [{ what: 'Fringe repair', quantity: 1, cents: null }], subtotal_cents: null, tax_cents: null, total_cents: null } }
  const at = { start: '2027-01-02T19:00:00.000Z', end: '2027-01-02T20:00:00.000Z' }
  it('reads as designed, escapes what a customer typed, and leaves a repair without a price', () => {
    expect(windowWords(at.start, at.end, about.timeZone)).toBe('Saturday, January 2, between 2 and 3 PM')
    expect(windowWords('2027-01-02T16:00:00Z', '2027-01-02T17:00:00Z', about.timeZone)).toBe('Saturday, January 2, between 11 AM and 12 PM')
    const e = bookingEmail(about, { kind: 'booked', first: at.start, ...at })
    expect(e.subject).toBe('Helen <b>Osei</b> booked a rug pickup, Saturday at 2 PM')
    expect(e.lines).toEqual([{ what: 'Fringe repair', price: 'No price yet' }])
    expect(emailHtml(e)).toContain('Helen &lt;b&gt;Osei&lt;/b&gt;')
    expect(emailHtml(e)).not.toContain('<b>')
    expect(bookingEmail(about, { kind: 'cancelled', first: at.start, ...at }).subject).toBe(`Re: ${bookedSubject(about, at.start)}`)
    expect(threadId('b1', 'www.fernhill.example')).toBe('<booking.b1@fernhill.example>')
  })
})

describe('mail about a booking, read by Leads', () => {
  it('finds the reference in a line of text, and nothing in a mail without one', () => {
    expect(alertReference('Total $480\nBooking reference: 3f1c-77 (www.Fernhill.example)\nThanks')).toEqual({ reference: '3f1c-77', host: 'fernhill.example' })
    for (const none of [null, '', 'reference: abc', 'Booking reference:', 'Booking reference: HTL-4417']) expect(alertReference(none)).toBeNull()
  })
  it('our own subjects never read as a website’s alert', () => {
    for (const s of ['Helen Osei booked a rug pickup, Saturday at 2 PM', 'Re: Helen Osei booked a rug pickup, Saturday at 2 PM', 'Two pickups at one time, Saturday at 10 AM', 'Your website can’t reach your calendar', 'Your website is back']) expect(siteMailKind(s)).toBeNull()
  })
})
