/** The money of one press: what it is likely to cost, and what is left of it. */
import { describe, expect, it } from 'vitest'
import { estimatePress, newPressWork, nextMonthStartIso, PRESS_BUDGET_DOLLARS, pressBudgetLeft, PROSPECTING_MONTHLY_CAP_DOLLARS } from '../spend'

describe('estimatePress', () => {
  it('is $0.75 for a new press, and less without people', () => {
    expect(estimatePress(newPressWork())).toBe(0.75)
    expect(estimatePress(newPressWork(false))).toBe(0.63)
  })

  it('rounds up to the cent, never down, and not past a whole cent', () => {
    expect(estimatePress({ searches: 0, toScore: 1, peopleCompanies: 0 })).toBe(0.02)
    expect(estimatePress({ searches: 1, toScore: 0, peopleCompanies: 0 })).toBe(0.03)
    expect(estimatePress({ searches: 0, toScore: 0, peopleCompanies: 0 })).toBe(0)
  })

  it('never says more than one press can spend', () => {
    expect(estimatePress({ searches: 8, toScore: 1000, peopleCompanies: 10 })).toBe(PRESS_BUDGET_DOLLARS)
  })
})

describe('pressBudgetLeft', () => {
  it('is the press’s own money less what its steps took', () => {
    expect(pressBudgetLeft(2, 0, 0)).toBe(2)
    expect(pressBudgetLeft(2, 0.24, 0.24)).toBe(1.76)
  })

  it('is never more than the month has left', () => {
    expect(pressBudgetLeft(2, 0.5, PROSPECTING_MONTHLY_CAP_DOLLARS - 0.3)).toBe(0.3)
    expect(pressBudgetLeft(2, 0, PROSPECTING_MONTHLY_CAP_DOLLARS)).toBe(0)
  })

  it('is never negative, and a broken budget is zero, not unlimited', () => {
    expect(pressBudgetLeft(2, 2.01, 5)).toBe(0)
    expect(pressBudgetLeft(NaN, 0, 0)).toBe(0)
  })
})

describe('nextMonthStartIso', () => {
  it('is the first instant of the next UTC month, over a year’s end too', () => {
    expect(nextMonthStartIso(new Date('2026-11-14T10:00:00Z'))).toBe('2026-12-01T00:00:00.000Z')
    expect(nextMonthStartIso(new Date('2026-12-31T23:59:59Z'))).toBe('2027-01-01T00:00:00.000Z')
    expect(nextMonthStartIso(new Date('2027-01-31T00:00:00Z'))).toBe('2027-02-01T00:00:00.000Z')
  })
})
