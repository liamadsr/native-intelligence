/**
 * The sky's GLSL compiles and links as WebGL1 would have it. A shader that a
 * browser refuses (a typo, an undeclared name, a type mismatch, a loop GLSL
 * ES 1.00 forbids) leaves people with the static CSS gradient and no error
 * anyone sees; the other sky tests only read the source as text, and
 * sky-gl.test.ts's fake context accepts anything.
 *
 * The sources are the ones the GL wrappers hand to WebGL: each wrapper builds
 * its programs on a recording context, and every program it links (its vertex
 * and fragment shader, #defines filled in) goes to Khronos's reference
 * compiler, glslang, in WebAssembly (@moreplease/glslang): GLSL ES 1.00,
 * Appendix A's limits on loops and indexing, the two stages linked, and the
 * program's uniforms, samplers and attributes within the limits below. No
 * GPU, no browser.
 *
 * Three things a browser refuses that glslang lets through are checked here:
 * a fragment varying the vertex shader doesn't declare alike, varyings over
 * WebGL1's eight vectors, and an #extension the wrapper never asked the
 * context for. A fragment shader with a highp branch is compiled both ways,
 * as a device with and without highp would.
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

/** What a wrapper did to the context: the programs it linked, in order, and the extensions it asked for. */
interface Recorded {
  programs: LinkedProgram[]
  extensions: Set<string>
}

/**
 * A WebGL1 context that accepts everything and records what is linked.
 * Constants are distinct numbers; any method not listed does nothing.
 */
function recordingGl(): { gl: WebGLRenderingContext; recorded: Recorded } {
  const recorded: Recorded = { programs: [], extensions: new Set() }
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
      recorded.programs.push({ vertex: of('VERTEX_SHADER'), fragment: of('FRAGMENT_SHADER') })
    },
    getProgramParameter: () => true,
    createBuffer: () => ({}),
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    getUniformLocation: () => ({}),
    getAttribLocation: () => 0,
    getExtension: (name: string) => {
      recorded.extensions.add(name)
      return null
    },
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
  return { gl, recorded }
}

/** What the sky's GL wrapper links: the sky, then the field (sky-gl.ts init). */
function skyGl(): Recorded {
  const { gl, recorded } = recordingGl()
  const canvas = { getContext: () => gl } as unknown as HTMLCanvasElement
  expect(SkyGL.create(canvas)).not.toBeNull()
  return recorded
}

/** What the rain and snow wrapper links. */
function skyPrecip(): Recorded {
  const { gl, recorded } = recordingGl()
  const canvas = {
    dataset: {},
    style: {},
    setAttribute: () => {},
    addEventListener: () => {},
    getContext: () => gl,
  }
  const host = { ownerDocument: { createElement: () => canvas }, appendChild: () => {} }
  expect(SkyPrecip.create(host as unknown as HTMLElement)).not.toBeNull()
  return recorded
}

/**
 * WebGL1's limits, but for the uniforms a fragment shader may use. The sky's
 * pack into 18 vectors, more than the 16 every implementation must offer.
 * MDN's WebGL best practices give 64 as what effectively all systems support
 * (and web3dsurvey.com's reports, 2026-12, all show 224 or more), so every
 * program is held to 64.
 */
const LIMITS: Partial<Limits> = { maxFragmentUniformVectors: 64 }
/** WebGL1's minimum MAX_VARYING_VECTORS. */
const MAX_VARYING_VECTORS = 8

/** A shader's varyings by name: the type, and the vectors it takes unpacked (a bound on what packing needs). */
function varyings(name: string, source: string): Map<string, { type: string; rows: number }> {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  const found = new Map<string, { type: string; rows: number }>()
  for (const [, decl] of code.matchAll(/\bvarying\s+([^;]+);/g)) {
    const m = /^(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?$/.exec(decl.trim())
    if (!m) throw new Error(`${name}: 'varying ${decl}' : one plain declaration per statement, so this test can read it`)
    const [, type, id, size] = m
    found.set(id, { type, rows: Number(/^mat(\d)$/.exec(type)?.[1] ?? 1) * Number(size ?? 1) })
  }
  return found
}

/** What a browser would refuse in this program, as `name:line: error: message` (none: it links). */
async function check(name: string, program: LinkedProgram, extensions: Set<string>): Promise<string[]> {
  const vert = `${name}.vert`
  const frag = `${name}.frag`
  const result = await validate(
    [
      { name: vert, source: program.vertex },
      { name: frag, source: program.fragment },
    ],
    { target: 'webgl1', limits: LIMITS },
  )
  const errors = result.diagnostics.filter((d) => d.severity === 'error').map(formatDiagnostic)
  if (!result.ok && errors.length === 0) errors.push(`${name}: not valid, with no error given`)

  const out = varyings(vert, program.vertex)
  for (const [id, { type }] of varyings(frag, program.fragment)) {
    const match = out.get(id)
    if (match?.type !== type) {
      errors.push(`${frag}: error: 'varying ${type} ${id}' : ${match ? `the vertex shader's is ${match.type}` : 'not in the vertex shader'}`)
    }
  }
  const rows = [...out.values()].reduce((n, v) => n + v.rows, 0)
  if (rows > MAX_VARYING_VECTORS) errors.push(`${vert}: error: varyings take ${rows} vectors unpacked, ${MAX_VARYING_VECTORS} available`)

  for (const [file, source] of [[vert, program.vertex], [frag, program.fragment]]) {
    for (const [, ext] of source.matchAll(/^\s*#\s*extension\s+GL_(\w+)/gm)) {
      if (!extensions.has(ext)) errors.push(`${file}: error: '#extension GL_${ext}' : the wrapper never called getExtension('${ext}')`)
    }
  }
  return errors
}

/** The program as a device without highp in fragment shaders compiles it (the PRECISION block's #else), if that differs. */
function mediumpOnly(program: LinkedProgram): LinkedProgram | null {
  const fragment = program.fragment.replace(/#ifdef GL_FRAGMENT_PRECISION_HIGH\b/g, '#if 0')
  return fragment === program.fragment ? null : { ...program, fragment }
}

/** Every program both wrappers link, each as a device with and without highp gets it. */
async function checkAll(wrappers: Record<string, Recorded>): Promise<string[]> {
  const errors: string[] = []
  for (const [wrapper, { programs, extensions }] of Object.entries(wrappers)) {
    for (const [i, program] of programs.entries()) {
      errors.push(...(await check(`${wrapper}-${i}`, program, extensions)))
      const mediump = mediumpOnly(program)
      if (mediump) errors.push(...(await check(`${wrapper}-${i}-mediump`, mediump, extensions)))
    }
  }
  return errors
}

describe('sky shaders compile as WebGL1', () => {
  it('records what the wrappers hand to WebGL: the sky and the field, the rain and snow', () => {
    const sky = skyGl().programs
    expect(sky.some((p) => p.fragment.includes('uniform sampler2D uField;'))).toBe(true)
    expect(sky.some((p) => p.fragment.includes('#define FIELD_WARP '))).toBe(true)
    expect(skyPrecip().programs).toHaveLength(1)
    for (const p of [...sky, ...skyPrecip().programs]) {
      expect(p.vertex).toMatch(/\battribute\b/)
      expect(p.fragment).toContain('gl_FragColor')
      // #defines filled in: no template placeholder reached the GLSL.
      expect(p.vertex + p.fragment).not.toContain('${')
    }
    // Both precision branches of the sky's shaders get compiled.
    expect(sky.every((p) => mediumpOnly(p) !== null)).toBe(true)
  })

  it('every program they link compiles and links', async () => {
    expect(await checkAll({ 'sky-gl': skyGl(), 'sky-precip': skyPrecip() })).toEqual([])
  })

  // Each break is checked for its own error alone, so a real error in the
  // sources fails the test above, not this one.
  it('fails on what a browser would refuse', async () => {
    const [sky] = skyGl().programs
    const [precip] = skyPrecip().programs

    // An undeclared name: glslang's own check.
    const undeclared = { ...sky, fragment: sky.fragment.replace(/void main\(\) \{/, '$&\n  float broken = undeclaredCover;') }
    expect(undeclared.fragment).not.toBe(sky.fragment)
    expect((await check('undeclared', undeclared, new Set())).join('\n')).toMatch(
      /undeclared\.frag:\d+: error: 'undeclaredCover' : undeclared identifier/,
    )

    // A fragment varying the vertex shader lacks: glslang links it, a browser doesn't.
    const varying = { ...precip, fragment: precip.fragment.replace('varying float vKind;', '$&\nvarying float vMissing;') }
    expect(varying.fragment).not.toBe(precip.fragment)
    expect(await check('varying', varying, new Set())).toContain(
      "varying.frag: error: 'varying float vMissing' : not in the vertex shader",
    )

    // An extension the wrapper never asked the context for.
    const extension = { ...sky, fragment: `#extension GL_OES_standard_derivatives : enable\n${sky.fragment}` }
    expect(await check('extension', extension, new Set())).toContain(
      "extension.frag: error: '#extension GL_OES_standard_derivatives' : the wrapper never called getExtension('OES_standard_derivatives')",
    )
  })
})
