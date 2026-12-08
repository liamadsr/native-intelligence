// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { luminance, skyPalette } from '../palette'
import { computeSkyScene } from '../scene'
import { gradientAt, markSkyTone, skyTone } from '../sky-tone'

const SURFACE = [0.96, 0.96, 0.96] as const
// Absolute instants (New York is UTC-4 in October), never the runner's local
// clock: the build runs in UTC, where a local "10 PM" is 6 PM in New York.
const at = (isoUtc: string) =>
  computeSkyScene({ date: new Date(isoUtc), latitude: 40.7, longitude: -74, weather: { cloudCover: 0.2, storm: false, fog: false, precip: 'none' } as never, dark: false })

describe('skyTone', () => {
  it('reads the app sky light by day and dark at night (New York, October)', () => {
    expect(skyTone(at('2026-10-18T16:00:00Z'), SURFACE)).toBe('light') // noon
    expect(skyTone(at('2026-10-18T20:00:00Z'), SURFACE)).toBe('light') // 4 PM
    expect(skyTone(at('2026-10-19T02:00:00Z'), SURFACE)).toBe('dark') // 10 PM
    expect(skyTone(at('2026-10-18T07:00:00Z'), SURFACE)).toBe('dark') // 3 AM
  })
})

describe('skyTone reads the four colours the sky is drawn with', () => {
  const clear = { cloudCover: 0, storm: false, fog: false } as never
  const photo = (elevation: number) => ({ ...skyPalette(elevation, clear, true), strength: 1 })

  it('mixes them as the shader does (sky-shader.ts skyAt)', () => {
    const shader = readFileSync(join(process.cwd(), 'src/components/sky/sky-shader.ts'), 'utf8')
    expect(shader).toContain('vec3 col = mix(uHorizon, uLower, smoothstep(0.0, 0.45, g));')
    expect(shader).toContain('col = mix(col, uUpper, smoothstep(0.32, 0.78, g));')
    expect(shader).toContain('col = mix(col, uTop, smoothstep(0.62, 1.0, g));')
    const p = photo(20)
    expect(gradientAt(p, 0)).toEqual(p.horizon)
    expect(gradientAt(p, 1)).toEqual(p.top)
    // Halfway up is mostly the pale lower band, a third of the way to the upper blue.
    const mid = gradientAt(p, 0.5)
    for (let i = 0; i < 3; i++) expect(mid[i]).toBeCloseTo(p.lower[i] + (p.upper[i] - p.lower[i]) * 0.339, 2)
  })

  it('reads the light theme\'s sky light from just before sunrise on (its pale band holds mid-screen), dark at night', () => {
    for (const elevation of [-1, 0, 2, 4, 8, 30]) {
      expect(luminance(gradientAt(photo(elevation), 0.5))).toBeGreaterThan(0.5)
      expect(skyTone(photo(elevation), SURFACE)).toBe('light')
    }
    expect(skyTone(photo(-12), SURFACE)).toBe('dark')
  })
})

describe('skyTone in the dark theme', () => {
  // The app's dark theme exposes the same weather for the dark (scene.ts
  // darkExposure) over the dark surface: it reads dark by day too, so what
  // sits on it takes the light ink.
  const DARK_SURFACE = [0.03, 0.03, 0.03] as const
  const dim = (isoUtc: string, cloudCover: number) =>
    computeSkyScene({ date: new Date(isoUtc), latitude: 40.7, longitude: -74, weather: { cloudCover, storm: false, fog: false, precip: 'none' } as never, dark: false, dim: true })
  it('reads dark at noon, clear or overcast, and at night', () => {
    expect(skyTone(dim('2026-10-18T16:00:00Z', 0.2), DARK_SURFACE)).toBe('dark')
    expect(skyTone(dim('2026-10-18T16:00:00Z', 0.97), DARK_SURFACE)).toBe('dark')
    expect(skyTone(dim('2026-10-19T02:00:00Z', 0.2), DARK_SURFACE)).toBe('dark')
  })
})

describe('markSkyTone', () => {
  afterEach(() => markSkyTone(null))
  it('marks <html> with the tone, and clears it', () => {
    markSkyTone('dark')
    expect(document.documentElement.dataset.skyTone).toBe('dark')
    markSkyTone('light')
    expect(document.documentElement.getAttribute('data-sky-tone')).toBe('light')
    markSkyTone(null)
    expect(document.documentElement.hasAttribute('data-sky-tone')).toBe(false)
  })
})
