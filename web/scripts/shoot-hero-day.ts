/**
 * Takes the still pictures of the agent's finished day, which the homepage
 * shows until the 3D drawing is up and wherever it can't be
 * (src/components/landing/hero-day.tsx): the line in light and dark, wide and
 * for a phone (public/screens/hero-day-<size>-<theme>.webp), and where the
 * icons, the hours and the dot belong on them (hero-day-still.json).
 *
 * The pictures are of the drawing itself (hero-day-scene.ts), on nothing: no
 * dot, words or icons, which the page lays over them. Run it again after
 * changing the drawing or the hours of the day. It needs no server:
 *
 *   node node_modules/.bin/tsx scripts/shoot-hero-day.ts
 *
 * It uses the Chrome that is installed; CHROMIUM_PATH names another browser.
 */
import { writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import sharp from 'sharp'
import { chromium } from 'playwright'

const SIZES = { wide: { width: 1040, height: 680 }, phone: { width: 390, height: 330 } } as const
const PICTURES = 'public/screens'
const PLACES = 'src/components/landing/hero-day-still.json'

const PAGE = `
import { createDayScene } from './hero-day-scene'
import { DOT_BOX, END, EVENTS, FLOOR_HOURS } from './hero-day-events'
/** An icon with its time under it, as tall as the page draws it (.ni-day-stop). */
const STOP_TALL = 61
window.shoot = ({ width, height, dark }) => {
  document.body.replaceChildren()
  const make = (size = 0, tall = size) => {
    const element = document.createElement('i')
    element.style.cssText = 'position:absolute;left:0;top:0;width:' + size + 'px;height:' + tall + 'px'
    return document.body.appendChild(element)
  }
  const stage = make()
  stage.style.width = width + 'px'
  stage.style.height = height + 'px'
  document.head.insertAdjacentHTML('beforeend', '<style>canvas { display: block; width: 100%; height: 100%; }</style>')
  const [clock, card, dot] = [make(), make(), make(DOT_BOX)]
  clock.style.visibility = 'hidden'
  const stops = EVENTS.map(() => make(34, STOP_TALL))
  const hours = FLOOR_HOURS.map(() => make())
  const scene = createDayScene({ stage, clock, card, panes: [], dot, stops, hours })
  scene.resize()
  scene.draw({ hour: END, place: 0, home: 0, task: -1, pointer: { x: 0, y: 0 }, dark, finished: true })
  const share = (n, of) => Math.round((n / of) * 100000) / 1000
  const spot = (element) => {
    const box = element.getBoundingClientRect()
    return { x: share(box.left + box.width / 2, width), y: share(box.top + box.height / 2, height) }
  }
  return { width, height, stops: width < 860 ? [] : stops.map(spot), hours: width < 640 ? [] : hours.map(spot), dot: { ...spot(dot), size: share(dot.getBoundingClientRect().width, width) } }
}
`

async function main() {
  const bundle = await build({
    stdin: { contents: PAGE, resolveDir: 'src/components/landing', loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const executablePath = process.env.CHROMIUM_PATH
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), args: ['--use-angle=metal', '--enable-gpu'] })
  try {
    const places: Record<string, unknown> = {}
    for (const [name, size] of Object.entries(SIZES)) {
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 })
      await page.setContent('<!doctype html><style>body{margin:0;background:transparent}</style><body></body>')
      await page.addScriptTag({ content: bundle.outputFiles[0].text })
      for (const shade of ['light', 'dark'] as const) {
        places[name] = await page.evaluate((view) => (window as unknown as { shoot: (view: object) => unknown }).shoot(view), { ...size, dark: shade === 'dark' })
        const drawn = await page.screenshot({ type: 'png', omitBackground: true })
        await sharp(drawn).webp({ quality: 84 }).toFile(`${PICTURES}/hero-day-${name}-${shade}.webp`)
      }
      await page.close()
    }
    writeFileSync(PLACES, `${JSON.stringify(places, null, 2)}\n`)
  } finally {
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
