import { describe, expect, it } from 'vitest'
import { numbersSaid, wasRead } from '../read-back'

const JOB = 'Saturday, January 2, between 10 and 11 AM, at 210 West 78th Street. Two wool rugs, $690 plus tax, and $40 for the pickup.'
const MOVE = 'Sunday, January 3, between 1 and 2 PM, instead of Saturday.'
const OURS = new Set([6, 480, 210, 690, 40])
const PRICE = "It's $6 a square foot, so $480 for the 8 by 10 and $210 for the 5 by 7. That's $690 plus tax for both. "

describe('wasRead', () => {
  it.each([
    JOB,
    `Let me read that back, Dana: ${JOB} Is that right?`,
    'Okay, Saturday January 2nd, between ten and eleven, at 210 West 78th. Two wool rugs, six hundred ninety dollars plus tax, and forty dollars for the pickup. Right?',
    'So Saturday, ten to eleven, at two ten West Seventy-Eighth Street, two wool rugs, six ninety plus tax and $40 for the pickup?',
    '$690 plus tax and forty dollars for the pickup, Saturday, 10 to 11, 210 West 78th. That is $690 plus tax, and forty dollars for the pickup.',
    `Saturday, January 2, uh, $390. Sorry: ${JOB}`,
  ])('was: %s', (said) => expect(wasRead(said, JOB, OURS)).toBe(true))

  it.each([
    '',
    'Sure, one moment while I check that for you, thanks so much for waiting, I appreciate it.',
    `${PRICE}Let me read that back: ${JOB.slice(0, JOB.indexOf(' Two'))}`,
    JOB.slice(0, JOB.indexOf(', and $40')),
    JOB.replace('$690', '$390'),
    JOB.replace('$690', 'three hundred ninety dollars'),
    JOB.replace('Saturday', 'Sunday'),
    JOB.replace('10 and 11', '1 and 2'),
    JOB.replace('210 West', '12 West'),
    JOB.replace('and $40', 'and $690, no $15'),
  ])('was not: %s', (said) => expect(wasRead(said, JOB, OURS)).toBe(false))

  it('a size said along is neither the hour nor a price', () => {
    const sized = JOB.replace('Two wool rugs, ', 'Two wool rugs, an 8 by 10 and a 5 by 7, for ')
    expect(wasRead(sized, sized, OURS)).toBe(true)
    expect(wasRead('Saturday between ten and eleven at two ten West 78th, an eight by ten and a five by seven, six hundred ninety dollars plus tax, and forty dollars for the pickup', sized, OURS)).toBe(true)
    expect(wasRead('Saturday, at 210 West 78th Street, an 8 by 10 and a 5 by 7, for $690 plus tax, and $40 for the pickup', sized, OURS)).toBe(false)
  })

  it('holds a move, which has no price, to its day and hour', () => {
    expect(wasRead(`So: ${MOVE} Is that right?`, MOVE, OURS)).toBe(true)
    expect(wasRead('Sunday from one to two then?', MOVE, OURS)).toBe(true)
    expect(wasRead('Sure, one moment while I check that for you.', MOVE, OURS)).toBe(false)
    expect(wasRead('Your pickup is Sunday, instead of Saturday.', MOVE, OURS)).toBe(false)
  })
})

it('hears numbers the ways people say them', () => {
  const values = (s: string) => numbersSaid(s).map((n) => n.values)
  expect(values('one thousand two hundred and forty five')).toEqual([[1245]])
  expect(values('between ten and eleven')).toEqual([[10], [11]])
  expect(values('one oh five Main')[0]).toContain(105)
  expect(values('twelve hundred')).toEqual([[1200]])
  expect(values('$1,245.50')).toEqual([[1245.5]])
})
