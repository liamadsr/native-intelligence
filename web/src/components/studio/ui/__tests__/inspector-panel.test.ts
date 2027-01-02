/**
 * What the Studio puts in the app's one right column (../inspector-panel.ts): its settings' tabs, in the design's order
 * and words. That one thing stands there at a time, and that closing it gives the chat back, is checked on the rendered
 * Studio (./studio-shell.test.tsx).
 */
import { describe, expect, it } from 'vitest'
import { panelTabs, panelWords } from '../inspector-panel'

describe('the settings in the right column', () => {
  it('are seven tabs in plain words, each with a name', () => {
    expect(panelTabs.map(tab => panelWords[tab])).toEqual(['Look', 'Clip', 'Motion', 'Camera', 'Sound', 'Cursor', 'Words'])
  })
  it('have a zoom’s settings behind the zoom itself, not a tab', () => {
    expect(panelTabs).not.toContain('zoom')
    expect(panelWords.zoom).toBe('Zoom')
  })
})
