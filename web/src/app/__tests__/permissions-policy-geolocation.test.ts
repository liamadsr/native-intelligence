/**
 * Location, by the Permissions-Policy header (next.config.mjs): nothing in the
 * app asks for it, so no page may, the signed-in app and a meeting link included.
 */
import { describe, expect, it } from 'vitest'
import { headers } from '../../../next.config.mjs'

type Rule = { source: string; headers: Array<{ key: string; value: string }> }

async function policyFor(source: string): Promise<string | undefined> {
  const rules = (await headers()) as Rule[]
  return rules.find((r) => r.source === source)?.headers.find((h) => h.key === 'Permissions-Policy')?.value
}

describe('geolocation in the Permissions-Policy', () => {
  it('no page may ask', async () => {
    for (const source of ['/((?!site-chat/).*)', '/m/:path*', '/account/:path*']) expect(await policyFor(source), source).toContain('geolocation=()')
  })
})
