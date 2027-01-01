import { expect, it } from 'vitest'
import { dayBlocks } from '../day-blocks'

const day = new Date(2026, 11, 30)
const at = (h: number, m = 0) => new Date(2026, 11, 30, h, m).toISOString()
const ev = (id: string, from: string, to: string, over = {}) => ({ id, title: id, startDate: from, endDate: to, ...over })

it('nine to five, wider for what falls outside, with the held time among the rest', () => {
  const out = dayBlocks([ev('early', at(7, 30), at(8)), ev('all', at(0), at(23), { isAllDay: true })], day, { start: at(14), end: at(15), booked: false })
  expect([out.from, out.to]).toEqual([7, 17])
  expect(out.blocks.map((b) => [b.id, b.from, b.to])).toEqual([['early', 7.5, 8], ['held', 14, 15]])
})
it('what overlaps stands side by side, and what doesn’t has the width', () => {
  const { blocks } = dayBlocks([ev('a', at(9), at(12)), ev('b', at(10), at(11)), ev('c', at(11), at(12)), ev('d', at(13), at(14))], day, null)
  expect(blocks.map((b) => [b.id, b.lane, b.lanes])).toEqual([['a', 0, 2], ['b', 1, 2], ['c', 1, 2], ['d', 0, 1]])
})
it('once it is booked the call is drawn once', () => {
  expect(dayBlocks([ev('call', at(14), at(15))], day, { start: at(14), end: at(15), booked: true }).blocks.map((b) => b.id)).toEqual(['held'])
})
