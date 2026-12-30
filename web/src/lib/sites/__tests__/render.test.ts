import { describe, expect, it } from 'vitest'
import { accentFrom, contrast, lookOf, nextLook } from '../looks'
import { renderFiles, renderPage, renderThanks, SITE_CSP, TRAP_FIELD } from '../render'
import { LOOKS } from '../types'
import { content, PHOTO } from './fixtures'

const place = { page: (s: string) => `/${s}`, photo: (id: string) => `/p/${id}.webp`, font: (n: string) => `/f/${n}.woff2`, form: '/send', report: 'https://app.test/report-a-website?site=1' }
const evil = '<script>alert(1)</script>"\'><img src=x onerror=alert(1)>'

describe('a page', () => {
  it('escapes every word, whoever wrote it', () => {
    const html = renderPage(content({ name: evil, notice: { text: evil, until: null }, pages: [{ slug: '', title: evil, description: evil, blocks: [
      { type: 'top', headline: evil, sub: evil, button: { label: evil, to: 'form' }, photo: PHOTO },
      { type: 'products', title: evil, items: [{ name: evil, line: evil, price: { text: evil, source: { from: 'owner', quote: 'x' } }, photo: null }] },
      { type: 'about', title: evil, text: evil, photo: null },
      { type: 'places', title: evil, items: [{ name: evil, address: { text: evil, source: { from: 'owner', quote: 'x' } }, hours: null, phone: null }] },
      { type: 'questions', title: evil, items: [{ question: evil, answer: evil }] },
      { type: 'form', title: evil, intro: evil, button: evil, messageLabel: evil, askDate: true, dateLabel: evil },
    ] }] }), '', place)!
    expect(html).not.toMatch(/<script|onerror=alert\(1\)>|<img src=x/i)
  })
  it('has no script, asks only for a name, a way to answer, a message and a day, and posts to its own address', () => {
    const html = renderPage(content(), '', place)!
    expect(html).not.toMatch(/<script|javascript:| on[a-z]+=/i)
    expect([...html.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]).filter((n) => !['viewport', 'description', 'robots', 'color-scheme', 'theme-color', 'referrer', 'format-detection'].includes(n)).sort()).toEqual([TRAP_FIELD, 'contact', 'date', 'message', 'name'].sort())
    expect(html).not.toMatch(/type="(?:password|file)"/)
    expect([...html.matchAll(/<form[^>]*action="([^"]+)"/g)].map((m) => m[1])).toEqual(['/send'])
    expect([...html.matchAll(/https?:\/\/[^"') ]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('https://app.test/'))).toEqual([])
    expect(SITE_CSP).toContain("default-src 'none'")
    expect(SITE_CSP).not.toContain('script-src')
  })
  it('says who made it and where to report it, on every page', () => {
    for (const f of renderFiles(content(), place.report)) {
      expect(String(f.body)).toContain('Made with Native Intelligence')
      expect(String(f.body)).toContain('Report this page')
    }
  })
  it('thanks without a promise of when', () => {
    const html = renderThanks(content(), place)
    expect(html).toContain('Thanks, we have it.')
    expect(html).not.toMatch(/within|hour|today|soon/i)
  })
})

describe('the looks', () => {
  it('go round, and keep the words', () => {
    expect(LOOKS.map(nextLook)).toEqual([...LOOKS.slice(1), LOOKS[0]])
    const words = (look: (typeof LOOKS)[number]) => renderPage(content({ look }), '', place)!.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(new Set(LOOKS.map(words)).size).toBe(1)
  })
  it('stay readable, whatever color the photos have', () => {
    for (const id of LOOKS)
      for (const accent of [null, ...['#fff36b', '#0a0a0a', '#ff66aa', '#7fd0ff', '#22452f'].map((c) => accentFrom([c]))]) {
        const l = lookOf(id, accent)
        for (const [a, b] of [[l.ink, l.bg], [l.soft, l.bg], [l.onMain, l.main], [l.heading, l.bg]]) expect(contrast(a, b), `${id} ${accent} ${a} on ${b}`).toBeGreaterThanOrEqual(4.5)
      }
  })
})
