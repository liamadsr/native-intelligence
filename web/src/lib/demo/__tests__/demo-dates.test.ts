import { describe, expect, it } from 'vitest'
import { daysToMove, moveDates } from '../demo-dates'

describe('daysToMove', () => {
  it('counts the reader’s own days, whatever the hour', () => {
    expect(daysToMove('2026-12-28', new Date(2026, 11, 28, 0, 5))).toBe(0)
    expect(daysToMove('2026-12-28', new Date(2026, 11, 28, 23, 55))).toBe(0)
    expect(daysToMove('2026-12-28', new Date(2027, 2, 15, 9))).toBe(77)
  })
  it('moves by whole weeks where the weekday has to hold', () => {
    // Saturday of the same week, then the Sunday after it.
    expect(daysToMove('2026-12-28', new Date(2027, 0, 2, 9), true)).toBe(0)
    expect(daysToMove('2026-12-28', new Date(2027, 0, 3, 9), true)).toBe(7)
  })
  it('leaves a recording with no usable day alone', () => {
    expect(daysToMove('soon', new Date())).toBe(0)
  })
})

describe('moveDates', () => {
  it('moves dates and keeps their time and zone, at any depth', () => {
    expect(moveDates({ due: '2026-12-31', rows: [{ at: '2026-12-28T09:42:00' }, { at: '2026-12-28T09:42:00.123+00:00' }] }, 2)).toEqual({
      due: '2027-01-02',
      rows: [{ at: '2026-12-30T09:42:00' }, { at: '2026-12-30T09:42:00.123+00:00' }],
    })
  })
  it('leaves everything that is not a date', () => {
    const other = { id: '2026-1228', text: 'Launch on 2026-12-28', n: 20261228, none: null, on: true }
    expect(moveDates(other, 5)).toEqual(other)
  })
})
