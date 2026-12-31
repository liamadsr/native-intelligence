import { test, expect, type Page } from '@playwright/test'

/**
 * J-BackForward: the browser's own Back, Forward and refresh walk the app
 * (src/lib/navigation/app-trail.ts): Home, pages, a place inside one, settings,
 * all at one address.
 *
 * Needs no account: it is the real shell on the made-up demo workspace
 * (/demo/app, answered from a recording), served here at an address outside
 * /demo, because the demo itself never touches the browser's history. The
 * demo keeps its storage in memory, so what a window really keeps over a
 * refresh is handed to the next load (in window.name).
 */
const KEY = 'ni:app-trail'

async function openApp(page: Page) {
  // What the recording has no answer for. A 401 from the server would send the page to sign in.
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: { error: 'Not in the recording' } }))
  await page.route('**/e2e-back-forward?screen=*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: `${url.origin}/demo/app${url.search}` }) })
  })
  await page.addInitScript((key) => {
    const define = Object.defineProperty
    Object.defineProperty = ((target: object, name: PropertyKey, about: PropertyDescriptor) => {
      const done = define(target, name, about)
      if (target === window && name === 'sessionStorage' && window.name) window.sessionStorage.setItem(key, window.name)
      return done
    }) as typeof Object.defineProperty
    window.addEventListener('pagehide', () => {
      window.name = window.sessionStorage.getItem(key) ?? ''
    })
  }, KEY)
  await page.goto('/e2e-back-forward?screen=ask')
  await ready(page)
}

/** The demo is a picture until asked: here it is used. */
async function ready(page: Page) {
  await expect(rail(page, 'Calendar')).toBeVisible({ timeout: 90_000 })
  await page.evaluate(() => {
    document.documentElement.inert = false
    for (const el of document.querySelectorAll<HTMLElement>('[inert]')) if (el.querySelector('[data-app-rail-header]')) el.inert = false
  })
}

const rail = (page: Page, name: string) => page.locator(`[data-app-rail-item][aria-label="${name}"]`).first()
/** The page that fills the main area; none on Home. */
const front = (page: Page) => page.locator('[data-chat-card-fullscreen]:visible')
/** My Actions on its All projects section. */
const projects = (page: Page) => page.locator('[data-tasks-row="place:projects"][aria-current="true"]:visible')
const settings = (page: Page) => page.locator('[data-settings-overlay]')
/** The step the browser's current entry is. */
const step = (page: Page) => page.evaluate(() => (window.history.state?.niTrail as { seq: number } | undefined)?.seq)

test.describe('J-BackForward', () => {
  test.use({ actionTimeout: 15_000 })

  test('Back, Forward and a refresh walk the whole app, at one address', { tag: '@pr' }, async ({ page }) => {
    test.setTimeout(180_000)
    await openApp(page)
    await expect(front(page)).toHaveCount(0)
    const address = page.url()
    const first = (await step(page))!

    await rail(page, 'My Actions').click()
    await expect(front(page)).toContainText('My actions')
    const list = first + 1
    await expect.poll(() => step(page)).toBe(list)
    await page.locator('[data-tasks-row="place:projects"]').click()
    await expect(projects(page)).toBeVisible()
    await rail(page, 'Calendar').click()
    await expect(front(page)).toContainText('This week')
    await expect.poll(() => step(page)).toBe(list + 2)

    // The browser's own, one after the other: the section inside the page, the page, Home, and Forward again.
    await page.goBack()
    await expect(front(page)).toContainText('My actions')
    await expect(projects(page)).toBeVisible()
    await page.goBack()
    await expect(projects(page)).toHaveCount(0)
    await expect(front(page)).toContainText('My actions')
    await page.goBack()
    await expect(front(page)).toHaveCount(0)
    await page.goForward()
    await expect(front(page)).toContainText('My actions')
    await page.goForward()
    await expect(projects(page)).toBeVisible()
    expect(await step(page)).toBe(list + 1)

    // A refresh comes back on the step, with Back working.
    await page.reload()
    await ready(page)
    await expect(projects(page)).toBeVisible({ timeout: 30_000 })
    expect(await step(page)).toBe(list + 1)
    await page.goBack()
    await expect(front(page)).toContainText('My actions')
    await expect(projects(page)).toHaveCount(0)

    // Settings are a step; the rail's arrow and ⌘[ walk the same ones.
    await page.keyboard.press('ControlOrMeta+,')
    await expect(settings(page)).toBeVisible()
    await page.goBack()
    await expect(settings(page)).toHaveCount(0)
    await expect(front(page)).toContainText('My actions')
    await page.getByTestId('rail-back').click()
    await expect(front(page)).toHaveCount(0)
    await page.waitForTimeout(500)
    // At the first step the app's own keys go nowhere.
    await page.keyboard.press('ControlOrMeta+[')
    await page.waitForTimeout(500)
    expect(await step(page)).toBe(first)
    expect(page.url()).toBe(address)
  })
})
