/**
 * The company brain page's two pictures: the way work moves (real text, in
 * order) and the live call, in the full-width window without its Tools tab
 * open before the calls are made.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LiveAgentDemo } from '../live-agent-demo'
import { WorkSyncMap } from '../work-sync-map'

describe('the way work moves', () => {
  it('names each step in order and says that changes come back', () => {
    const markup = renderToStaticMarkup(createElement(WorkSyncMap))
    const places = ['>Meetings<', 'Context<', 'Live agents<', '>Execution<', '>Shipped work<', 'Two-way sync brings every change back.'].map((words) => markup.indexOf(words))
    expect(places.every((at) => at > 0)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    expect(markup).not.toMatch(/dial8|<img/i)
  })
})

describe('the live call', () => {
  it('starts on the notes, with the timer and the chat beside them', () => {
    const markup = renderToStaticMarkup(createElement(LiveAgentDemo))
    expect(markup).toContain('12:04')
    expect(markup).toContain('What did we scope for the API redesign?')
    expect(markup).toContain('Tools<span')
    expect(markup).not.toContain('Search projects')
  })

  it('never holds the tools page when a page asks for the notes only', () => {
    const markup = renderToStaticMarkup(createElement(LiveAgentDemo, { tools: false }))
    expect(markup).not.toContain('No tool calls yet')
  })
})
