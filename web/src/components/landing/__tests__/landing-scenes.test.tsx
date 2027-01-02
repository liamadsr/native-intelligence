/**
 * The landing page's scenes below the hero: what the server sends for each
 * (which is also what a visitor without motion sees) is the finished
 * picture, never a blank waiting for a script.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentTextThread } from '../agent-text-thread'
import { HeroDay } from '../hero-day'
import { ProductShowcase } from '../product-showcase'
import { IN, MOVE, OUT } from '../motion'

describe('the agent’s text thread', () => {
  const markup = renderToStaticMarkup(createElement(AgentTextThread))

  it('is one plain card with the whole conversation, the yes, and no typing dots', () => {
    expect(markup).toContain('>Your agent</p>')
    expect(markup.match(/<li/g)).toHaveLength(5)
    expect(markup).toContain('Reply yes or no.')
    expect(markup).toContain('>yes<')
    expect(markup).toContain('Sent. Priya is at 4:30 on Saturday now.')
    expect(markup).toContain('who’s in tomorrow')
    expect(markup).toContain('Amira’s color at 2:30 is last.')
    for (const time of ['9:12 AM', '4:40 PM']) expect(markup).toContain(`>${time}<`)
    expect(markup).not.toContain('data-waiting="')
    expect(markup).not.toContain('ni-thread-dot block')
  })

  it('has no phone around it and nothing floating beside it', () => {
    // The phone's own words, its picture and its icons, and the cards that stood around it.
    expect(markup).not.toMatch(/Text Message|Delivered|Today|Harbor Hotel|Your calendar|Reply sent|Your to-dos/)
    expect(markup).not.toMatch(/<img|<svg/)
  })
})

describe('the real app’s screens', () => {
  it('has every screen in the markup, sized, with files that exist and words for the one showing, and the rest of the product around it', () => {
    const markup = renderToStaticMarkup(createElement(ProductShowcase))
    const sources = markup
      .split('<img')
      .slice(1)
      .map((tag) => tag.split('src="')[1]?.split('"')[0] ?? '')
    // The four screens in the window, and the call window and the phone beside it, each dark and light; the watch, always dark.
    expect(sources).toHaveLength(13)
    const light = sources.filter((src) => src.endsWith('-light.webp'))
    expect(light).toHaveLength(6)
    for (const src of light) expect(sources).toContain(src.replace('-light', ''))
    for (const src of sources) {
      expect(src.startsWith('/screens/')).toBe(true)
      expect(existsSync(join(process.cwd(), 'public', src)), src).toBe(true)
    }
    // The window's four are the recorder's pictures of the app's own screens (scripts/record-demo-screens.ts),
    // and the app itself goes over them in a frame that is not in the server's markup.
    expect(sources.filter((src) => src.startsWith('/screens/demo/'))).toHaveLength(8)
    expect(markup.split('width="2880"').length - 1).toBe(8)
    expect(markup).not.toContain('<iframe')
    expect(markup.split('role="tab"').length - 1).toBe(4)
    expect(markup).toContain('alt="Asked for the open tasks')
  })
})

describe('the page’s motion', () => {
  it('gives the agent’s day no curves but these three', () => {
    const day = renderToStaticMarkup(createElement(HeroDay))
    const own = [MOVE, IN, OUT].map((curve) => `cubic-bezier(${curve.join(', ')})`)
    const used = day.match(/cubic-bezier\([^)]*\)/g) ?? []
    expect(used.length).toBeGreaterThan(0)
    for (const curve of used) expect(own.map((one) => one.replace(/ /g, ''))).toContain(curve.replace(/ /g, ''))
  })
})
