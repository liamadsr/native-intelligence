import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkoutBranding } from '@/lib/billing/checkout-branding'

/** What Stripe's payment page shows at the top, in place of the shared account's own name. */
describe('checkoutBranding', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('names Native Intelligence, with its icon and colors', () => {
    expect(checkoutBranding()).toEqual({
      display_name: 'Native Intelligence',
      icon: { type: 'url', url: 'https://nativeintelligence.dev/brand/ni-app-icon.png' },
      background_color: '#ffffff',
      button_color: '#171717',
    })
  })

  it('passes no logo: Stripe shows a logo instead of the name', () => {
    expect(checkoutBranding()).not.toHaveProperty('logo')
  })

  it('keeps an icon address Stripe can load when the app runs on localhost', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000')
    expect(checkoutBranding().icon?.url).toBe('https://nativeintelligence.dev/brand/ni-app-icon.png')
  })

  it('points at a picture this app serves', () => {
    expect(existsSync(join(process.cwd(), 'public', new URL(checkoutBranding().icon!.url!).pathname))).toBe(true)
  })
})
