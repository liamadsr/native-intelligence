/**
 * The wide layout's left column (app-layout-wide.css): its line runs from
 * the window's top edge to its bottom, and closed it leaves nothing behind (no
 * band, no line), so the corner under the Mac's window buttons is one colour
 * in every state (Liam, 12-27). And the sections' colours can be told from it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = fs.readFileSync(path.resolve(__dirname, '../app-layout-wide.css'), 'utf8')
/** Every rule for this selector alone, its declarations as one text. */
function rules(selector: string): string[] {
  return css.split('}').filter((r) => r.slice(0, r.indexOf('{')).trim().endsWith(selector)).map((r) => r.slice(r.indexOf('{') + 1))
}

/** A token's value in the light or the dark rules. */
function tokens(dark: boolean): Record<string, string> {
  const start = dark ? css.indexOf("html.dark[data-app-layout='wide'] {") : css.indexOf('--section-home')
  return Object.fromEntries(Array.from(css.slice(start, css.indexOf('}', start)).matchAll(/--([a-z-]+): (#[0-9a-f]{6})/g)).map((m) => [m[1], m[2]]))
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('the wide layout’s left column', () => {
  it('leaves no band of its own when it is closed', () => {
    expect(rules('#ni-shell-root::before')).toHaveLength(0)
    expect(css).toMatch(/--app-rail-w: 0px;/)
  })

  it('has its line over the whole height, past the window’s edge when it is closed', () => {
    const lines = rules('[data-windows-row]::after')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/left \/ 1px 100% no-repeat/)
    expect(lines[0]).toMatch(/calc\(var\(--wide-l\) - 1px\)/)
  })

  it.each([
    ['light', false, '#f5f5f5'],
    ['dark', true, '#1c1c1c'],
  ])('tells every section’s icon (3:1) and the selected name (4.5:1) from what they stand on, %s', (_name, dark, column) => {
    const t = tokens(dark as boolean)
    const sections = Object.keys(t).filter((k) => k.startsWith('section-'))
    expect(sections).toHaveLength(11)
    for (const s of sections) {
      expect(contrast(t[s], column as string), s).toBeGreaterThanOrEqual(3)
      expect(contrast(t[s], t['wide-selected']), `${s}, selected`).toBeGreaterThanOrEqual(3)
    }
    expect(contrast(t['wide-selected-ink'], t['wide-selected'])).toBeGreaterThanOrEqual(4.5)
  })
})
