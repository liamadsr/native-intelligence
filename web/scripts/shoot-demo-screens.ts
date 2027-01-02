/**
 * Takes the pictures of each demo screen, dark (public/screens/demo/<screen>.webp)
 * and light (<screen>-light.webp), and of the live agent's window on a call:
 * what a public page shows until the app in its frame is up, and on a phone,
 * where the app is not loaded (src/components/demo/demo-frame.tsx).
 *
 * The pictures are taken of the demo itself (/demo/app, drawn from the saved
 * recordings), so they match what the frame draws over them. That needs no
 * database and nobody signed in: run it again whenever the app's look changes.
 * When the demo's ANSWERS have to change, run scripts/record-demo-screens.ts,
 * which records them and then takes these, or change scripts/build-demo-screens.ts
 * or scripts/build-shop-screens.ts, which write the rest.
 *
 *   next dev on :3002, then from web/:
 *   node node_modules/.bin/tsx scripts/shoot-demo-screens.ts [--port=3002] [--shots=<dir>] [<screen> ...]
 * CHROMIUM_PATH names a browser to use where Playwright's own is not installed.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { chromium, type Browser } from 'playwright'
import { DEMO_SCREEN_MESSAGE, DEMO_SCREENS, DEMO_WINDOWS, SHOPS_DAY, demoColumnOpen, isShopScreen, type DemoScreen } from '../src/components/demo/demo-screens'

const POSTERS = 'public/screens/demo'
/** The hero's frame starts here and moves on to its other screens (components/landing/product-showcase.tsx), so this chat stays beside them. */
const HERO_START: DemoScreen = 'ask'
/** What to name to take only the live agent's window. */
const LIVE_AGENT = 'live-call'
/** How long the app gets to start, and a screen to draw its rows. */
const START_MS = 20_000
const SCREEN_MS = 8_000

/** The theme a picture is taken in, and what its file's name ends with: a public page shows the one of its own theme. */
const THEMES = [
  { colorScheme: 'dark', suffix: '' },
  { colorScheme: 'light', suffix: '-light' },
] as const
/** Pages open at once: each is the whole app. */
const AT_ONCE = 3

export async function shootDemoScreens(browser: Browser, origin: string, screens: readonly DemoScreen[], shots?: string) {
  mkdirSync(POSTERS, { recursive: true })
  const queue = screens.flatMap((screen) => THEMES.map((theme) => ({ screen, ...theme })))
  const next = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await shoot(job)
  }
  const shoot = async ({ screen, colorScheme, suffix }: (typeof queue)[number]) => {
    const context = await browser.newContext({ viewport: DEMO_WINDOWS[screen], deviceScaleFactor: 2, colorScheme, timezoneId: 'America/Los_Angeles' })
    const page = await context.newPage()
    // The eight businesses are seen on the Monday their dates are written for, so weekdays and "today" agree.
    // The salon's a little later: its week opens around now, and then shows the whole afternoon.
    if (isShopScreen(screen)) await page.clock.install({ time: new Date(`${SHOPS_DAY}T${screen === 'salonCalendar' ? '14:05' : '11:12'}:00-08:00`) })
    const first = demoColumnOpen(screen) ? HERO_START : screen
    await page.goto(`${origin}/demo/app?screen=${first}`, { waitUntil: 'load', timeout: 180_000 })
    await page.waitForTimeout(START_MS)
    if (screen !== first) {
      await page.evaluate(([type, to]) => window.postMessage({ type, screen: to }, window.location.origin), [DEMO_SCREEN_MESSAGE, screen])
      await page.waitForFunction((to) => document.documentElement.dataset.demoOpened === to, screen, { timeout: 30_000 })
      await page.waitForTimeout(SCREEN_MS)
    }
    const drawn = await page.screenshot({ type: 'png' })
    await sharp(drawn).webp({ quality: 82 }).toFile(`${POSTERS}/${screen}${suffix}.webp`)
    if (shots) writeFileSync(`${shots}/demo-${screen}${suffix}.png`, new Uint8Array(drawn))
    await context.close()
    console.log(`${screen}, ${colorScheme}: picture taken`)
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
}

/** The live agent's window on a call (/demo/live-agent), see-through around it: public/screens/live-call.webp. */
async function shootLiveAgent(browser: Browser, origin: string) {
  for (const { colorScheme, suffix } of THEMES) {
    const context = await browser.newContext({ viewport: { width: 477, height: 566 }, deviceScaleFactor: 2, colorScheme })
    const page = await context.newPage()
    await page.goto(`${origin}/demo/live-agent`, { waitUntil: 'load', timeout: 180_000 })
    const captured = page.getByRole('button', { name: /items captured/, includeHidden: true })
    await captured.waitFor({ state: 'attached', timeout: 60_000 })
    // The page is inert, so the list is opened by hand rather than by a pointer.
    await captured.evaluate((button) => (button as HTMLElement).click())
    await page.waitForTimeout(2_000)
    await sharp(await page.screenshot({ type: 'png', omitBackground: true })).webp({ quality: 88 }).toFile(`public/screens/${LIVE_AGENT}${suffix}.webp`)
    await context.close()
    console.log(`${LIVE_AGENT}, ${colorScheme}: picture taken`)
  }
}

async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const unknown = only.filter((name) => name !== LIVE_AGENT && !(DEMO_SCREENS as readonly string[]).includes(name))
  if (unknown.length) throw new Error(`no demo screen named ${unknown.join(', ')}`)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const origin = `http://localhost:${arg('port') ?? '3002'}`
    if (!only.length || only.includes(LIVE_AGENT)) await shootLiveAgent(browser, origin)
    await shootDemoScreens(browser, origin, only.length ? DEMO_SCREENS.filter((screen) => only.includes(screen)) : DEMO_SCREENS, arg('shots'))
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
