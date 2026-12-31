/**
 * Nobody types a price. What a plan costs, its AI limit and its trial are rows an
 * admin sets on "Plans and prices"; code reads them with getPlans() or usePlans()
 * (lib/billing/plans.ts). This reads the app, its agents, its docs, the Mac app
 * and the iPhone app, and fails on an amount beside a month, a year, a seat or a
 * person, on a price given a number in code, on a trial's length in words and on
 * a Stripe price id, naming the file and the line.
 *
 * A price that isn't ours (what another app costs, an example in made-up data)
 * goes on ALLOWED with why.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const WEB = process.cwd()
const REPO = join(WEB, '..')
// The image build has only web/: the other apps are read where they are there.
const ROOTS = ['web/src', 'web/content', 'web/agents', 'web/scripts', 'web/public', 'web/packages', 'web/supabase/functions', 'desktop', 'ios']
const FILES = /\.(tsx?|jsx?|mjs|mdx?|txt|json|html|rs|swift|strings|xcstrings|sql)$/
const SKIP_DIRS = new Set(['node_modules', '__tests__', 'target', 'Tests', '.next', '.source', '.eve', '.output', 'dist', 'build', 'vendor', '.git', 'evals'])
const SKIP_FILES = /\.(test|spec)\.|\.min\.|package-lock/

const AMOUNT = String.raw`\$\s?\d[\d,]*(?:\.\d+)?`
const RULES: { what: string; is: RegExp }[] = [
  { what: 'an amount for a month, a year, a seat or a person', is: new RegExp(String.raw`${AMOUNT}(?:\s*(?:USD|dollars))?\s*(?:\/|\ba\b|\ban\b|\bper\b|\beach\b|\bevery\b)\s*(?:active\s+)?(?:mo|month|yr|year|seat|user|person|member)\b`, 'i') },
  { what: 'a price given a number in code', is: /\b(?:const|let|var|static|public)\b[^=\n]*(?:seat_?price|price_?per|plan_?price|monthly_?price|yearly_?price|price_?usd|trial_?days)\w*[^=\n]*=\s*['"$]*(?=[\d.]*[1-9])[\d.]/i },
  { what: 'the length of a trial', is: /\b(?:\d+|seven|fourteen|thirty)[- ]days?[- ](?:free[- ])?trial\b|\b(?:\d+|seven|fourteen|thirty) days free\b|\bfree for (?:\d+|seven|fourteen|thirty) days\b/i },
  { what: 'a Stripe price id', is: /\bprice_1[A-Za-z0-9]{13,}\b/ },
]

/** Files with prices that aren't ours, and why. */
const ALLOWED: Record<string, string> = {
  'web/src/data/vs-competitors.ts': 'what the other apps cost, each with its source',
  'web/src/app/account/(dashboard)/seo/ai-visibility/ai-helpers.ts': 'comments: what a tracker’s checks cost, worked out from the data provider’s prices',
  'web/src/app/account/(dashboard)/seo/rankings/rank-helpers.ts': 'comments: the same, for rank checks',
  'web/src/lib/local-agent/web-tools.ts': 'what the search provider charges us for a call',
  'web/scripts/verify-allowance-reset-alignment.sql': 'checks an old migration, whose trial it names',
  'desktop/docs/WINDOWS_SIGNING.md': 'what signing the Windows app costs us',
  'desktop/src-tauri/src/modules/tts.rs': 'how a price is read out loud',
  'desktop/src-tauri/src/modules/tts/tests.rs': 'how a price is read out loud',
}

export function typedPrices(text: string): { line: number; what: string; text: string }[] {
  return text.split('\n').flatMap((line, i) => {
    // "<strong>$38</strong> a month" is one too.
    const words = line.replace(/<\/?[a-z][^>]*>/gi, '')
    const rule = RULES.find((r) => r.is.test(words) || r.is.test(line))
    return rule ? [{ line: i + 1, what: rule.what, text: line.trim().slice(0, 140) }] : []
  })
}

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* files(path)
    } else if (FILES.test(entry.name) && !SKIP_FILES.test(entry.name)) yield path
  }
}

describe('no price is typed in code', () => {
  it('in the web app, its agents and docs, the Mac app or the iPhone app', () => {
    const found: string[] = []
    const used = new Set<string>()
    for (const root of ROOTS) {
      const dir = root.startsWith('web/') ? join(WEB, root.slice(4)) : join(REPO, root)
      if (!existsSync(dir)) continue
      for (const path of files(dir)) {
        const name = root.startsWith('web/') ? `web/${relative(WEB, path)}` : relative(REPO, path)
        const hits = typedPrices(readFileSync(path, 'utf8'))
        if (!hits.length) continue
        if (ALLOWED[name]) used.add(name)
        else for (const h of hits) found.push(`${name}:${h.line} has ${h.what}: ${h.text}`)
      }
    }
    expect(found, 'Read it with getPlans() or usePlans() (src/lib/billing/plans.ts) instead.').toEqual([])
    // An entry nothing needs any more hides the next typed price.
    expect(Object.keys(ALLOWED).filter((f) => !used.has(f) && existsSync(join(REPO, f)))).toEqual([])
  }, 60_000)

  it('reads the whole web app', () => {
    // web/ is always read: a moved folder must not turn the check off.
    expect([...files(join(WEB, 'src'))].length).toBeGreaterThan(1000)
  })

  it.each(['$38 a month', '<b>$38</b> a month', 'For $99 a seat', '$1,056/year', '$38/user/mo', '$38 per person a month', 'const SEAT_PRICE_USD = 99', 'export const TRIAL_DAYS = 7', '7 days free, then more', 'a 7-day free trial', "id: 'price_1QabcDEFghiJKLmno'"])(
    'finds a typed price (%#)',
    (typed) => expect(typedPrices(`first\n${typed}`)).toMatchObject([{ line: 2 }]),
  )
  it.each(['{money(plan.month)} a month', 'a $20 lunch', '$1 and $2', 'every 7 days', 'trialDays: plan.trial_days'])('leaves what isn’t one alone (%#)', (fine) => expect(typedPrices(fine)).toEqual([]))
})
