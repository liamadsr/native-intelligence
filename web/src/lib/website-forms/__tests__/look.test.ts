import { describe, expect, it, vi } from 'vitest'
import type { CrawlResponse } from '@/lib/seo/audit/fetch'

vi.mock('server-only', () => ({}))
import { lookAtWebsite, readPage } from '../look'

const res = (url: string, body: string, over: Partial<CrawlResponse> & { headers?: Record<string, string> } = {}): CrawlResponse => ({ url, status: 200, header: (n) => over.headers?.[n] ?? null, contentType: 'text/html', body, truncated: false, responseTimeMs: 1, ...over })
const FORM = '<form action="/send"><input name="name"><input type="email" name="email"><textarea name="m"></textarea></form>'

describe('a look at a website', () => {
  it('finds what it is made with and the pages with a form', async () => {
    const pages: Record<string, CrawlResponse> = {
      'https://fernhillflowers.com/': res('https://fernhillflowers.com/', '', { status: 301, headers: { location: 'https://www.fernhillflowers.com/' } }),
      'https://www.fernhillflowers.com/': res('https://www.fernhillflowers.com/', `<head><title>Fernhill Flowers | Home</title><meta name="generator" content="WordPress 6.5"></head><a href="/shop">Shop</a><a href="/blog">Blog</a><a href="/find-us">Find Us</a><a href="/weddings">Wedding Flowers</a><a href="/cart">Cart</a><form role="search"><input name="s"></form>`),
      'https://www.fernhillflowers.com/find-us': res('https://www.fernhillflowers.com/find-us', `<title>Find Us | Fernhill Flowers</title>${FORM}`),
      'https://www.fernhillflowers.com/weddings': res('https://www.fernhillflowers.com/weddings', '<title>Weddings</title><iframe src="https://form.typeform.com/to/abc"></iframe>'),
    }
    const asked: string[] = []
    const got = await lookAtWebsite('fernhillflowers.com', { fetch: async (url) => { asked.push(url); return pages[url] ?? res(url, '', { status: 404 }) } })
    expect(got).toEqual({
      ok: true,
      url: 'https://www.fernhillflowers.com/',
      look: {
        name: 'Fernhill Flowers', madeWith: 'WordPress', frame: true, shop: true, blog: true,
        forms: [
          { page: 'Find Us', url: 'https://www.fernhillflowers.com/find-us', tool: null },
          { page: 'Wedding Flowers', url: 'https://www.fernhillflowers.com/weddings', tool: 'typeform' },
        ],
      },
    })
    expect(asked).not.toContain('https://www.fernhillflowers.com/cart')
  })
  it('leaves out a sign-in, a card form and a newsletter box', () => {
    const page = (f: string) => readPage(f, 'https://fernhillflowers.com/').form
    expect(page(FORM)).toBe(true)
    expect(page('<form><input name="user"><input type="password"></form>')).toBe(false)
    expect(page('<form><input name="n"><input autocomplete="cc-number"></form>')).toBe(false)
    expect(page('<form><input type="email"><button>Join</button></form>')).toBe(false)
  })
  it('refuses an address of our own network and says when a site can’t be read', async () => {
    const fetch = vi.fn(async () => { throw new Error('down') })
    expect(await lookAtWebsite('http://localhost:3000', { fetch })).toEqual({ ok: false, why: 'address' })
    expect(await lookAtWebsite('192.168.1.4', { fetch })).toEqual({ ok: false, why: 'address' })
    expect(fetch).not.toHaveBeenCalled()
    expect(await lookAtWebsite('fernhillflowers.com', { fetch })).toEqual({ ok: false, why: 'unread' })
  })
})
