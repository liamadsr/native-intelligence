/** Done when (5): ten made-up shops, some without photos. Every price, time and claim on the page has a source. */
import { describe, expect, it } from 'vitest'
import { plainWords } from '../check-facts'
import { safetyStop, wordsOf } from '../check-safety'
import { siteFrom } from '../write'
import { renderPage } from '../render'
import type { Fact } from '../types'
import { draftFor, photo, SHOPS } from './fixtures'

const written = (shop: (typeof SHOPS)[number]) => {
  const known = { profile: `${shop.name}\n${shop.profile}`, owner: shop.owner }
  const photos = (shop.photos ?? []).map((p, i) => photo(p, i))
  return { known, photos, ...siteFrom(draftFor(shop), { name: shop.name, known, photos }) }
}

describe.each(SHOPS.map((s) => [s.name, s] as const))('%s', (_, shop) => {
  const { content, known, photos, removed } = written(shop)
  const words = wordsOf(content).join('\n')

  it('keeps nothing the model made up, and says what it took off', () => {
    for (const line of shop.invented) {
      expect(words).not.toContain(line.replace(/[.]$/, ''))
      expect(removed.some((r) => r.includes(line.replace(/[.]$/, '')))).toBe(true)
    }
    expect(words).not.toMatch(/within an hour/)
  })
  it('keeps what is true', () => expect(words).toContain(shop.kept))
  it('gives every price, address, time and number a source that says it', () => {
    const facts: Fact[] = [content.phone, ...content.pages.flatMap((p) => p.blocks.flatMap((b) => (b.type === 'products' ? b.items.map((i) => i.price) : b.type === 'places' ? b.items.flatMap((i) => [i.address, i.hours, i.phone]) : [])))].filter((f): f is Fact => !!f)
    for (const f of facts) {
      expect(plainWords(f.source.from === 'owner' ? known.owner : known.profile)).toContain(plainWords(f.source.quote).replace(/[.]$/, ''))
      for (const n of plainWords(f.text).match(/\d+(?:\.\d+)?/g) ?? []) expect(plainWords(f.source.quote)).toContain(n)
    }
    // Every number a visitor reads was told to us.
    for (const n of plainWords(words).match(/\d+(?:\.\d+)?/g) ?? []) expect(plainWords(`${known.owner} ${known.profile}`)).toContain(n)
  })
  it('stands without photos, and is fine to go online', () => {
    const html = renderPage(content, '', { page: (s) => `/${s}`, photo: (id) => `/p/${id}`, font: (n) => `/f/${n}`, form: '/send', report: 'https://app.test/r' })!
    expect(html.includes('<img')).toBe(photos.length > 0)
    expect(html.match(/<form/g)).toHaveLength(1)
    expect(safetyStop(content, 'fernhill')).toBeNull()
  })
})

describe('prices', () => {
  const prices = (name: string) => {
    const shop = SHOPS.find((s) => s.name === name)!
    return Object.fromEntries(written(shop).content.pages[0].blocks.flatMap((b) => (b.type === 'products' ? b.items.map((i) => [i.name, i.price?.text ?? null]) : [])))
  }
  it('drops one that belongs to another thing, and keeps "from" and "about"', () => {
    expect(prices('Fernhill Flowers')).toEqual({ 'The market bunch': '$38', 'Peonies in season': null, 'Weekly office flowers': 'from $45' })
    expect(prices('Studio Oleander')).toEqual({ Cuts: 'about $60', Color: null })
    // Nobody said silk.
    expect(prices('Tidewater Rugs')).toEqual({ 'Wool rugs': '$4.50 a square foot', Rugs: null })
  })
  it('reads "start at" as from', () => {
    const d = draftFor(SHOPS[9])
    const p = d.pages[0].blocks.find((b) => b.type === 'products')
    if (p?.type === 'products') p.items = [{ name: 'Office flowers', line: '', price: { text: '$45', quote: 'office flowers start at $45' }, photo: null }]
    const out = siteFrom(d, { name: 'x', known: { profile: '', owner: 'office flowers start at $45' }, photos: [] })
    expect(JSON.stringify(out.content)).toContain('from $45')
  })
  it('leaves off a thing they never said they sell', () => expect(Object.keys(prices('Bramble Bakery'))).toEqual(['Sourdough', 'Rye']))
  it('puts a photo beside a thing only when its note names it', () => {
    const items = written(SHOPS[0]).content.pages[0].blocks.flatMap((b) => (b.type === 'products' ? b.items : []))
    expect(items.map((i) => !!i.photo)).toEqual([true, false, false])
  })
})
