/**
 * The page's client files reach only browser-safe code. The typecheck and the
 * component tests can't see this: only the app's build does (2026-12-06: the
 * Engines tab imported a rule from local-agent/local-models.ts, which pulls
 * the session store and `next/headers` into the browser, and the page did not
 * build). Every non-type import from '@/lib/...' here is on a short list.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, '..')
const SAFE = new Set(['@/lib/utils', '@/lib/account-setting', '@/lib/local-agent/local-models-view', '@/lib/environments/types', '@/lib/no-ai', '@/lib/billing/plans'])

describe('Settings › Models client files', () => {
  it('import values only from browser-safe lib modules', () => {
    const offenders: string[] = []
    for (const file of readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && f !== 'page.tsx')) {
      const src = readFileSync(join(DIR, file), 'utf8')
      for (const m of src.matchAll(/^import\s+(type\s+)?([^']*?)\s+from\s+'(@\/lib\/[^']+)'/gm)) {
        if (m[1]) continue
        if (!SAFE.has(m[3])) offenders.push(`${file}: ${m[3]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('environments/types imports nothing', () => {
    const src = readFileSync(join(DIR, '../../../../lib/environments/types.ts'), 'utf8')
    expect(src).not.toMatch(/^import\s/m)
  })

  it('billing/plans imports nothing', () => {
    const src = readFileSync(join(DIR, '../../../../lib/billing/plans.ts'), 'utf8')
    expect(src).not.toMatch(/^import\s/m)
  })

  it('local-models-view imports nothing', () => {
    const src = readFileSync(join(DIR, '../../../../lib/local-agent/local-models-view.ts'), 'utf8')
    expect(src).not.toMatch(/^import\s/m)
  })
})
