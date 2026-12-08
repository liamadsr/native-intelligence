/**
 * The sky's texture, read as source: the pattern round the sun, the field's
 * fold and mottle (and that the TypeScript mirror in sky-field.ts says the
 * same), the cloud's light, high cloud's strands, the twilight glow and the
 * city skyglow, the grain on device pixels, what it costs, and no stars and
 * no sun disc.
 */
import { describe, expect, it } from 'vitest'
import {
  GLOW_FLOOR,
  SKY_DITHER,
  SKY_FIELD_FRAGMENT,
  SKY_FRAGMENT,
  SKY_GRAIN,
  SKY_SUN_BRIGHT,
  SKY_SUN_DEEP,
  SKY_SUN_SAT,
} from '../sky-shader'
import { BASE_VEIL } from '@/lib/sky/scene'
import { cloudAmount, deckAmount, FIELD_SOFTEN, fieldDensity, fold } from '@/lib/sky/sky-field'

const main = SKY_FRAGMENT.slice(SKY_FRAGMENT.indexOf('void main()'))
const between = (src: string, from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to))
const vnoiseCalls = (src: string) => (src.match(/\bvnoise\(/g) ?? []).length
const fbmCalls = (src: string) => (src.match(/\bfbm\(/g) ?? []).length

describe('sky shader texture', () => {
  it('has a sun-relative brightness term: up toward the sun, down about 90° from it, from the angle to the sun', () => {
    const sun = between(SKY_FRAGMENT, 'float sp = uTex.x;', 'float twi = uTwi.x;')
    expect(sun).toContain('float cg2 = cosG * cosG;')
    expect(sun).toMatch(/float toward = exp\(-gamma \* [\d.]+\);/)
    expect(sun).toContain('float perp = 1.0 - cg2;')
    expect(sun).toContain('col *= 1.0 + sp * (SUN_BRIGHT * toward + 0.02 * cg2 - SUN_DEEP * perp);')
    // More saturated about 90° from the sun, whiter toward it.
    expect(sun).toMatch(/mix\(vec3\(lum\), col, 1\.0 \+ sp \* \(SUN_SAT \* perp - [\d.]+ \* toward\)\)/)
    expect(SKY_FRAGMENT).toContain(`#define SUN_BRIGHT ${SKY_SUN_BRIGHT.toFixed(3)}`)
    // Before the twilight glow, which keeps its own colours.
    expect(SKY_FRAGMENT.indexOf('float sp = uTex.x;')).toBeLessThan(SKY_FRAGMENT.indexOf('float twi = uTwi.x;'))
  })

  it('keeps the sun-relative pattern within a few percent', () => {
    expect(SKY_SUN_BRIGHT + 0.02).toBeLessThanOrEqual(0.15)
    expect(SKY_SUN_DEEP).toBeLessThanOrEqual(0.08)
    expect(SKY_SUN_SAT).toBeLessThanOrEqual(0.25)
  })

  it('folds by the same density sky-field.ts computes: strong in any day sky, more with cloud, calmer after sunset', () => {
    expect(main).toContain('float amount = min(1.0, max(uCover, uVeil.x * VEIL_DENSITY));')
    expect(main).toContain('float dens = (1.1 + amount) * mix(0.25, 1.0, smoothstep(-6.0 * DEG, 0.0, uSunDir.x));')
    const clearDay = fieldDensity(0, BASE_VEIL, 30)
    // A clear day's fold moves a pixel's place by a good part of the screen
    // where the field dips furthest: the pale band visibly rises into the blue.
    expect(Math.abs(fold(0.3, 0.5, clearDay))).toBeGreaterThan(0.15)
    expect(fieldDensity(0.6, BASE_VEIL, 30)).toBeGreaterThan(clearDay)
    expect(fieldDensity(0, BASE_VEIL, -12)).toBeCloseTo(clearDay * 0.25, 6)
    expect(cloudAmount(0, BASE_VEIL)).toBeGreaterThan(0)
  })

  it('mottles the brightness gently, and strongly only under a closing deck, which alone greys the cloud', () => {
    expect(main).toContain('float deck = smoothstep(0.85, 1.0, uCover);')
    expect(deckAmount(0.8)).toBe(0)
    expect(deckAmount(1)).toBe(1)
    expect(main).toContain('col *= 1.0 + (f - 0.5) * (0.1 + 0.15 * amount + 0.7 * deck) * (0.85 + 0.45 * uv.y);')
    expect(main).toContain('col = mix(col, cloudC, mat * deck * (0.6 - 0.25 * night));')
  })

  it("lights the field's material by day from the angle to the sun: a greyer core and a glowing edge toward it, white away", () => {
    const light = between(main, 'float lit = ', '// High cloud')
    expect(light).toContain('float toward = exp(-gamma * 2.2);')
    expect(light).toContain('col *= 1.0 - lit * toward * thick * 0.1;')
    expect(light).toContain('col += lit * toward * edge * 0.5 * il * (1.0 - col);')
    expect(light).toContain('col += lit * away * thick * 0.16 * il * (1.0 - col);')
  })

  it('draws high cloud as overlay-blended strands, only with high cloud, with a dim lift at night', () => {
    const cirrus = between(main, 'float ci = uTwi.z;', '// At night the material')
    expect(cirrus).toContain('if (ci > 0.01) {')
    expect(cirrus).toContain('vec3 ov = mix(2.0 * col * cw, 1.0 - 2.0 * (1.0 - col) * (1.0 - cw), step(vec3(0.5), col));')
    expect(cirrus).toContain('col = mix(col, ov, ci * veil * 0.55);')
    expect(cirrus).toMatch(/\* night \* 0\.3;/)
  })

  it('costs five reads of the small field texture and no noise a pixel outside high cloud; the field twenty value-noise calls a texel', () => {
    const cirrusStart = main.indexOf('float ci = uTwi.z;')
    const cirrusEnd = main.indexOf('// At night the material')
    const rest = main.slice(0, cirrusStart) + main.slice(cirrusEnd)
    expect(vnoiseCalls(rest)).toBe(0)
    // The field at the pixel and four around it (the softening).
    expect((main.match(/texture2D\(/g) ?? []).length).toBe(5)
    expect((main.match(/texture2D\(uField, /g) ?? []).length).toBe(5)
    // High cloud's strands: four value-noise calls, only when there is high cloud.
    expect(vnoiseCalls(main.slice(cirrusStart, cirrusEnd))).toBe(4)
    // The field: five four-octave fbm calls (two warps of two, then the field), and two more only in fog.
    const field = SKY_FIELD_FRAGMENT.slice(SKY_FIELD_FRAGMENT.indexOf('void main()'))
    const fog = field.slice(field.indexOf('if (uFogOn > 0.5)'))
    expect(fbmCalls(field) - fbmCalls(fog.slice(0, fog.indexOf(';') + 1))).toBe(5)
    expect(SKY_FIELD_FRAGMENT).toContain('for (int i = 0; i < 4; i++) {')
  })

  it('reaches some of the twilight glow round the sky, the city skyglow low, and a longer ramp from sunset', () => {
    expect(SKY_FRAGMENT).toContain('float gw = twi * mix(GLOW_FLOOR * (1.0 - smoothstep(-1.0 * DEG, 4.0 * DEG, uSunDir.x)), 1.0, side)')
    expect(GLOW_FLOOR).toBeGreaterThan(0)
    expect(GLOW_FLOOR).toBeLessThan(0.5)
    expect(SKY_FRAGMENT).toContain('return mix(col, uSkyglow.rgb, sg);')
    expect(SKY_FRAGMENT).toMatch(/hz = mix\([^;]*uVeil\.y\);/)
  })

  it('draws the sun as its broad glow only: no disc', () => {
    expect(main).toContain('float glow = exp(-gamma * 3.2) * 0.4 * uSun.z * (0.7 + 0.5 * hz);')
    expect(SKY_FRAGMENT).not.toMatch(/sunCore|uSun\.w/)
  })

  it('lays a static grain and a dither on device pixels, after the mix over the surface', () => {
    const tail = main.slice(main.indexOf('vec3 outc = mix(uBg, col, uStrength);'))
    expect(tail).toContain('float gn = (hash(frag + 0.37) + hash(frag + 5.21) + hash(frag + 11.93)) / 3.0;')
    expect(tail).toContain('outc += (gn - 0.5) * GRAIN;')
    expect(tail).toContain('outc += (hash(frag * 1.37 + 23.1) - 0.5) * (DITHER / 255.0);')
    // Static: the grain doesn't move with time.
    expect(tail).not.toMatch(/uTime/)
    // Barely there: about a step or two of 8 bits.
    expect(SKY_GRAIN).toBeLessThanOrEqual(0.04)
    expect(SKY_DITHER).toBeGreaterThanOrEqual(1)
    expect(SKY_DITHER).toBeLessThanOrEqual(2)
  })

  it('has no stars', () => {
    expect(SKY_FRAGMENT).not.toContain('uStars')
    expect(main).not.toMatch(/\bstar\b/)
  })

  it('takes its sun pattern from the scene (uTex.x)', () => {
    expect(SKY_FRAGMENT).toContain('uniform vec3 uTex;')
    expect(SKY_FRAGMENT).toContain('float sp = uTex.x;')
  })

  it('reads the field softened, so a fold reads as air, not liquid: four taps around, turned per pixel, and a dither on the fold', () => {
    expect(FIELD_SOFTEN).toBeGreaterThan(0.02)
    expect(FIELD_SOFTEN).toBeLessThan(0.06)
    expect(SKY_FRAGMENT).toContain(`#define FIELD_SOFTEN ${FIELD_SOFTEN.toFixed(3)}`)
    expect(main).toContain('float ba = hash(floor(frag)) * 6.2832;')
    expect(main).toContain('float f = mix(fs.r + fs.g / 255.0, around, 0.85);')
    expect(main).toMatch(/float y = uv\.y \+ \(f - 0\.5\) \* \(0\.18 \+ 0\.6 \* dens\) \* \(0\.88 \+ 0\.3 \* uv\.y\) \+ 0\.015 \* \(hash\(floor\(frag\) \+ 17\.0\) - 0\.5\);/)
  })

  it('bends high cloud only a little with the field: thin strands bent hard read as marbled liquid', () => {
    expect(main).toContain('float ang = 0.26 + 0.25 * (f - 0.5);')
    expect(main).toContain('cr.y * 8.0 + wob * 1.6')
  })
})
