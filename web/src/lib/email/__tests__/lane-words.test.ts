/** What Mail's lines say (lane-words.ts). */
import { describe, expect, it } from 'vitest'
import { comingBack, dayRange, laneTime, lineStatus, lineWords, peopleIn, restLine, usuallyAnswers } from '../lane-words'

const NOW = new Date(2026, 11, 29, 10, 0)
const at = (d: number, h = 8) => new Date(2026, 11, d, h).toISOString()
const back = (kind: 'snooze' | 'follow_up', until: string, now = false) => ({ kind, until, now })
const who = (name: string, b: ReturnType<typeof back>) => ({ from_name: name, from_email: `${name}@x.example`, back: b })

it('when', () => {
  expect([at(29, 9), at(28), at(24), new Date(2025, 11, 24).toISOString(), null].map((t) => laneTime(t, NOW))).toEqual(['9:00 AM', 'Yesterday', 'Dec 24', 'Dec 24, 2025', ''])
  expect(dayRange(at(3), at(15))).toBe('Dec 3 to 15')
  expect(dayRange(at(28), new Date(2027, 0, 4).toISOString())).toBe('Dec 28 to Jan 4')
  expect(dayRange(at(3), at(3, 12))).toBe('Dec 3')
})
it('what: the ask, then the subject, and that a line is still loading', () => {
  expect(lineWords({ ask: 'Wants a call', subject: 'January' })).toEqual({ main: 'Wants a call', rest: 'January' })
  expect(lineWords({ subject: 'January', snippet: 'Hi' })).toEqual({ main: 'January', rest: 'Hi' })
  expect(lineWords({})).toBeNull()
  expect(lineWords({ header_unavailable: true })?.main).toBe('Couldn’t load this line')
  expect(lineWords({ subject: '' })?.main).toBe('No subject')
})
it('how it stands', () => {
  expect(lineStatus({ held: true }, NOW)).toBe('Reply ready')
  expect(lineStatus({ held: true, back: back('follow_up', at(29), true) }, NOW)).toBe('Follow-up ready')
  expect(lineStatus({ back: back('follow_up', at(29), true) }, NOW)).toBe('No answer')
  expect(lineStatus({ back: back('follow_up', at(30)) }, NOW)).toBe('Back tomorrow')
  expect(lineStatus({}, NOW)).toBe('')
})
it('how long they take, only after two answers', () => {
  const m = (d: number, h: number, mine: boolean) => ({ date: at(d, h), mine })
  expect(usuallyAnswers([m(1, 8, true), m(1, 12, false)])).toBeNull()
  expect(usuallyAnswers([m(1, 8, true), m(1, 12, false), m(2, 8, true), m(3, 6, false)])).toBe('Within a day')
  expect(usuallyAnswers([m(1, 8, true), m(3, 9, false), m(4, 8, true), m(6, 9, false)])).toBe('Within 3 days')
  expect(usuallyAnswers([m(1, 8, false), m(2, 8, false), m(3, 8, false)])).toBeNull()
})
it('who wrote', () => {
  const f = (name: string | null, email = `${name}@x.example`) => ({ from: { name, email } })
  const own = new Set(['jordan@x.example'])
  expect(peopleIn([f('Dana Whitlock'), f('jordan'), f('Dana Whitlock'), f('Lena Ortiz')], own)).toBe('Dana, you and Lena')
  expect(peopleIn([f('jordan')], own)).toBe('You')
  expect(peopleIn(['A', 'B', 'C', 'D'].map((n) => f(n)), own)).toBe('A, B and 2 others')
})
describe('under Nothing needs you', () => {
  it('names who comes back first, and how many come after', () => {
    expect(comingBack([], NOW)).toBeNull()
    expect(comingBack([who('Ruth', back('follow_up', at(29), true))], NOW)).toBeNull()
    expect(comingBack([who('Owen', back('snooze', at(31))), who('Ruth', back('follow_up', at(30)))], NOW)).toBe('Ruth comes back tomorrow if nobody answers. One more comes back later.')
    expect(comingBack([who('Dana', back('follow_up', at(31))), who('Theo', back('follow_up', at(31)))], NOW)).toBe('Dana and Theo come back Thursday if they don’t answer.')
    expect(comingBack([who('Owen', back('snooze', at(29, 15)))], NOW)).toBe('The email from Owen comes back at 3:00 PM.')
  })
  it('counts the rest', () => {
    expect(restLine(39, 26)).toBe('The other 39 are sorted, and 26 things are done.')
    expect(restLine(1, 0)).toBe('The other one is sorted.')
    expect(restLine(0, 1)).toBe('1 thing is done.')
    expect(restLine(0, 0)).toBeNull()
  })
})

it('says why an email is in Junk, from what is in it', async () => {
  const { isAway, junkWords } = await import('../lane-words')
  expect(junkWords({ from: 'help@acct.example', text: 'Confirm your password', inSpam: true })).toEqual({ lead: 'In Spam.', why: 'It looks like someone pretending to be a person or a company they aren’t. It came from help@acct.example. It mentions a password.' })
  expect(junkWords({ from: null, text: 'Hello', inSpam: false })).toEqual({ lead: 'This looks like junk.', why: 'It looks like someone pretending to be a person or a company they aren’t.' })
  expect([isAway({ folder: 'spam' }), isAway({ tidied: 'b' }), isAway({ folder: 'inbox' })]).toEqual([true, true, false])
})
