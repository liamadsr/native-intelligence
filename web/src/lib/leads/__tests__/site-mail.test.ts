/** A website's own mail, read by its shape: made-up shops and people. */
import { describe, expect, it } from 'vitest'
import { bookedTimeIn, readSiteMail, siteMailKind } from '../site-mail'

const SENT = Date.parse('2026-12-29T15:00:00Z')
const NY = { timeZone: 'America/New_York', sentAt: SENT, own: new Set(['shop@brightweave.example']) }
const mail = (over: Partial<Parameters<typeof readSiteMail>[0]> = {}) => ({ from: 'Brightweave <shop@brightweave.example>', subject: 'New booking: Helen Osei, Sat, Jan 2 at 10:00 AM', bodyText: '', replyTo: 'Helen Osei <helen@example.com>', ...over }) as Parameters<typeof readSiteMail>[0]

describe('siteMailKind', () => {
  it.each([
    ['New booking: Helen Osei, Sat, Jan 2 at 10:00 AM', 'booked'],
    ['Call to confirm: Helen Osei, Sat, Jan 2 at 10:00 AM', 'booked'],
    ['Pickup moved: Helen Osei, Mon, Jan 4 at 2:00 PM', 'moved'],
    ['Pickup cancelled: Helen Osei, Sat, Jan 2 at 10:00 AM', 'cancelled'],
    ['New Quote Request - Marcus Bell', 'form'],
    ['New Contact Form Message from Priya Raman', 'form'],
    ['Call-back request: (917) 555-0142', 'form'],
  ])('%s', (subject, kind) => expect(siteMailKind(subject)).toBe(kind))

  it.each(['Re: New booking: Helen Osei', 'Fwd: New Contact Form Message from Priya', 'Waiting for the customer: Helen Osei', 'Your booking at the Grand Hotel', 'Lunch on Friday?', 'Your order has shipped', '', null])('leaves %s alone', (s) => expect(siteMailKind(s)).toBeNull())
})

describe('readSiteMail', () => {
  it('reads a booking from the business’s own address: the customer is the one named', () => {
    const body = 'Name Helen Osei Phone (917) 555-0142 (checked by text) Email helen@example.com Address 12 Elm St Came from Website Reference RR-1024 8x10 wool $300 6x9 wool $180 Total $480 Notes Ring twice'
    expect(readSiteMail(mail({ bodyText: body }), NY)).toMatchObject({ kind: 'booked', name: 'Helen Osei', email: 'helen@example.com', at: '2027-01-02T15:00:00.000Z' })
  })

  it('reads a form whose lines are labelled', () => {
    const got = readSiteMail(mail({ subject: 'New Quote Request - Marcus Bell', bodyText: 'Name: Marcus Bell\nPhone: (646) 555-0117\nEmail: marcus@example.com\nNotes: One silk runner, does coffee come out?', replyTo: undefined }), NY)
    expect(got).toMatchObject({ kind: 'form', name: 'Marcus Bell', email: 'marcus@example.com' })
    expect(got!.phone).toMatch(/6465550117$/)
    expect(got!.request).toContain('silk runner')
  })

  it('the same form with its lines run together', () => {
    const got = readSiteMail(mail({ subject: 'New Quote Request - Marcus Bell', bodyText: 'Name: Marcus Bell Phone: (646) 555-0117 Email: marcus@example.com Notes: One silk runner' }), NY)
    expect(got).toMatchObject({ name: 'Marcus Bell', email: 'marcus@example.com', request: 'One silk runner' })
  })

  it('never takes the business for the customer, nor a person’s own mail for a site’s', () => {
    expect(readSiteMail(mail({ subject: 'New Contact Form Message', bodyText: 'Hello', replyTo: undefined }), NY)).toBeNull()
    expect(readSiteMail(mail({ from: 'Marcus <marcus@example.com>', subject: 'Quote request - runner', bodyText: 'Hi, can you quote me? Email: marcus@example.com', replyTo: undefined }), NY)).toBeNull()
  })
})

describe('what only looks like a customer', () => {
  it.each(['New appointment request from Jane Roe', 'New booking request', 'New consultation request', 'New booking inquiry'])('%s is asked for, not booked', (s) => expect(siteMailKind(s)).toBe('form'))
  it.each(['Your appointment is confirmed', 'Your reservation at Luna has been cancelled', 'Confirmed: your booking'])('%s is the person’s own', (s) => expect(siteMailKind(s)).toBeNull())

  const outside = (over: object) => mail({ from: 'Salon <hello@salon.example>', replyTo: undefined, ...over })
  it('an appointment in the person’s own name or address, or a restaurant’s with only its number', () => {
    const subject = 'Appointment confirmed: Sat, Jan 2 at 10:00 AM'
    expect(readSiteMail(outside({ subject, bodyText: 'Name: Ana Ortiz\nPhone: (212) 555-0100' }), { ...NY, ownName: 'Ana Ortiz' })).toBeNull()
    expect(readSiteMail(outside({ subject, bodyText: 'Name: A. Ortiz\nEmail: shop@brightweave.example\nPhone: (212) 555-0100' }), NY)).toBeNull()
    expect(readSiteMail(outside({ subject, bodyText: 'See you soon!\nPhone: (212) 555-0100' }), NY)).toBeNull()
  })
  it('a newsletter about forms', () => expect(readSiteMail(outside({ subject: 'New lead form templates', bodyText: 'Our best ones yet.\nPhone: (212) 555-0100' }), NY)).toBeNull())
  it('a call-back request that is only a number still counts', () => expect(readSiteMail(mail({ subject: 'Call-back request: (917) 555-0142', bodyText: 'Phone: (917) 555-0142', replyTo: undefined }), NY)).toMatchObject({ kind: 'form' }))

  it('a "Submitted" stamp, or a time gone by, is not when they come', () => {
    expect(readSiteMail(mail({ subject: 'New booking: Helen Osei', bodyText: 'Name: Helen Osei\nEmail: helen@example.com\nSubmitted: 12/29/2026 3:02 PM' }), NY)!.at).toBeNull()
    expect(readSiteMail(mail({ subject: 'New booking: Helen Osei, Dec 28 at 10:00 AM', bodyText: 'Name: Helen Osei\nEmail: helen@example.com' }), NY)!.at).toBeNull()
    expect(readSiteMail(mail({ subject: 'New booking: Helen Osei', bodyText: 'Name: Helen Osei\nEmail: helen@example.com\nDate: Jan 2, 2027\nTime: 10:00 AM' }), NY)!.at).toBe('2027-01-02T15:00:00.000Z')
  })
})

describe('bookedTimeIn', () => {
  it('reads the day and time on the business’s clock, rolling into next year', () => {
    expect(bookedTimeIn('Sat, Jan 2 at 10:00 AM', 'America/New_York', SENT)).toBe('2027-01-02T15:00:00.000Z')
    expect(bookedTimeIn('2027-01-04 14:00', 'America/New_York', SENT)).toBe('2027-01-04T19:00:00.000Z')
  })
  it('is null with no time', () => expect(bookedTimeIn('some day soon', 'America/New_York', SENT)).toBeNull())
})
