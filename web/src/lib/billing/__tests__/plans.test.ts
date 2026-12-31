/** The words and numbers made from the plans, which way a move goes, and what the admin page works out. */
import { describe, expect, it } from 'vitest'
import { BUSINESS, PLANS } from '@/test/plans'
import { leftOver } from '../admin-plans'
import { moveDirection, type PlanPrice } from '../change-plan'
import { basePlan, compareAi, compareTable, fromPrice, lowestMonthly, madeLines, money, yearlyPerMonth, yearlySaving } from '../plans'

describe('the plans in words', () => {
  it('writes money without cents it doesn’t have', () => {
    expect([3800, 3850, 125000].map(money)).toEqual(['$38', '$38.50', '$1,250'])
  })
  it('starts from the lowest price, and from nothing without plans', () => {
    expect(lowestMonthly(PLANS)).toBe(3700)
    expect(fromPrice(PLANS)).toBe('from $37 a month')
    expect(fromPrice(null)).toBeNull()
  })
  it('makes the lines with numbers in them', () => {
    const business = PLANS.plans.find((p) => p.id === BUSINESS)!
    expect(madeLines(business, basePlan(PLANS))).toEqual(['3 times the AI of Pro', 'Pay yearly and save $120'])
    expect(yearlyPerMonth(92400)).toBe(7700)
    expect(yearlySaving({ month: 1000, year: 12000 })).toBeNull()
  })
  it('compares the AI without ever saying dollars', () => {
    expect(compareAi(15, 15)).toEqual({ kind: 'included' })
    expect(compareAi(45, 15)).toEqual({ kind: 'times', times: 3 })
    expect(compareAi(50, 15)).toEqual({ kind: 'more' })
    expect(JSON.stringify(compareTable(PLANS))).not.toMatch(/\$/)
  })
  it('gives every row a cell for every plan', () => {
    for (const s of compareTable(PLANS)) for (const r of s.rows) expect(r.cells).toHaveLength(PLANS.plans.length)
  })
})

describe('moveDirection', () => {
  const at = (planId: string, interval: 'month' | 'year', amount: number, aiLimit: number | null): PlanPrice => ({ planId, interval, amount, aiLimit })
  const pro = at('pro', 'month', 3800, 15)
  const biz = at('biz', 'month', 8800, 45)
  const bizYear = at('biz', 'year', 93600, 45)
  it.each([
    [pro, biz, 'up'],
    [biz, pro, 'down'],
    [biz, bizYear, 'up'],
    [bizYear, biz, 'down'],
    [bizYear, pro, 'down'],
    [biz, biz, 'same'],
    // On an older, higher price of a smaller plan: a bigger plan is still up.
    [at('pro', 'month', 9900, 15), biz, 'up'],
    // The hidden plan has no limit, so the money says.
    [at('old', 'month', 9900, null), pro, 'down'],
    [at('old', 'month', 9900, null), at('max', 'month', 21800, 150), 'up'],
  ])('%o to %o is %s', (from, to, way) => expect(moveDirection(from as PlanPrice, to as PlanPrice)).toBe(way))
})

describe('leftOver', () => {
  it('takes the fees and the AI from the price, as the design counted it', () => {
    expect([leftOver(3800, 'month', 15), leftOver(8800, 'month', 45), leftOver(93600, 'year', 45), leftOver(21800, 'month', 150), leftOver(237600, 'year', 150)]).toEqual([21, 40, 30, 60, 41])
    expect(leftOver(null, 'year', 15)).toBeNull()
  })
})
