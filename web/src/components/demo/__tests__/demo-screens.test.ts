import { existsSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { DEMO_CUTS, DEMO_SCREENS, DEMO_WINDOWS } from '../demo-screens'

// Every screen a page can frame has what the recorder writes for it
// (scripts/record-demo-screens.ts, or scripts/build-demo-screens.ts, which
// writes the ones the demo workspace has no account for): the answers the app is drawn from, and the
// picture that stands in for it. A screen added to the list without a
// recording would leave a frame with nothing under it.
describe('the demo screens', () => {
  it.each(DEMO_SCREENS)('%s has a recording, loaded by the demo, and a picture in the shape of its window', async (screen) => {
    expect(existsSync(`src/lib/demo/snapshots/app/${screen}.json`)).toBe(true)
    expect(readFileSync('src/components/demo/demo-shell.tsx', 'utf8')).toContain(`snapshots/app/${screen}.json`)
    const recorded = new RegExp(`^  ${screen}: \\{`, 'm').test(readFileSync('scripts/record-demo-screens.ts', 'utf8'))
    expect(recorded || readFileSync('scripts/build-demo-screens.ts', 'utf8').includes(`\nscreens.${screen} = {`)).toBe(true)
    const window = DEMO_WINDOWS[screen]
    for (const theme of ['', '-light']) {
      const picture = await sharp(`public/screens/demo/${screen}${theme}.webp`).metadata()
      expect((picture.width ?? 0) / (picture.height ?? 1)).toBeCloseTo(window.width / window.height, 2)
    }
  })

  it('a recording that presses a control after opening names it, and holds no address outside the made-up ones', () => {
    const transcript = JSON.parse(readFileSync('src/lib/demo/snapshots/app/transcript.json', 'utf8')) as { then?: string[] }
    expect(transcript.then).toEqual(['Transcripts'])
    // The recorder has to press what the recording says was pressed, or the next run loses it.
    const recorder = readFileSync('scripts/record-demo-screens.ts', 'utf8')
    for (const screen of DEMO_SCREENS) {
      const { then } = JSON.parse(readFileSync(`src/lib/demo/snapshots/app/${screen}.json`, 'utf8')) as { then?: string[] }
      const line = recorder.match(new RegExp(`^  ${screen}: \\{.*$`, 'm'))?.[0] ?? ''
      expect(line.match(/then: \[(.*?)\]/)?.[1]).toBe(then?.map((control) => `'${control}'`).join(', '))
    }
    for (const screen of DEMO_SCREENS) {
      const text = readFileSync(`src/lib/demo/snapshots/app/${screen}.json`, 'utf8')
      const real = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).filter((address) => !/\.(test|example)$/i.test(address))
      expect(real).toEqual([])
    }
  })

  it('every recording but the map says which day its dates are for, so they can be kept current', () => {
    for (const screen of DEMO_SCREENS) {
      const { asOf } = JSON.parse(readFileSync(`src/lib/demo/snapshots/app/${screen}.json`, 'utf8')) as { asOf?: string }
      if (screen === 'knowledge') expect(asOf).toBeUndefined()
      else expect(asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  // Without this answer the knowledge screen, which opens on its map, waits on it forever (scripts/build-demo-knowledge-map.ts).
  it('the knowledge screen has a map of every claim in its list', () => {
    const { answers } = JSON.parse(readFileSync('src/lib/demo/snapshots/app/knowledge.json', 'utf8')) as {
      answers: Record<string, { data: unknown[]; counts: { claims: number; edges: number }; tiles: unknown[] }>
    }
    const map = answers['/api/account/knowledge/map']
    expect(map.counts.claims).toBe(answers['POST /api/account/views/query'].data.length)
    expect(map.counts.edges).toBeGreaterThan(0)
    expect(map.tiles.length).toBeGreaterThan(0)
  })

  it('a screen\u2019s cut lies inside the window it was recorded in, so the frame never shows past the app\u2019s edge', () => {
    for (const [screen, cut] of Object.entries(DEMO_CUTS)) {
      const window = DEMO_WINDOWS[screen as keyof typeof DEMO_WINDOWS]
      expect(cut.x).toBeGreaterThanOrEqual(0)
      expect(cut.y).toBeGreaterThanOrEqual(0)
      expect(cut.x + cut.width).toBeLessThanOrEqual(window.width)
      expect(cut.y + cut.height).toBeLessThanOrEqual(window.height)
    }
  })

  it('the pages whose demos sit in half a column show the cut, not the whole app shrunk to fit', () => {
    for (const page of ['src/app/meeting-notes/meeting-notes-page.tsx', 'src/app/company-brain/company-brain-page.tsx']) {
      const source = readFileSync(page, 'utf8')
      const screens = source.match(/<AppScreen [^>]*\/>/g) ?? []
      expect(screens.length).toBeGreaterThan(0)
      for (const tag of screens) expect(tag).toMatch(/ cut /)
    }
  })
})
