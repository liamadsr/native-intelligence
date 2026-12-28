/** The demo page runs on its recording's day, so a recorded "today" stays today. */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { DEMO_SCREENS } from '@/components/demo/demo-screens'
import { demoNow, holdDemoClock, releaseDemoClock } from '../demo-clock'

const DAY = 24 * 60 * 60 * 1000
const RealDate = Date
afterEach(releaseDemoClock)

describe('holdDemoClock', () => {
  it('moves now to the day, and leaves a date made from a value alone', () => {
    holdDemoClock('2026-11-20T03:36:24Z')
    expect(new Date().toISOString()).toMatch(/^2026-11-20T20:00:0/)
    expect(new RealDate(Date.now()).toISOString()).toMatch(/^2026-11-20T20:00:0/)
    expect(Date()).toContain('2026')
    expect(new Date('2020-01-02T03:04:05Z').toISOString()).toBe('2020-01-02T03:04:05.000Z')
    expect(new Date(2020, 0, 2).getFullYear()).toBe(2020)
    expect(Date.UTC(2020, 0, 1)).toBe(RealDate.UTC(2020, 0, 1))
  })

  it('makes real dates: instanceof holds both ways, and a subclass still works', () => {
    const before = new Date()
    holdDemoClock('2026-11-20T03:36:24Z')
    expect(before instanceof Date).toBe(true)
    expect(new Date() instanceof RealDate).toBe(true)
    class Stamp extends Date {}
    expect(new Stamp() instanceof Stamp).toBe(true)
  })

  it('keeps running, moves when asked again, and is put back', async () => {
    holdDemoClock('2026-11-20T03:36:24Z')
    const start = Date.now()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(Date.now()).toBeGreaterThan(start)
    holdDemoClock('2026-12-01T03:00:00Z')
    expect(new Date().toISOString()).toMatch(/^2026-12-01T20:00:0/)
    releaseDemoClock()
    expect(Date).toBe(RealDate)
  })

  it('is never before the workspace was seeded: nothing recorded is in the future', () => {
    expect(demoNow('2026-11-20T22:30:00Z')).toBe(RealDate.parse('2026-11-20T22:30:00Z'))
  })
})

describe('the recordings', () => {
  const read = (screen: string) => JSON.parse(readFileSync(`src/lib/demo/snapshots/app/${screen}.json`, 'utf8'))

  it.each(DEMO_SCREENS)('%s says its day', (screen) => {
    expect(read(screen).day).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('Maya’s record is filled in, and reads today, yesterday and two days ago on its day', () => {
    const { day, target, answers } = read('contact')
    const { contact } = answers[`/api/account/contacts/${target.id}`]
    const ago = (iso: string) => Math.floor((demoNow(day) - RealDate.parse(iso)) / DAY)
    expect(contact.notes).toContain('**Decided:**')
    expect(contact.interactions.map((i: { title: string; occurred_at: string }) => [i.title, ago(i.occurred_at)])).toEqual([
      ['Re: Homepage design review', 0],
      ['Kickoff: Larkspur Coffee site relaunch', 1],
      ['Kickoff agenda', 2],
    ])
    expect(ago(contact.last_interaction_at)).toBe(0)
    expect(contact.interaction_count).toBe(3)
    expect(contact.captures).toHaveLength(1)
    expect(contact.email_threads.map((t: { subject: string }) => t.subject)).toEqual(['Re: Homepage design review', 'Kickoff agenda'])
  })
})
