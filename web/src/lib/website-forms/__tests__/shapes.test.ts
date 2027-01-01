/** Every way a form sends itself, read as the same questions and answers. */
import { describe, expect, it } from 'vitest'
import { guessQuestions, readPerson, askedFor } from '../questions'
import { ENTRY_MAX_BYTES, entryKey, fieldWords, readBody, readEntry } from '../shapes'
import { matched } from '../match'
import { framer, framerHeaders, jotform, post, postForm, typeform } from './fixtures'

const read = async (req: Request) => {
  const body = await readBody(req)
  return body && readEntry(body, req.headers)
}

describe('what was sent', () => {
  it('Typeform: titles from the definition, a list of ticks as one answer, no files', async () => {
    const e = (await read(post(typeform)))!
    expect(e.id).toBe('tok_789')
    expect(e.answers.map((a) => a.q)).toEqual(['What is your name?', 'Best number to reach you,', 'Your email', 'When is the wedding?', 'Which flowers?', 'Anything else we should know?'])
    expect(e.answers[4].a).toBe('Peonies, Roses')
    const p = readPerson(e.answers, guessQuestions(e.answers))
    expect(p).toMatchObject({ name: 'Dana Reed', phone: '+12125550142', email: 'dana@fernhill.localhost', date: '2027-06-12' })
    expect(askedFor(p)).toBe('Twelve tables and an arch by the lake. For 2027-06-12')
  })

  it('Jotform: answers from rawRequest, its own labels when `pretty` has them, and without them', async () => {
    const e = (await read(postForm(jotform)))!
    expect(e.id).toBe('6300000000000000001')
    expect(e.answers).toEqual([
      { q: 'Name', a: 'Priya Nair' },
      { q: 'E-mail', a: 'priya@fernhill.localhost' },
      { q: 'Phone', a: '(212) 555-0163' },
      { q: 'How can we help?', a: 'Flowers for a front desk, every Monday.' },
    ])
    const bare = (await read(postForm({ ...jotform, pretty: '' })))!
    expect(bare.answers.map((a) => a.q)).toEqual(['Your name', 'Email', 'Phone number', 'How can'])
    expect(readPerson(bare.answers, null)).toMatchObject({ name: 'Priya Nair', phone: '+12125550163', message: 'Flowers for a front desk, every Monday.' })
  })

  it('Framer: its inputs’ names, and its id from the header, whatever it calls the body', async () => {
    for (const type of ['application/json', 'text/plain']) {
      const e = (await read(post(framer, { ...framerHeaders, 'content-type': type })))!
      expect(e.id).toBe(framerHeaders['Framer-Webhook-Submission-Id'])
      expect(readPerson(e.answers, guessQuestions(e.answers))).toMatchObject({ name: 'Tom Vance', email: 'tom@fernhill.localhost', message: 'Do you deliver on Sundays?' })
    }
  })

  it('a plain form post, boxes that share a name, and first and last names apart', async () => {
    const body = new URLSearchParams([['first_name', 'Lena'], ['last_name', 'Osei'], ['phone', '212-555-0119'], ['service', 'Rugs'], ['service', 'Runners'], ['csrf_token', 'x'], ['utm_source', 'ads']]).toString()
    const e = (await read(new Request('https://app.test/in/x', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })))!
    expect(e.answers).toEqual([{ q: 'First name', a: 'Lena' }, { q: 'Last name', a: 'Osei' }, { q: 'Phone', a: '212-555-0119' }, { q: 'Service', a: 'Rugs, Runners' }])
    expect(readPerson(e.answers, guessQuestions(e.answers)).name).toBe('Lena Osei')
  })

  it('never keeps a password or a card, and a hidden field’s value is a bot’s', async () => {
    const e = (await read(postForm({ name: 'Lena Osei', email: 'lena@fernhill.localhost', password: 'hunter2', card_number: '4242424242424242', cvc: '123', note: 'my card is 4242 4242 4242 4242 ok' })))!
    expect(JSON.stringify(e.answers)).not.toMatch(/hunter2|4242|123"/)
    expect(e.answers.find((a) => a.q === 'Note')?.a).toBe('my card is [removed]ok')
    expect((await read(postForm({ name: 'x', _gotcha: 'spam' })))!.bot).toBe(true)
  })

  it('nothing in it, not a form, and too large are nothing', async () => {
    expect(await read(post({}))).toBeNull()
    expect(await read(post([1]))).toBeNull()
    expect(await read(post({ Name: 'x'.repeat(ENTRY_MAX_BYTES) }))).toBeNull()
  })
})

describe('the same entry', () => {
  it('is its tool’s own id, or the same words within a day', () => {
    const answers = [{ q: 'Name', a: 'Tom' }]
    const now = Date.parse('2026-12-30T00:05:00Z')
    expect(entryKey({ id: 'a', answers }, now)).toEqual({ key: 'id:a', yesterday: null })
    const late = entryKey({ id: null, answers }, now - 10 * 60_000)
    expect(entryKey({ id: null, answers }, now).yesterday).toBe(late.key)
    expect(entryKey({ id: null, answers: [{ q: 'Name', a: 'Tim' }] }, now).key).not.toBe(entryKey({ id: null, answers }, now).key)
  })
})

describe('which question is which', () => {
  const answers = [
    { q: 'Company name', a: 'Fernhill' },
    { q: 'Who should we ask for?', a: 'Dana Reed' },
    { q: 'Reach me at', a: '(212) 555-0142' },
    { q: 'Venue', a: 'The boathouse on the lake' },
  ]
  it('the model may only point at real questions, and never takes the number away', () => {
    expect(matched({ name: 2, phone: null, email: 1, date: 99, message: 4 }, answers)).toEqual({ phone: 'Reach me at', name: 'Who should we ask for?', message: 'Venue' })
  })
  it('a kept question that is gone from the form falls back, so nobody is dropped', () => {
    expect(readPerson([{ q: 'Mobile', a: '212 555 0142' }], { phone: 'Phone', name: 'Name' })).toMatchObject({ phone: '+12125550142' })
  })
  it('a company, a date and a long number are not a name or a phone', () => {
    const g = guessQuestions([{ q: 'Company name', a: 'Fernhill' }, { q: 'Event day', a: '2027-06-12' }, { q: 'Guests', a: '120' }])
    expect(g).toEqual({ date: 'Event day' })
  })
  it('field names read as words', () => {
    expect([fieldWords('q3_yourName'), fieldWords('pickup_date'), fieldWords('fullName')]).toEqual(['Your name', 'Pickup date', 'Full name'])
  })

  it('finds the answers a tool put inside `data`, as a list or as names', async () => {
    const list = await read(post({ eventId: 'e1', data: { submissionId: 's-1', fields: [{ key: 'q1', label: 'Your name', value: 'Dana Reed' }, { key: 'q2', label: 'Email', value: 'dana@fernhill.localhost' }] } }))
    expect(list).toMatchObject({ id: 's-1', answers: [{ q: 'Your name', a: 'Dana Reed' }, { q: 'Email', a: 'dana@fernhill.localhost' }] })
    expect((await read(post({ data: { name: 'Dana Reed', email: 'dana@fernhill.localhost' } })))!.answers.map((a) => a.q)).toEqual(['Name', 'Email'])
  })

  it('a field that may be hidden or may be asked keeps the entry', async () => {
    const e = (await read(postForm({ name: 'Dana Reed', company_website: 'fernhill.localhost' })))!
    expect(e).toMatchObject({ bot: false, maybeBot: true })
    expect(e.answers).toHaveLength(2)
  })
})
