/**
 * The agent's day (../hero-day.tsx): the scroll as its clock, forwards and
 * back, with nothing that snaps; what the markup says before
 * (or without) the 3D drawing; and that the 3D library stays out of the
 * page's first load.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentDot } from '../agent-dot'
import { HeroDay } from '../hero-day'
import { INK, dotRadius, lineRadius } from '../hero-day-scene'
import { END, EVENTS, LEAD, LOGO, NIGHT_STOPS, START, STEPS, clock, momentAt, stepsTo, taskAt } from '../hero-day-events'
import STILL from '../hero-day-still.json'

/** The whole scroll, first sunrise to logo, in steps. */
const TOTAL = LEAD + STEPS
const scroll = Array.from({ length: 4001 }, (_, i) => (i / 4000) * TOTAL)
const markup = () => renderToStaticMarkup(createElement(HeroDay))

describe('the day', () => {
  it('runs from one sunrise to the next, only ever forwards as the scroll goes down', () => {
    expect(momentAt(0).hour).toBe(START)
    expect(momentAt(TOTAL).hour).toBe(END)
    const hours = scroll.map((steps) => momentAt(steps).hour)
    hours.forEach((hour, i) => expect(hour).toBeGreaterThanOrEqual(hours[Math.max(0, i - 1)]))
  })

  it('slides, and never stops or jumps: every bit of scroll between the sunrises moves it a little', () => {
    const last = scroll.filter((steps) => momentAt(steps).hour < END).length
    for (let i = 1; i < last - 40; i++) {
      const moved = momentAt(scroll[i]).hour - momentAt(scroll[i - 1]).hour
      expect(moved, String(scroll[i])).toBeGreaterThan(0)
      expect(moved, String(scroll[i])).toBeLessThan(0.02)
    }
  })

  it('is at each task’s hour when the scroll gets to that task', () => {
    EVENTS.forEach((event, i) => {
      const moment = momentAt(LEAD + stepsTo(i + 1))
      expect(moment.hour).toBeCloseTo(event.hour, 9)
      expect(moment.place).toBeCloseTo(i + 1, 9)
      expect(taskAt(moment)).toBe(i)
    })
  })

  it('goes through every task in turn going down, and the same ones in reverse going up', () => {
    const tasks = (order: number[]) => order.map((steps) => taskAt(momentAt(steps))).filter((task, i, all) => task >= 0 && task !== all[i - 1])
    const all = EVENTS.map((_, i) => i)
    expect(tasks(scroll)).toEqual(all)
    expect(tasks([...scroll].reverse())).toEqual([...all].reverse())
  })

  it('ends as the logo, which it only turns into once the line is nearly finished', () => {
    expect(momentAt(TOTAL)).toEqual({ hour: END, place: LOGO, home: 1 })
    expect(taskAt(momentAt(TOTAL))).toBe(-1)
    for (const steps of scroll) if (momentAt(steps).home > 0.12) expect(momentAt(steps).hour).toBe(END)
  })

  it('shows the time each event names', () => {
    for (const event of EVENTS) expect(clock(event.hour)).toBe(event.time)
    expect(clock(END)).toBe('6:00 AM')
    expect(clock(12)).toBe('12:00 PM')
    expect(clock(24)).toBe('12:00 AM')
  })

  it('keeps working after sunset: several of the stops are at night', () => {
    expect(NIGHT_STOPS).toBe(4)
    expect(EVENTS).toHaveLength(11)
  })

  it('is as long as the design makes it', () => {
    expect(STEPS).toBeCloseTo(13.32, 9)
    expect(markup()).toContain(`var(--step) * ${STEPS}`)
  })
})

describe('the dot', () => {
  it('always covers the end of the line, also at its smallest, in the middle of a hop', () => {
    for (let hour = START; hour <= END; hour += 0.1) expect(dotRadius(hour, 0) * 0.84, String(hour)).toBeGreaterThan(lineRadius(hour))
  })

  it('never shrinks on its way, and ends as the logo’s own dot', () => {
    for (let hour = START; hour < END; hour += 0.1) expect(dotRadius(hour + 0.1, 0)).toBeGreaterThanOrEqual(dotRadius(hour, 0))
    expect(dotRadius(END, 1)).toBeCloseTo(122, 9)
  })

  it('turns into the logo’s own colors, on light and on dark', () => {
    for (const [shade, file] of [['light', 'ni-mark.svg'], ['dark', 'ni-mark-on-dark.svg']] as const) {
      const line = readFileSync(join(process.cwd(), 'public/brand', file), 'utf8').match(/<linearGradient[\s\S]*?<\/linearGradient>/)![0]
      expect([...line.matchAll(/offset="([\d.]+)" stop-color="(#\w+)"/g)].map(([, stop, color]) => [Number(stop), color])).toEqual(INK[shade])
    }
  })

  it('stays one whole ball: never the orb’s working state, which comes apart', () => {
    expect(readFileSync(join(process.cwd(), 'src/components/landing/agent-dot.tsx'), 'utf8')).not.toMatch(/state(:| =) 'working'/)
  })
})

describe('the markup', () => {
  it('holds the heading it is given together with the day', () => {
    const held = renderToStaticMarkup(createElement(HeroDay, { intro: createElement('h2', null, 'One day') })).split('class="ni-day-pin"')[1]
    expect(held.indexOf('<h2>One day</h2>')).toBeGreaterThan(-1)
    expect(held.indexOf('<h2>One day</h2>')).toBeLessThan(held.indexOf('class="ni-day-stage"'))
  })

  const words = (event: (typeof EVENTS)[number]) => [event.time, event.label, event.did, ...event.result]

  it('has every task in full for a screen reader, and one tab stop for the keyboard', () => {
    const buttons = (markup().split('<ol class="ni-day-stops">')[1]?.split('</ol>')[0] ?? '').match(/<button[^>]*>/g) ?? []
    expect(buttons).toHaveLength(EVENTS.length)
    EVENTS.forEach((event, i) => {
      for (const word of words(event)) expect(buttons[i]).toContain(word)
      expect(buttons[i]).toContain('tabindex="-1"')
    })
    expect(markup().match(/tabindex="0"/g)).toHaveLength(1)
    expect(markup()).toContain('arrow keys')
  })

  it('can be skipped: a link to a place right after the day', () => {
    const target = markup().match(/<a href="#([^"]+)"[^>]*aria-label="Skip past the day"/)?.[1]
    expect(target).toBeTruthy()
    expect(markup()).toContain(`<span id="${target}"`)
  })

  it('holds nothing with reduced motion or on a low screen, and gives two arrows instead', () => {
    expect(markup()).toContain('@media (prefers-reduced-motion: reduce), (max-height: 520px)')
    expect(markup()).toContain('aria-label="Previous task"')
    expect(markup()).toContain('aria-label="Next task"')
  })

  it('keeps the picture and the list of tasks without scripts', () => {
    expect(markup()).toContain('<noscript>')
    const list = markup().split('<ol class="ni-day-words sr-only">')[1]?.split('</ol>')[0] ?? ''
    for (const event of EVENTS) for (const word of words(event)) expect(list).toContain(word)
  })

  it('starts as a still picture of the finished day, light and dark, wide and for a phone', () => {
    const pictures = [...markup().matchAll(/\/screens\/hero-day-[a-z-]+\.webp/g)].map((match) => match[0])
    expect(new Set(pictures).size).toBe(4)
    for (const picture of pictures) expect(existsSync(join(process.cwd(), 'public', picture)), picture).toBe(true)
    expect(markup()).not.toContain('<canvas')
    expect(markup()).toContain('loading="lazy"')
    expect(STILL.wide.stops).toHaveLength(EVENTS.length)
    expect(STILL.wide.hours).toHaveLength(5)
  })
})

describe('the code', () => {
  it('fetches the 3D library on demand: only the drawing imports it, and the section only its type', () => {
    const read = (name: string) => readFileSync(join(process.cwd(), 'src/components/landing', name), 'utf8')
    expect(read('hero-day-scene.ts')).toMatch(/from 'three'/)
    for (const name of ['hero-day.tsx', 'hero-day-events.ts', 'agent-dot.tsx']) {
      expect(read(name), name).not.toMatch(/from 'three/)
      expect(read(name), name).not.toMatch(/^import (?!type ).*hero-day-scene/m)
    }
    expect(read('hero-day.tsx')).toContain("await import('./hero-day-scene')")
  })

  it('keeps the dot a component of its own, told only its state', () => {
    for (const state of ['working', 'done', 'home'] as const) {
      expect(renderToStaticMarkup(createElement(AgentDot, { state }))).toContain(`data-agent-dot="${state}"`)
    }
  })

  it('fetches the orb on demand, and draws the plain dot until then', () => {
    const source = readFileSync(join(process.cwd(), 'src/components/landing/agent-dot.tsx'), 'utf8')
    expect(source).not.toMatch(/^import (?!type ).*ni-orb/m)
    expect(source).toContain("import('@/components/agent-orb/ni-orb')")
    expect(renderToStaticMarkup(createElement(AgentDot, { state: 'home' }))).toContain('ni-dot-flat')
    expect(renderToStaticMarkup(createElement(AgentDot, { state: 'working' }))).not.toContain('<canvas')
  })
})
