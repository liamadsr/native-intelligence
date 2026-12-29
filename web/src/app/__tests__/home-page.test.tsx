/**
 * The homepage at `/`: the always-on agent you call or text (../workspace-page.tsx)
 * behind the signed-in redirect (../page.tsx).
 *
 * What carries weight:
 *   1. Signed-in visitors go to /account before any landing HTML renders.
 *   2. The page renders on the server (what crawlers get) with exactly one h1,
 *      every section the rail lists, and the navbar's Features links landing
 *      on real section ids.
 *   3. Its signup CTAs carry no edition, so a homepage signup gets the
 *      default edition (the whole app).
 *   4. Title, description and structured data say what the page says, and
 *      nothing on it pitches the retired sales positioning or software teams.
 *   5. Its price is the plans' own, and with no plans it names no price.
 *
 * Rendered with renderToStaticMarkup, as the server does: the demos are
 * client-only chunks, so the server emits their placeholders.
 */
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUser = vi.hoisted(() => vi.fn())
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  })
)

vi.mock('next/navigation', () => ({
  redirect,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/',
}))
vi.mock('posthog-js/react', () => ({ usePostHog: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser } }),
}))
// The roadmap slot reads GitHub on the server; its own test covers it.
vi.mock('@/components/roadmap/home-roadmap', () => ({
  HomeRoadmapSlot: () => createElement('section', { id: 'roadmap-slot' }),
}))

const getPlans = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/plans.server', () => ({ getPlans }))

import Home, { metadata } from '../page'
import WorkspacePage, { faqItems, sections } from '../workspace-page'
import { PlansProvider } from '@/hooks/use-plans'
import type { PlansData } from '@/lib/billing/plans'
import { HOME_DESCRIPTION, HOME_TITLE } from '../home-meta'
import { AREAS } from '@/components/landing/workspace-grid'
import { FEATURES } from '@/components/navbar'
import { organizationSchema, softwareApplicationSchema, websiteSchema } from '@/components/structured-data'

const plan = { name: 'Pro', description: '', button: '', features: [], trialDays: 0, ai: { kind: 'included' as const } }
/** Plans with a price nobody would type, so a typed one can't pass for it. */
const PLANS: PlansData = {
  plans: [
    { ...plan, id: 'free', free: true, month: null, year: null },
    { ...plan, id: 'max', free: false, month: 7100, year: null },
    { ...plan, id: 'pro', free: false, month: 4350, year: null },
  ],
  creditAmounts: [],
  compare: [],
}
const html = (plans: PlansData | null = PLANS) =>
  renderToStaticMarkup(
    <PlansProvider plans={plans}>
      <WorkspacePage roadmap={<section id="roadmap-slot" />} />
    </PlansProvider>
  )
const words = (markup: string) => markup.replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

beforeEach(() => {
  getUser.mockReset()
  redirect.mockClear()
  getPlans.mockReset().mockResolvedValue(PLANS)
})

describe('/ (page.tsx)', () => {
  it('sends a signed-in visitor to /account before rendering anything', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u-1' } } })
    await expect(Home()).rejects.toThrow('NEXT_REDIRECT:/account')
    expect(redirect).toHaveBeenCalledWith('/account')
  })

  it('renders the page with its structured data and the price of the plans for a signed-out visitor', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const tree = await Home()
    expect(redirect).not.toHaveBeenCalled()
    const markup = renderToStaticMarkup(tree as ReactElement)
    expect(markup).toContain('id="roadmap-slot"')
    expect(markup).toContain('$43.50 a month with the agent')
    const scripts = [...markup.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)]
    expect(scripts).toHaveLength(3)
    const types = scripts.map((m) => JSON.parse(m[1])['@type'])
    expect(types).toEqual(['Organization', 'WebSite', 'SoftwareApplication'])
  })

  it('carries the agent’s title and description', () => {
    expect(metadata.title).toEqual({ absolute: HOME_TITLE })
    expect(metadata.description).toBe(HOME_DESCRIPTION)
    expect(HOME_TITLE).toBe('Native Intelligence: an always-on agent for your business')
    expect(HOME_DESCRIPTION).toMatch(/^Call or text it/)
    // Inside what search results show without cutting.
    expect(HOME_DESCRIPTION.length).toBeLessThanOrEqual(160)
  })
})

describe('the page', () => {
  it('has exactly one h1, the headline', () => {
    const h1s = html().match(/<h1[\s>][\s\S]*?<\/h1>/g) ?? []
    expect(h1s).toHaveLength(1)
    expect(h1s[0]).toContain('An always-on agent that runs your business. Just call or text it.')
  })

  it('renders every section the rail lists, in order', () => {
    const markup = html()
    const positions = sections.map(({ id }) => markup.indexOf(`id="${id}"`))
    for (const [i, pos] of positions.entries()) expect(pos, sections[i].id).toBeGreaterThan(-1)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('places the roadmap after the FAQ and before the closing CTA', () => {
    const markup = html()
    const faq = markup.indexOf('id="faq"')
    const roadmap = markup.indexOf('id="roadmap-slot"')
    const cta = markup.indexOf('id="cta"')
    expect(faq).toBeLessThan(roadmap)
    expect(roadmap).toBeLessThan(cta)
  })

  it('points every navbar Features link at a section on this page', () => {
    // The dropdown only renders when opened, so its list is read directly.
    const markup = html()
    expect(FEATURES.length).toBeGreaterThanOrEqual(5)
    for (const { href } of FEATURES) {
      expect(href).toMatch(/^\/#[a-z-]+$/)
      expect(markup, href).toContain(`id="${href.slice(2)}"`)
    }
  })

  it('sends signups with no edition, so they get the whole app', () => {
    const hrefs = [...html().matchAll(/href="(\/login\?mode=signup[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) expect(href).toBe('/login?mode=signup')
  })

  it('shows every area and every question', () => {
    const markup = html()
    for (const area of AREAS) expect(markup).toContain(area.body)
    for (const item of faqItems('$1')) expect(markup).toContain(item.q.replace(/'/g, '&#x27;'))
  })

  it('says the lowest paid price wherever it says one, and none when the plans can’t be read', () => {
    const ours = words(html()).match(/\$[\d.,]+ a month/g) ?? []
    expect(ours).toHaveLength(3)
    expect(new Set(ours)).toEqual(new Set(['$43.50 a month']))
    expect(faqItems('$43.50').at(-1)?.a).toContain('from $43.50 a month for each person')

    const without = words(html(null))
    expect(without).not.toMatch(/\$[\d.,]+ a month|null|undefined/)
    expect(without).toContain('The agent, by call or text, comes with the paid plans.')
    expect(faqItems(null).at(-1)?.a).toBe('It’s free to look around. The agent comes with the paid plans, by call or text. You can stop any time.')
  })

  it('opens the calculator with nothing ticked, and compares nothing until something is', () => {
    const markup = html()
    expect(markup).not.toContain('aria-pressed="true"')
    expect(markup).toContain('aria-pressed="false"')
    expect(markup).not.toMatch(/Estimated savings|Costs more than these apps/)
  })

  it('says it can be called, and not that it calls people or answers a shop’s phone', () => {
    const answers = faqItems(null).map((item) => `${item.q} ${item.a}`).join(' ')
    expect(answers).toContain('Can I call it? Yes.')
    expect(answers).toContain('It can’t pick up your shop’s phone.')
    expect(words(html())).not.toMatch(/\bit calls you\b|not yet|calling (your agent )?is (on the way|being built)/i)
  })

  it('leaves the features for software teams to their own pages', () => {
    const main = words(html().split('<main>')[1].split('</main>')[0])
    expect(main).not.toMatch(/pull request|coding agent|knowledge graph|\bevals?\b|\bMCP\b/i)
  })

  it('no longer pitches the retired sales positioning', () => {
    const text = html().replace(/<[^>]+>/g, ' ')
    expect(text).not.toMatch(/sales platform|best rep|every rep|\breps?\b|hello and closed|Gong/i)
  })
})

describe('structured data', () => {
  it('describes the agent, not a sales platform', () => {
    for (const schema of [organizationSchema, softwareApplicationSchema]) {
      expect(schema.description).toMatch(/always-on agent/i)
      expect(schema.description).not.toMatch(/sales/i)
    }
    expect(websiteSchema['@type']).toBe('WebSite')
  })

  it('offers the free account the pricing page has', () => {
    expect(softwareApplicationSchema.offers).toMatchObject({ price: '0', description: 'Free, with no card. Your agent runs in your own Claude Code.' })
  })

  it('is plain JSON-LD that survives a round trip', () => {
    for (const schema of [organizationSchema, websiteSchema, softwareApplicationSchema]) {
      const parsed = JSON.parse(JSON.stringify(schema))
      expect(parsed['@context']).toBe('https://schema.org')
      expect(parsed.name).toBe('Native Intelligence')
    }
  })
})
