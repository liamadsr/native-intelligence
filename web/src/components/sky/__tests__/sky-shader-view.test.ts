/**
 * The shader's structure, read as source: no reading column anywhere (the sky
 * mixes over the surface the same everywhere), and the sky drawn through one
 * field (lib/sky/sky-field.ts): face on in screen units, broad and lying
 * down, drifting with the wind, folding a four-colour gradient.
 */
import { describe, expect, it } from 'vitest'
import { FIELD_ASPECT, FIELD_DRIFT, FIELD_SCALE, FIELD_STRETCH } from '@/lib/sky/sky-field'
import { SKY_FIELD_FRAGMENT, SKY_FRAGMENT } from '../sky-shader'

const main = SKY_FRAGMENT.slice(SKY_FRAGMENT.indexOf('void main()'))
const fieldMain = SKY_FIELD_FRAGMENT.slice(SKY_FIELD_FRAGMENT.indexOf('void main()'))

describe('sky shader', () => {
  it('has no reading column: the final mix over the surface depends on nothing across the screen', () => {
    expect(SKY_FRAGMENT).not.toMatch(/uScrim|inCol|scrim/i)
    expect(main).toContain('vec3 outc = mix(uBg, col, uStrength);')
    // Nothing after the last colour step reads the pixel's x.
    const tail = main.slice(main.indexOf('col *= 1.0 - uStorm'))
    expect(tail).not.toMatch(/frag\.x|uv\.x|p\.x|gl_FragCoord\.x/)
  })

  it('samples the field face on, in screen-height units: no receding layer', () => {
    expect(SKY_FIELD_FRAGMENT).not.toMatch(/1\.0 \/ tan\(/)
    expect(SKY_FIELD_FRAGMENT).not.toMatch(/\bplane\b/)
    expect(fieldMain).toContain(
      'vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.y, uRes.x / FIELD_ASPECT) + uCloud * FIELD_DRIFT;',
    )
    expect(SKY_FIELD_FRAGMENT).toContain(`#define FIELD_ASPECT ${FIELD_ASPECT.toFixed(3)}`)
  })

  it('moves the field only by the wind (the controller offset), no fixed slide up or down the screen', () => {
    // The offset is added in screen heights, before the noise is scaled: the
    // swooshes slide at FIELD_DRIFT screen heights per unit whatever their size.
    expect(fieldMain).toMatch(/min\(uRes\.y, uRes\.x \/ FIELD_ASPECT\) \+ uCloud \* FIELD_DRIFT;\n[\s\S]*vec2 pw = FIELD_SCALE \* vec2\(FIELD_STRETCH \* p\.x, p\.y\);/)
    expect(SKY_FIELD_FRAGMENT).toContain(`#define FIELD_DRIFT ${FIELD_DRIFT.toFixed(3)}`)
    expect(SKY_FIELD_FRAGMENT).not.toMatch(/vec2\(0\.0, uTime/)
  })

  it('draws broad swooshes lying along the sky: the noise under a cycle a screen, twice as wide as tall', () => {
    expect(FIELD_SCALE).toBeLessThan(0.5)
    expect(FIELD_STRETCH).toBeCloseTo(0.5)
    expect(SKY_FIELD_FRAGMENT).toContain(`#define FIELD_SCALE ${FIELD_SCALE.toFixed(3)}`)
    expect(SKY_FIELD_FRAGMENT).toContain(`#define FIELD_STRETCH ${FIELD_STRETCH.toFixed(3)}`)
    // Every warp and the field itself read the scaled coordinates; the fog's
    // banks keep the plain ones (their own size, as before).
    expect(fieldMain).toContain('vec2 w = 1.4 * pw + FIELD_WARP * q;')
    expect(fieldMain).toContain('float f = fbm(1.1 * pw + 0.9 * FIELD_WARP * r);')
    expect(fieldMain).toContain('fbm(0.85 * p + vec2(4.1, 7.7))')
  })

  it('folds a four-colour gradient by the field: each pixel sampled at its pushed height', () => {
    expect(main).toContain('float y = uv.y + (f - 0.5) * (0.18 + 0.6 * dens) * (0.88 + 0.3 * uv.y) + 0.015 * (hash(floor(frag) + 17.0) - 0.5);')
    expect(main).toContain('vec3 col = skyAt(uv.x, y, hz);')
    expect(SKY_FRAGMENT).toContain('vec3 col = mix(uHorizon, uLower, smoothstep(0.0, 0.45, g));')
    expect(SKY_FRAGMENT).toContain('col = mix(col, uUpper, smoothstep(0.32, 0.78, g));')
    expect(SKY_FRAGMENT).toContain('col = mix(col, uTop, smoothstep(0.62, 1.0, g));')
  })
})
