/** The public price list of addresses: every fee a buyer can meet, and nothing made up when one didn't load. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'

const seller = vi.hoisted(() => vi.fn())
vi.mock('@/lib/sites/buy/seller', () => ({ seller }))
vi.mock('@/components/page-layout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/footer', () => ({ Footer: () => null }))

import { inMemory, madeUpSeller } from '@/lib/sites/buy/made-up'

const page = async () => {
  vi.resetModules() // The prices are kept for an hour.
  const { default: Page } = await import('../page')
  return renderToStaticMarkup(await Page())
}
const row = (html: string, ending: string) => [...(html.split(`>${ending}</th>`)[1] ?? '').split('</tr>')[0].matchAll(/<td[^>]*>([^<]*)</g)].map((m) => m[1])

beforeEach(() => void seller.mockReset().mockReturnValue(madeUpSeller(inMemory())))

describe('the address prices page', () => {
  it('lists the first year, later years, a late renewal and the restore fee for each ending', async () => {
    const html = await page()
    expect(row(html, '.com')).toEqual(['$13.99', '$21.99', '$21.99', '$120.00'])
    expect(row(html, '.shop')).toEqual(['$2.99', '$59.99', '$59.99', '$250.00'])
  })
  it('keeps the other prices when the restore fees don’t load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    seller.mockReturnValue({ ...madeUpSeller(inMemory()), restorePrices: async () => { throw new Error('down') } })
    expect(row(await page(), '.com')).toEqual(['$13.99', '$21.99', '$21.99', 'Ask us'])
  })
  it('links what a buyer agrees to and ICANN’s page, and says who writes when', async () => {
    const html = await page()
    for (const words of ['https://www.name.com/policies/registration-agreement', 'https://www.name.com/policies/idp', 'https://www.icann.org/resources/pages/benefits-2013-09-16-en', 'about 30 days and about 5 days before', 'within 5 days after', 'except where the law requires a refund']) expect(html).toContain(words)
    expect(html).not.toContain('by the registrar')
  })
})
