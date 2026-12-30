import { describe, expect, it, vi } from 'vitest'
import { FormPostSchema, receiveSiteForm, requestText, splitContact, type FormDeps } from '../form'
import { ensureSite } from '../store'
import { ANA, sitesDb, WS } from './fixtures'

const lead = vi.hoisted(() => vi.fn(async () => ({ lead: { id: 'lead-1' }, outcome: 'new' })))
vi.mock('@/lib/leads/store', () => ({ recordLeadContact: lead, readLeadSettings: async () => ({ notify_new: true }) }))
vi.mock('@/lib/leads/notify', () => ({ tellDueLeads: async () => undefined, withinLeadHours: () => true }))

const quote = { customerName: 'Jon Bell', customerPhone: '+15125550147', customerEmail: null, notes: 'Flowers for 40 tables', requestedDates: ['May 9'] }

describe('a visitor’s form', () => {
  it('reads a phone, an email, or both', () => {
    expect(splitContact('(512) 555-0147')).toEqual({ phone: '(512) 555-0147' })
    expect(splitContact('jon@example.com')).toEqual({ email: 'jon@example.com' })
    expect(splitContact('512-555-0147 or jon@example.com')).toEqual({ phone: '512-555-0147', email: 'jon@example.com' })
  })
  it('texts who and what, with no link a stranger could send through us', () => {
    expect(requestText(quote)).toBe('New request from your website: Jon Bell, +15125550147. “Flowers for 40 tables. For May 9” It’s in Leads. Reply STOP to opt out.')
    const nasty = requestText({ ...quote, customerName: 'win.example.com', notes: 'See https://bad.example/x and www.bad.example now ' + 'x'.repeat(400) })
    expect(nasty).not.toMatch(/bad\.example|win\.example|https?:/)
    expect(nasty.length).toBeLessThan(330)
  })
  it('takes only the four things the form asks', () => {
    const post = { id: 'a'.repeat(32), siteId: '0a000000-0000-4000-8000-00000000000a', sentAt: '2026-12-30T10:00:00.000Z', tries: 0, fields: { name: 'Jon', contact: '512-555-0147', message: 'Hi' } }
    expect(FormPostSchema.safeParse(post).success).toBe(true)
    expect(FormPostSchema.parse({ ...post, fields: { ...post.fields, card: '1' } }).fields).toEqual(post.fields)
    expect(FormPostSchema.safeParse({ ...post, fields: { ...post.fields, message: 'x'.repeat(2001) } }).success).toBe(false)
  })
})

it('is a lead and one text once its contact is saved, and never "in Leads" before', async () => {
  const { db, tables } = sitesDb({ customer_quote: [{ id: 'q1', workspace_id: WS, contact_id: null }] })
  const site = await ensureSite(db, { workspaceId: WS, ownerUserId: ANA, name: 'Fernhill Flowers' })
  let contact: { id: string } | null = null
  let stored = false
  const events = vi.fn(async () => 1)
  const text = vi.fn(async () => ({ sent: true }))
  const deps = {
    text, timeZone: async () => 'UTC', tell: async () => undefined, reply: async () => undefined,
    quoteDeps: () => ({
      upsertContact: async () => (contact ? { ...contact, created: true } : Promise.reject(new Error('down'))),
      insertQuote: async () => { const created = !stored; stored = true; return { ok: true, created, quote: { ...quote, id: 'q1', contactId: null, items: [], createdAt: '2026-12-30T10:00:00Z' } } },
      recordEvents: events, emitFlow: async () => true,
    }),
  } as unknown as FormDeps
  const post = { id: 'a'.repeat(32), siteId: site.id, sentAt: new Date().toISOString(), tries: 0, fields: { name: 'Jon', contact: '512-555-0147', message: 'Hi' } }
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await expect(receiveSiteForm(db, post, deps)).rejects.toThrow('contact')
  expect([lead.mock.calls.length, text.mock.calls.length, events.mock.calls.length]).toEqual([0, 0, 0])
  contact = { id: 'c1' }
  expect(await receiveSiteForm(db, post, deps)).toBe('new')
  expect(await receiveSiteForm(db, post, deps)).toBe('again')
  expect([lead.mock.calls.length, text.mock.calls.length]).toEqual([1, 1])
  expect(tables.customer_quote[0].contact_id).toBe('c1')
  expect(tables.customer_site_request[0]).toMatchObject({ quote_id: 'q1', contact_id: 'c1' })
})
