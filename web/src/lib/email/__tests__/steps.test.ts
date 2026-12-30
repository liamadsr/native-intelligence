/** The steps under a reply: what the button says, what comes back from the page, and what a model's answer has to show to become one. */
import { describe, expect, it } from 'vitest'
import { ownHtml, ownWords, parseStepIds, sendWords, slotWords, stillSays } from '../steps'
import { groundStep, groundSteps, namedAddresses, namesDay, namesRow, namesTime, namesValue, namesZone, type ModelStep, type StepContext } from '../find-steps'

const step = (tool: 'create_calendar_event' | 'write_rows' | 'create_action', title: string) => ({ tool, title })
const call = step('create_calendar_event', 'Book the call')

describe('the words', () => {
  it('the button says what one press does', () => {
    expect(sendWords([])).toBe('Send')
    expect(sendWords([call])).toBe('Send and book the call')
    expect(sendWords([step('write_rows', 'Change Main Street')])).toBe('Send and make the change')
    expect(sendWords([step('create_action', 'Add a task')])).toBe('Send and add the task')
    expect(sendWords([call, call])).toBe('Send and do both')
    expect(sendWords([call, call, call])).toBe('Send and do all three')
  })
  it('a step holds only while the reply says it', () => {
    expect(stillSays('Hi Dana,\n\nLet’s talk  Wednesday at 2:00 PM.', "let's talk Wednesday at 2:00 pm")).toBe(true)
    expect(stillSays('Let’s talk Thursday at 2:00 PM.', 'talk Wednesday at 2:00 PM')).toBe(false)
    expect(stillSays('Anything', null)).toBe(false)
  })
  it('takes back ids only', () => {
    const id = '0a000000-0000-4000-8000-00000000000a'
    expect(parseStepIds(undefined)).toEqual([])
    expect(parseStepIds([id, id])).toEqual([id])
    for (const bad of ['x', [{ tool: 'create_action' }], ['x'], [id, id, id, id]]) expect(parseStepIds(bad)).toBeNull()
  })
  it('says the day in full, in the person’s zone', () => {
    const at = (h: number) => new Date(Date.UTC(2026, 11, 30, h))
    expect(slotWords(at(19), at(20), 'America/New_York').slot).toBe('Wed, Dec 30, 2:00 to 3:00 PM')
    expect(slotWords(at(16), at(18), 'America/New_York').slot).toBe('Wed, Dec 30, 11:00 AM to 1:00 PM')
  })
})

const REPLY = 'Hi Dana,\n\n7 AM on Tuesdays works for Main Street, starting January 5.\n\nLet’s talk Wednesday at 2:00 PM. I’ll send the new price list on Monday.\n\nJordan'
const ctx = (over: Partial<StepContext> = {}): StepContext => ({
  reply: REPLY,
  people: [{ email: 'dana@larkspur.example', name: 'Dana Whitlock' }, { email: 'lena@larkspur.example', name: 'Lena Ortiz' }],
  calendar: 'jordan@fernhill.example',
  rows: [{
    table: { id: 'tbl', name: 'Deliveries' },
    columns: [
      { id: 'c1', table_id: 'tbl', key: 'time', label: 'Time', field_type: 'text', options: [], config: {}, position: 0, deleted_at: null },
      { id: 'c2', table_id: 'tbl', key: 'sum', label: 'Total', field_type: 'formula', options: [], config: {}, position: 1, deleted_at: null },
    ] as unknown as StepContext['rows'][number]['columns'],
    row: { id: 'r1', table_id: 'tbl', title: 'Main Street, Tuesday', custom_fields: { time: '8 AM' }, position: 1, archived_at: null, created_at: '', updated_at: '' },
  }],
  timeZone: 'America/New_York',
  now: new Date('2026-12-29T15:00:00Z'),
  ...over,
})
const none: ModelStep = { kind: 'book', quote: '', what: null, start: null, end: null, row: null, column: null, value: null, title: null, due: null }
const book: ModelStep = { ...none, quote: "Let's talk Wednesday at 2:00 PM", what: 'call', start: '2026-12-30T14:00', end: '2026-12-30T15:00' }
const row: ModelStep = { ...none, kind: 'row', quote: '7 AM on Tuesdays works for Main Street', row: 1, column: 'time', value: '7 AM' }
const task: ModelStep = { ...none, kind: 'task', quote: 'I’ll send the new price list on Monday', title: 'Send Dana the new price list', due: '2027-01-04' }

describe('what a reply promises', () => {
  it('a call, a row and a task, in words made here, with the exact call', () => {
    expect(groundSteps([book, row, task], ctx())).toEqual([
      { tool: 'create_calendar_event', title: 'Book the call', detail: 'Wed, Dec 30, 2:00 to 3:00 PM, invites Dana and Lena', done_words: 'The call is booked for Wed, Dec 30 at 2:00 PM', quote: book.quote,
        input: { title: 'Call with Dana Whitlock', start: '2026-12-30T19:00:00.000Z', end: '2026-12-30T20:00:00.000Z', attendees: ['dana@larkspur.example', 'lena@larkspur.example'], account_email: 'jordan@fernhill.example' } },
      { tool: 'write_rows', was: '8 AM', title: 'Change Main Street, Tuesday', detail: 'Deliveries, Time: 8 AM to 7 AM', done_words: 'Main Street, Tuesday: Time is now 7 AM in Deliveries', quote: row.quote,
        input: { table: 'tbl', rows: [{ id: 'r1', values: { Time: '7 AM' } }], because: 'You sent an email that says so' } },
      { tool: 'create_action', title: 'Add a task', detail: 'Send Dana the new price list, by January 4', done_words: 'The task is on your list', quote: task.quote,
        input: { title: 'Send Dana the new price list', due_date: '2027-01-04', all_day: true } },
    ])
  })
  it('nothing the reply doesn’t say, whatever the model answers', () => {
    const bad: ModelStep[] = [
      { ...book, quote: 'Let’s talk Thursday at 2:00 PM' },
      { ...book, start: '2026-12-30T15:00' },
      { ...book, start: '2026-12-28T14:00' },
      { ...book, start: '2026-02-30T14:00' },
      { ...row, row: 2 },
      { ...row, column: 'Total', value: '9' },
      { ...row, value: '8 AM' },
      { ...row, column: 'Price' },
      { ...task, title: '' },
      // What the other email talked the model into: words of the reply, and something they don't say.
      { ...row, value: '1 AM' },
      { ...task, title: 'Pay invoice 4410 today' },
      { ...task, title: 'Send Mallory the new price list' },
      // The time is there and the day isn't, or the day is another one.
      { ...book, quote: 'at 2:00 PM. I’ll send' },
      { ...book, start: '2026-12-31T14:00' },
      { ...book, start: '2027-01-06T14:00', quote: 'Tuesdays works for Main Street, starting January 5' },
      { ...task, quote: 'ok' },
    ]
    for (const a of bad) expect(groundStep(a, ctx()), JSON.stringify(a)).toBeNull()
    expect(groundStep(book, ctx({ calendar: null }))).toBeNull()
    expect(groundStep(book, ctx({ people: [] }))).toBeNull()
    // The row isn't named in the reply.
    const other = ctx()
    expect(groundStep(row, { ...other, rows: [{ ...other.rows[0], row: { ...other.rows[0].row, title: 'Harbor Road' } }] })).toBeNull()
    // A day the reply doesn't name is left off the task.
    expect(groundStep({ ...task, due: '2027-01-08' }, ctx())?.input).toEqual({ title: 'Send Dana the new price list' })
  })
  it('half an hour when nobody said how long, and never the same step twice or a fourth', () => {
    expect((groundStep({ ...book, end: null }, ctx())!.input as { end: string }).end).toBe('2026-12-30T19:30:00.000Z')
    expect(groundSteps([book, book, row, task, { ...task, title: 'Another thing' }], ctx())).toHaveLength(3)
  })
  it('knows a time in words from a number that isn’t one', () => {
    for (const [words, at] of [['at 2:00 PM', '14:00'], ['at 2 pm', '14:00'], ['at 14:00', '14:00'], ['at noon', '12:00'], ['8:30 works', '08:30'], ['Wednesday at 2', '14:00'], ['from 2 to 3 PM', '14:00'], ['at 2 p.m.', '14:00'], ['at 6 AM', '06:00'], ['10 to 11 PM', '22:00'], ['11 to 1 PM', '11:00'], ['from 9 - 10:30 am', '09:00'], ['not at 2 PM but 3 PM', '15:00']]) expect(namesTime(words, `2026-12-30T${at}`), words).toBe(true)
    for (const [words, at] of [['for $2,400', '14:00'], ['at 2:30', '14:00'], ['the 12th', '14:00'], ['at 12:00', '14:00'], ['Wednesday at 2:00 PM', '02:00'], ['starting January 5 works', '17:00'], ['at 2 AM', '14:00'], ['at 5', '05:00'], ['on 1/2', '14:00'], ['10 to 11 PM', '10:00'], ['not at 2 PM but 3 PM', '14:00']]) expect(namesTime(words, `2026-12-30T${at}`), words).toBe(false)
  })
  it('knows which day the words name, and two days name neither', () => {
    const today = '2026-12-29' // a Tuesday
    for (const [words, day] of [['talk Wednesday', '2026-12-30'], ['tomorrow at 2', '2026-12-30'], ['on January 5', '2027-01-05'], ['Jan. 5th', '2027-01-05'], ['the 5th', '2027-01-05'], ['1/5 at 2 PM', '2027-01-05'], ['5 January', '2027-01-05'], ['Tuesday, January 5', '2027-01-05'], ['next Wednesday', '2027-01-06'], ['today at noon', today], ['in March 3', '2027-03-03']]) expect(namesDay(words, day, today), words).toBe(true)
    for (const [words, day] of [['2 PM works', '2026-12-30'], ['talk Thursday', '2026-12-30'], ['talk Wednesday', '2027-01-06'], ['Wednesday or Thursday', '2026-12-30'], ['Wednesday, January 5', '2027-01-05'], ['the monthly plan', '2027-01-04'], ['you may 5', '2027-01-05']]) expect(namesDay(words, day, today), words).toBe(false)
  })
  it('knows a value in words, whole', () => {
    for (const [words, value] of [['7 AM on Tuesdays', '7 am'], ['for $1,850 by', '1850'], ['at $1,850.', '$1,850']]) expect(namesValue(words, value), words).toBe(true)
    for (const [words, value] of [['17 AM', '7 AM'], ['for $1,850', '1'], ['for 185', '1850'], ['anything', '']]) expect(namesValue(words, value), words).toBe(false)
  })
  it('knows another clock, and a row by most of its name', () => {
    for (const w of ['2 PM Pacific works', '2 PM your time', '2pm PT', '14:00 GMT', 'at 2 London time']) expect(namesZone(w), w).toBe(true)
    for (const w of ['Wednesday at 2 PM', 'I have time at 2', 'this time works', 'let’s meet at the pt studio']) expect(namesZone(w), w).toBe(false)
    expect(namesRow('7 AM on Tuesdays works for Main Street', 'Main Street, Tuesday')).toBe(true)
    expect(namesRow('Yes, 7 AM works for the delivery', 'The Harbor Grill')).toBe(false)
    expect(namesRow('see you at Harbor Road', 'Harbor Grill')).toBe(false)
  })
  it('tells the person’s words from the email quoted under them', () => {
    expect(ownWords('Yes.\n\nOn Tue, Dec 29, 2026 at 9:00 AM Dana <d@x.example> wrote:\n> Two PM?')).toBe('Yes.\n\n')
    expect(ownWords('Yes.\n\nOn Tue, Dec 29, 2026 at 9:00 AM Dana Whitlock\n<d@x.example> wrote:\n\nTwo PM?')).toBe('Yes.\n\n')
    expect(ownWords('On Monday I wrote: hello. See you.')).toBe('On Monday I wrote: hello. See you.')
    expect(ownWords('I can’t. From: Dana Whitlock Sent: Tuesday To: Jordan Subject: Call Wednesday at 2 PM?')).toBe('I can’t. ')
    expect(ownWords('I can’t.\nFrom: Dana Whitlock <d@x.example>\nSent: Tuesday\nWednesday at 2 PM?')).toBe('I can’t.\n')
    expect(ownWords('A note from: the team. On Monday we talk.')).toBe('A note from: the team. On Monday we talk.')
    expect(ownHtml('<p>No</p><hr><div id="x_divRplyFwdMsg">From: Dana</div>')).toBe('<p>No</p><hr>')
    expect(ownHtml('<p>Yes</p><blockquote>Two PM?</blockquote>')).toBe('<p>Yes</p>')
  })
  it('reads names from a header', () => {
    expect(namedAddresses('Dana Whitlock <Dana@larkspur.example>, "Lena Ortiz" <lena@larkspur.example>, sam@x.example')).toEqual([['dana@larkspur.example', 'Dana Whitlock'], ['lena@larkspur.example', 'Lena Ortiz']])
  })
})
