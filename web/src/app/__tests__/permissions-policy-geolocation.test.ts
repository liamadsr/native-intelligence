/**
 * Location, by the Permissions-Policy header (next.config.mjs): the signed-in
 * app (/account) may ask for it, for the sky's "Use my location"
 * (src/lib/sky/device-location.ts); every other page, the public site
 * included, may not, so a visitor is never asked.
 */
import { describe, expect, it } from 'vitest'
import { headers } from '../../../next.config.mjs'

type Rule = { source: string; headers: Array<{ key: string; value: string }> }

async function policyFor(source: string): Promise<string | undefined> {
  const rules = (await headers()) as Rule[]
  return rules.find((r) => r.source === source)?.headers.find((h) => h.key === 'Permissions-Policy')?.value
}

describe('geolocation in the Permissions-Policy', () => {
  it('the signed-in app may ask (its own origin only)', async () => {
    expect(await policyFor('/account/:path*')).toContain('geolocation=(self)')
  })

  it('every other page, and a meeting link, may not', async () => {
    expect(await policyFor('/(.*)')).toContain('geolocation=()')
    expect(await policyFor('/m/:path*')).toContain('geolocation=()')
  })
})
