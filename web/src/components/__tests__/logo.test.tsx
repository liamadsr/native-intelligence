/**
 * The logo is one drawing: what the pages draw inline and the files in
 * public/brand have the same line, orb and colors, and two logos on one page
 * don't share gradients.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Logo, Mark, MarkShape } from '../logo'

const file = (name: string) => readFileSync(join(process.cwd(), 'public/brand', name), 'utf8')
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1])
const drawing = (svg: string) => ({
  line: all(svg, / d="([^"]+)"/g),
  orb: all(svg, /<circle([^>]*)>/g).map((orb) => ['cx', 'cy', 'r'].map((key) => orb.match(new RegExp(` ${key}="([^"]+)"`))?.[1])),
  colors: all(svg, /stop-color="([^"]+)"/g),
  offsets: all(svg, / offset="([^"]+)"/g),
})

describe('the logo', () => {
  it.each([
    ['light', 'ni-mark.svg'],
    ['dark', 'ni-mark-on-dark.svg'],
  ] as const)('is on %s what %s draws', (ground, name) => {
    expect(drawing(renderToStaticMarkup(<MarkShape ground={ground} />))).toEqual(drawing(file(name)))
  })

  it('carries both drawings and shows the one of the theme', () => {
    const html = renderToStaticMarkup(<Mark />)
    expect(html).toContain('aria-label="Native Intelligence"')
    expect(html).toContain('<g class="dark:hidden">')
    expect(html).toContain('<g class="hidden dark:inline">')
  })

  it('names its gradients once each, with two logos on a page', () => {
    const html = renderToStaticMarkup(<><Logo /><Mark /></>)
    const ids = all(html, / id="([^"]+)"/g)
    expect(ids).toHaveLength(8)
    expect(new Set(ids).size).toBe(8)
    expect(all(html, /fill="url\(#([^)]+)\)"/g).sort()).toEqual([...ids].sort())
  })

  it('leaves the held name without a mark', () => {
    expect(renderToStaticMarkup(<Logo name="Held" />)).not.toContain('<svg')
  })
})
