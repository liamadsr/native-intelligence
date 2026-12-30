import { describe, expect, it } from 'vitest'
import { FormPostSchema, requestText, splitContact } from '../form'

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
