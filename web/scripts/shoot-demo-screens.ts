/**
 * Takes the picture of each demo screen (public/screens/demo/<screen>.webp):
 * what a public page shows until the app in its frame is up, and on a phone,
 * where the app is not loaded (src/components/demo/demo-frame.tsx).
 *
 * The pictures are taken of the demo itself (/demo/app, drawn from the saved
 * recordings), so they match what the frame draws over them. That needs no
 * database and nobody signed in: run it again whenever the app's look changes.
 * When the demo's ANSWERS have to change, run scripts/record-demo-screens.ts,
 * which records them and then takes these.
 *
 *   next dev on :3002, then from web/:
 *   node node_modules/.bin/tsx scripts/shoot-demo-screens.ts [--port=3002] [--shots=<dir>] [<screen> ...]
 * CHROMIUM_PATH names a browser to use where Playwright's own is not installed.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { chromium, type Browser } from 'playwright'
import { DEMO_SCREEN_MESSAGE, DEMO_SCREENS, DEMO_WINDOWS, demoColumnOpen, type DemoScreen } from '../src/components/demo/demo-screens'

const POSTERS = 'public/screens/demo'
/** The hero's frame starts here and moves on to its other screens (components/landing/product-showcase.tsx), so this chat stays beside them. */
const HERO_START: DemoScreen = 'ask'
/** How long the app gets to start, and a screen to draw its rows. */
const START_MS = 20_000
const SCREEN_MS = 8_000

export async function shootDemoScreens(browser: Browser, origin: string, screens: readonly DemoScreen[], shots?: string) {
  mkdirSync(POSTERS, { recursive: true })
  for (const screen of screens) {
    const context = await browser.newContext({ viewport: DEMO_WINDOWS[screen], deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'America/Los_Angeles' })
    const page = await context.newPage()
    const first = demoColumnOpen(screen) ? HERO_START : screen
    await page.goto(`${origin}/demo/app?screen=${first}`, { waitUntil: 'load', timeout: 180_000 })
    await page.waitForTimeout(START_MS)
    if (screen !== first) {
      await page.evaluate(([type, next]) => window.postMessage({ type, screen: next }, window.location.origin), [DEMO_SCREEN_MESSAGE, screen])
      await page.waitForFunction((next) => document.documentElement.dataset.demoOpened === next, screen, { timeout: 30_000 })
      await page.waitForTimeout(SCREEN_MS)
    }
    const drawn = await page.screenshot({ type: 'png' })
    await sharp(drawn).webp({ quality: 82 }).toFile(`${POSTERS}/${screen}.webp`)
    if (shots) writeFileSync(`${shots}/demo-${screen}.png`, new Uint8Array(drawn))
    await context.close()
    console.log(`${screen}: picture taken`)
  }
}

async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const unknown = only.filter((name) => !(DEMO_SCREENS as readonly string[]).includes(name))
  if (unknown.length) throw new Error(`no demo screen named ${unknown.join(', ')}`)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await shootDemoScreens(browser, `http://localhost:${arg('port') ?? '3002'}`, only.length ? DEMO_SCREENS.filter((screen) => only.includes(screen)) : DEMO_SCREENS, arg('shots'))
  } finally {
    await browser.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[shoot-demo-screens] ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
