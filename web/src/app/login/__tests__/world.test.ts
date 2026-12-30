import { describe, expect, it } from 'vitest'
import { World, type Room } from '../world'
import { Field, GAP } from '../field'

const DESK: Room = { W: 1440, H: 900, r: 52, card: { x: 500, y: 180, w: 440, h: 640 } }
const PHONE: Room = { W: 390, H: 844, r: 42, card: { x: 16, y: 118, w: 358, h: 660 } }
const SHORT: Room = { W: 900, H: 780, r: 52, card: { x: 230, y: 122, w: 440, h: 640 } }

/** Seconds until it sits, or Infinity. */
function untilSits(w: World, max = 20) {
  for (let t = 0; t < max; t += 1 / 60) {
    if (w.mode === 'sit' && !w.moving) return t
    w.step(1 / 60)
  }
  return Infinity
}
function onCard(w: World) {
  expect(w.y).toBeCloseTo(w.card.y - w.r, 5)
  expect(w.x).toBeGreaterThanOrEqual(w.card.x + w.r - 4)
  expect(w.x).toBeLessThanOrEqual(w.card.x + w.card.w - w.r + 4)
}
/** The same "random" numbers every run. */
function numbers(seed: number) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

describe('where the drop is', () => {
  it.each([['computer', DESK], ['phone', PHONE], ['narrow window', SHORT]])('falls in and sits on the card: %s', (_, room) => {
    const w = new World(room)
    w.enter()
    expect(untilSits(w)).toBeLessThan(9)
    onCard(w)
    expect(w.hits.length).toBeGreaterThan(2)
    for (let i = 0; i < 3; i++) {
      expect(w.trip()).toBe(true)
      expect(untilSits(w)).toBeLessThan(9)
      onCard(w)
    }
  })

  it.each([['computer', DESK], ['phone', PHONE], ['narrow window', SHORT]])('ends up sitting on the card from any throw: %s', (_, room) => {
    const next = numbers(7)
    for (let i = 0; i < 1500; i++) {
      const w = new World(room)
      w.place()
      w.hold(next() * room.W * 1.2 - room.W * 0.1, next() * room.H * 1.2 - room.H * 0.1)
      w.throw((next() - 0.5) * 6000, (next() - 0.5) * 6000)
      if (i % 2) w.settle()
      const at = `throw ${i}`
      expect(untilSits(w), at).toBeLessThan(20)
      onCard(w)
    }
  })

  it('comes home when asked at any moment of its trip, and when the card changes under it', () => {
    for (let at = 0; at < 6; at += 0.1) {
      const w = new World(DESK)
      w.enter()
      w.step(0)
      for (let t = 0; t < at; t += 1 / 60) w.step(1 / 60)
      w.settle()
      w.resize({ ...DESK, card: { ...DESK.card, y: 330, h: 240 } })
      expect(untilSits(w), `at ${at}`).toBeLessThan(6)
      onCard(w)
    }
  })

  it('goes straight to its place for people who want no motion', () => {
    const w = new World(DESK)
    w.place()
    expect(w.moving).toBe(false)
    onCard(w)
  })
})

describe('the ground', () => {
  it('sends six colors of ring, one a landing, and each is gone in a second and a half', () => {
    const f = new Field()
    for (let i = 0; i < 9; i++) f.ring(0, 0, 900)
    expect(f.rings).toHaveLength(6)
    f.step(1.6)
    expect(f.moving).toBe(false)
  })

  it('has a dot in the middle of the page, where the CSS dots have one', () => {
    for (const W of [390, 391, 1440, 1453]) {
      expect(Number.isInteger((W / 2 - ((W / 2) % GAP)) / GAP)).toBe(true)
    }
  })
})
