/** When an email comes back, and the times a person can name (returns.ts). Local time throughout. */
import { describe, expect, it } from 'vitest'
import { asksSomething, choiceTime, dueDay, followUpChoices, parseReturn, parseWhen, returnDay, returnState, sinceDay, snoozeChoices } from '../returns'

const NOW = new Date(2026, 11, 29, 10, 0) // a Tuesday
const own = new Set(['jordan@fernhill.example'])
const ME = 'Jordan@fernhill.example'
const THEM = 'dana@larkspur.example'
const at = (day: number, hour = 8, minute = 0) => new Date(2026, 11, day, hour, minute)

describe('returnState', () => {
  const row = (kind: 'snooze' | 'follow_up', over = {}) => ({ kind, until: at(31).toISOString(), set_at: at(29).toISOString(), message_id: 'm1', sooner: true, ...over })
  const mail = (from: string, id: string, when: Date) => ({ from_email: from, provider_message_id: id, last_message_at: when.toISOString() })
  const state = (r: ReturnType<typeof row>, t: ReturnType<typeof mail>, now: Date) => returnState(r, t, own, now.getTime())

  it('a snooze waits for its day', () => {
    const same = mail(THEM, 'm1', at(28))
    expect(state(row('snooze'), same, at(30))).toBe('waiting')
    expect(state(row('snooze'), same, at(31))).toBe('back')
  })
  it('and is back as soon as they write, unless told not to', () => {
    const wrote = mail(THEM, 'm2', at(30))
    expect(state(row('snooze'), wrote, at(30, 9))).toBe('back')
    expect(state(row('snooze', { sooner: false }), wrote, at(30, 9))).toBe('waiting')
  })
  it('the person’s own reply doesn’t bring it back early, and ends it once it was back', () => {
    expect(state(row('snooze'), mail(ME, 'm2', at(30)), at(30, 9))).toBe('waiting')
    expect(state(row('snooze'), mail(ME, 'm2', at(31, 12)), at(31, 13))).toBe('over')
  })
  it('a follow-up ends when they answer, and is back on its day when nobody did', () => {
    expect(state(row('follow_up'), mail(ME, 'm1', at(29)), at(30))).toBe('waiting')
    expect(state(row('follow_up'), mail(ME, 'm1', at(29)), at(31))).toBe('back')
    expect(state(row('follow_up'), mail(THEM, 'm2', at(30)), at(30, 9))).toBe('over')
  })
  it('a follow-up for an email that never went is over on its day', () => {
    expect(state(row('follow_up'), mail(THEM, 'm1', at(28)), at(31))).toBe('over')
  })
})

describe('the times offered', () => {
  const ids = (now: Date) => snoozeChoices(now).map((c) => c.id)
  it('fit the hour, and next week is never tomorrow', () => {
    expect(ids(NOW)).toEqual(['afternoon', 'tomorrow', 'week'])
    expect(ids(at(29, 15))).toEqual(['evening', 'tomorrow', 'week'])
    expect(ids(at(29, 20))).toEqual(['tomorrow', 'week'])
    for (let d = 20; d < 28; d++) {
      const [tomorrow, week] = snoozeChoices(at(d, 20)).map((c) => c.at)
      expect(week.getDay()).toBe(1)
      expect(week > tomorrow).toBe(true)
    }
  })
  it('a wait for an answer: the person’s days, and a week, once each', () => {
    expect(followUpChoices(NOW, 3).map((c) => c.label)).toEqual(['If no answer in 3 days', 'If no answer in a week'])
    expect(followUpChoices(NOW, 7)).toHaveLength(1)
    expect(followUpChoices(NOW, 1)[0].label).toBe('If no answer in a day')
  })
})

describe('parseWhen', () => {
  it.each([
    ['fri 3pm', new Date(2027, 0, 1, 15)],
    ['Friday at 3:30 pm', new Date(2027, 0, 1, 15, 30)],
    ['tomorrow', at(30)],
    ['tomorrow evening', at(30, 18)],
    ['jan 14', new Date(2027, 0, 14, 8)],
    ['January 14th, 9am', new Date(2027, 0, 14, 9)],
    ['1/14', new Date(2027, 0, 14, 8)],
    ['in 3 days', new Date(2027, 0, 1, 8)],
    ['a week', new Date(2027, 0, 5, 8)],
    ['2 hours', at(29, 12)],
    ['tue', new Date(2027, 0, 5, 8)],
    ['3pm', at(29, 15)],
    ['9am', at(30, 9)],
    ['noon', at(29, 12)],
    ['next month', new Date(2027, 0, 1, 8)],
  ])('%s', (words, when) => expect(parseWhen(words, NOW)).toEqual(when))
  it.each(['', 'soon', 'feb 31', '13/40', '25:00', '14pm', 'today 9am', 'in 0 days', 'in 900 days', 'in 20 months'])('not a time: “%s”', (words) => expect(parseWhen(words, NOW)).toBeNull())
})

it('says days in words', () => {
  expect(returnDay(at(29, 15), NOW)).toBe('3:00 PM')
  expect(returnDay(at(30), NOW)).toBe('tomorrow')
  expect(returnDay(new Date(2027, 0, 1, 8), NOW)).toBe('Friday')
  expect(returnDay(new Date(2027, 0, 14, 8), NOW)).toBe('January 14')
  expect([29, 28, 24, 10].map((d) => sinceDay(at(d).toISOString(), NOW))).toEqual(['today', 'yesterday', 'Thursday', 'December 10'])
  expect(sinceDay('nonsense', NOW)).toBe('')
  expect([at(29, 13), at(30), new Date(2027, 0, 4, 8), new Date(2027, 0, 1, 15)].map((d) => choiceTime(d, NOW))).toEqual(['1:00 PM', 'Wed, 8:00 AM', 'Mon, Jan 4', 'Fri, 3:00 PM'])
})

it('finds the day an email says it is due', () => {
  expect(dueDay('Wants $1,850 by January 15', NOW)).toEqual(new Date(2027, 0, 15, 8))
  expect(dueDay('Needs the files before Friday', NOW)).toEqual(new Date(2027, 0, 1, 8))
  expect(dueDay('Asks which day works', NOW)).toBeNull()
  expect(dueDay(null, NOW)).toBeNull()
})

it('knows a question, and not one that is only quoted', () => {
  expect(asksSomething('Could you do Wednesday?\n\nJordan')).toBe(true)
  expect(asksSomething('Works for me.\n\n> Could you do Wednesday?')).toBe(false)
  expect(asksSomething('Works.\nOn Tue, Dec 29, 2026 Dana wrote:\nCould you?')).toBe(false)
  expect(asksSomething('See https://x.example/?a=1 for it.')).toBe(false)
})

it('takes only a time still to come from a page, and one already due from an undo', () => {
  const nowMs = NOW.getTime()
  const past = { kind: 'snooze', until: at(20).toISOString() }
  expect(parseReturn({ kind: 'snooze', until: at(30).toISOString(), sooner: false }, { nowMs })).toEqual({ kind: 'snooze', until: at(30).toISOString(), sooner: false })
  expect(parseReturn({ kind: 'follow_up', until: at(30).toISOString() }, { nowMs })).toEqual({ kind: 'follow_up', until: at(30).toISOString() })
  expect(parseReturn(past, { nowMs })).toBeNull()
  expect(parseReturn(past, { nowMs, past: true })).toMatchObject({ kind: 'snooze' })
  for (const bad of [null, {}, { kind: 'later', until: at(30).toISOString() }, { kind: 'snooze', until: 'soon' }, { kind: 'snooze', until: '2031-01-01T00:00:00Z' }]) expect(parseReturn(bad, { nowMs })).toBeNull()
})
