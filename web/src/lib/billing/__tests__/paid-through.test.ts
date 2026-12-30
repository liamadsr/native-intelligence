import type Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { paidThrough } from '../subscription-sync'

const START = Date.UTC(2027, 0, 5) / 1000
const END = Date.UTC(2027, 1, 5) / 1000
const line = (end: number, proration = false, amount = 3800) => ({ amount, period: { start: START, end }, parent: { subscription_item_details: { proration } } })
const sub = (status: string, lines: unknown[]) =>
  ({ items: { data: [{ current_period_start: START, current_period_end: END }] }, latest_invoice: { status, lines: { data: lines } } }) as unknown as Stripe.Subscription

describe('paidThrough', () => {
  it('is the end of the period a paid renewal covers', () => {
    expect(paidThrough(sub('paid', [line(END)]))).toEqual({ paid_through: '2027-02-05T00:00:00.000Z' })
  })
  it('is nothing while the renewal is a draft or open', () => {
    for (const status of ['draft', 'open', 'uncollectible', 'void']) expect(paidThrough(sub(status, [line(END)]))).toEqual({})
  })
  it('is nothing for the difference of a move up: that isn’t the renewal', () => {
    expect(paidThrough(sub('paid', [line(END, true, -1200), line(END, true, 2800)]))).toEqual({})
  })
  it('is the year’s end when a month became a year, though Stripe calls both lines prorations', () => {
    expect(paidThrough(sub('paid', [line(START + 86400, true, -8800), line(END, true, 93600)]))).toEqual({ paid_through: '2027-02-05T00:00:00.000Z' })
  })
  it('is nothing for a bill of an earlier period, or one that wasn’t read', () => {
    expect(paidThrough(sub('paid', [line(START)]))).toEqual({})
    expect(paidThrough({ ...sub('paid', []), latest_invoice: 'in_1' } as Stripe.Subscription)).toEqual({})
  })
  it('takes the bill it is given over the newest one', () => {
    const s = sub('paid', [line(END, true, -1200), line(END, true, 2800)])
    expect(paidThrough(s, sub('paid', [line(END)]).latest_invoice)).toEqual({ paid_through: '2027-02-05T00:00:00.000Z' })
  })
})
