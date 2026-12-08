/**
 * The sky's GLSL compiles and links as WebGL1 would have it. A shader that a
 * browser refuses (a typo, an undeclared name, a type mismatch, a loop GLSL
 * ES 1.00 forbids) leaves people with the static CSS gradient and no error
 * anyone sees; the other sky tests only read the source as text, and
 * sky-gl.test.ts's fake context accepts anything.
 *
 * The sources are the ones the GL wrappers hand to WebGL: each wrapper builds
 * its programs on a recording context, and each program it links (its vertex
 * and fragment shader, #defines filled in) goes to Khronos's reference
 * compiler, glslang, in WebAssembly (@moreplease/glslang): GLSL ES 1.00,
 * Appendix A's limits on loops and indexing, the two stages linked, and the
 * program within WebGL1's limits. No GPU, no browser.
 */
import { formatDiagnostic, validate, type Limits } from '@moreplease/glslang'
import { describe, expect, it } from 'vitest'
import { SkyGL } from '../sky-gl'
import { SkyPrecip } from '../sky-precip'

/** A program as linked: the sources attached to it, by stage. */
interface LinkedProgram {
  vertex: string
  fragment: string
}

/**
 * A WebGL1 context that accepts everything and keeps the source of each
 * program it is asked to link. Constants are distinct numbers; any method not
 * listed does nothing.
 */
function recordingGl(): { gl: WebGLRenderingContext; linked: LinkedProgram[] } {
  const linked: LinkedProgram[] = []
  const constants = new Map<string, number>()
  const methods: Record<string, (...args: never[]) => unknown> = {
    isContextLost: () => false,
    createShader: (type: number) => ({ type, source: '' }),
    shaderSource: (shader: { source: string }, source: string) => {
      shader.source = source
    },
    getShaderParameter: () => true,
    createProgram: () => ({ shaders: [] }),
    attachShader: (program: { shaders: unknown[] }, shader: unknown) => {
      program.shaders.push(shader)
    },
    linkProgram: (program: { shaders: Array<{ type: number; source: string }> }) => {
      const of = (stage: string) => program.shaders.find((s) => s.type === constants.get(stage))?.source ?? ''
      linked.push({ vertex: of('VERTEX_SHADER'), fragment: of('FRAGMENT_SHADER') })
    },
    getProgramParameter: () => true,
    createBuffer: () => ({}),
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    getUniformLocation: () => ({}),
    getAttribLocation: () => 0,
    getExtension: () => null,
  }
  const gl = new Proxy({} as WebGLRenderingContext, {
    get(_, prop) {
      if (typeof prop !== 'string') return undefined
      if (/^[A-Z0-9_]+$/.test(prop)) {
        if (!constants.has(prop)) constants.set(prop, 0x1000 + constants.size)
        return constants.get(prop)
      }
      return methods[prop] ?? (() => undefined)
    },
  })
  return { gl, linked }
}

/** Every program the sky's GL wrapper links (the field and the sky), as it hands them over. */
function skyPrograms(): LinkedProgram[] {
  const { gl, linked } = recordingGl()
  const canvas = { getContext: () => gl } as unknown as HTMLCanvasElement
  expect(SkyGL.create(canvas)).not.toBeNull()
  return linked
}

/** The rain and snow program, as SkyPrecip hands it over. */
function precipPrograms(): LinkedProgram[] {
  const { gl, linked } = recordingGl()
  const canvas = {
    dataset: {},
    style: {},
    setAttribute: () => {},
    addEventListener: () => {},
    getContext: () => gl,
  }
  const host = { ownerDocument: { createElement: () => canvas }, appendChild: () => {} }
  expect(SkyPrecip.create(host as unknown as HTMLElement)).not.toBeNull()
  return linked
}

/**
 * The sky program's one limit beyond WebGL1's spec minimum. Its uniforms pack
 * into 25 vectors, more than the 16 every implementation must offer. MDN's
 * WebGL best practices give 64 as what effectively all systems support (and
 * web3dsurvey.com's reports, 2026-12, all show 224 or more), so the program is
 * held to 64: a uniform that pushed it past that would fail here.
 */
const SKY_LIMITS: Partial<Limits> = { maxFragmentUniformVectors: 64 }

async function check(name: string, program: LinkedProgram, limits?: Partial<Limits>): Promise<string[]> {
  const result = await validate(
    [
      { name: `${name}.vert`, source: program.vertex },
      { name: `${name}.frag`, source: program.fragment },
    ],
    { target: 'webgl1', limits },
  )
  return result.ok ? [] : result.diagnostics.filter((d) => d.severity === 'error').map(formatDiagnostic)
}

describe('sky shaders compile as WebGL1', () => {
  it('links the field and the sky, each with the shared vertex shader', async () => {
    const programs = skyPrograms()
    expect(programs).toHaveLength(2)
    for (const p of programs) {
      expect(p.vertex).toContain('attribute vec2 aPos;')
      // #defines filled in: no template placeholder reached the GLSL.
      expect(p.fragment).not.toContain('${')
    }
    const [sky, field] = programs
    expect(sky.fragment).toContain('uniform sampler2D uField;')
    expect(field.fragment).toContain('#define FIELD_WARP ')
    expect(await check('sky', sky, SKY_LIMITS)).toEqual([])
    expect(await check('sky-field', field)).toEqual([])
  })

  it('links the rain and snow', async () => {
    const programs = precipPrograms()
    expect(programs).toHaveLength(1)
    expect(await check('sky-precip', programs[0])).toEqual([])
  })

  it('fails on a shader a browser would refuse', async () => {
    const [sky] = skyPrograms()
    const broken = { ...sky, fragment: sky.fragment.replace(/void main\(\) \{/, '$&\n  float broken = undeclaredCover;') }
    expect(broken.fragment).not.toBe(sky.fragment)
    const errors = await check('sky', broken, SKY_LIMITS)
    expect(errors.join('\n')).toMatch(/sky\.frag:\d+: error: 'undeclaredCover' : undeclared identifier/)
  })
})
