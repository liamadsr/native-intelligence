// @vitest-environment jsdom
/**
 * The GL wrapper hands the scene to the shader: with a fake WebGL context,
 * each draw sets the uniforms from the scene (the four gradient colours, the
 * cirrus amount among them), and redraws the field texture only when the
 * field itself changes.
 */
import { describe, expect, it, vi } from 'vitest'
import { SKY_PRESETS } from '@/lib/sky/dev-override'
import { computeSkyScene } from '@/lib/sky/scene'
import { CLEAR_SKY, type SkyWeather } from '@/lib/sky/weather'
import { SkyGL, type SkyFrame } from '../sky-gl'
import { SKY_FRAGMENT } from '../sky-shader'

function fakeGl() {
  const uniforms = new Map<string, number[]>()
  const set = (loc: { name: string }, ...v: number[]) => {
    uniforms.set(loc.name, v)
  }
  const ctx = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    ARRAY_BUFFER: 3,
    STATIC_DRAW: 4,
    FLOAT: 5,
    TRIANGLES: 6,
    COMPILE_STATUS: 7,
    LINK_STATUS: 8,
    TEXTURE_2D: 9,
    RGBA: 10,
    UNSIGNED_BYTE: 11,
    FRAMEBUFFER: 12,
    COLOR_ATTACHMENT0: 13,
    FRAMEBUFFER_COMPLETE: 14,
    TEXTURE0: 15,
    isContextLost: () => false,
    getExtension: () => null,
    bindAttribLocation: () => {},
    createTexture: () => ({}),
    bindTexture: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    activeTexture: () => {},
    createFramebuffer: () => ({}),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 14,
    deleteTexture: () => {},
    deleteFramebuffer: () => {},
    deleteProgram: () => {},
    deleteBuffer: () => {},
    uniform1i: () => {},
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    deleteShader: () => {},
    getProgramParameter: () => true,
    useProgram: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    getAttribLocation: () => 0,
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    viewport: () => {},
    uniform1f: set,
    uniform2f: set,
    uniform3f: set,
    uniform4f: set,
    drawArrays: vi.fn(),
  }
  return { ctx, uniforms }
}

// New York, 10 October 2026, 12:30 local.
const frame = (weather: SkyWeather): SkyFrame => ({
  scene: computeSkyScene({ date: new Date(Date.UTC(2026, 9, 10, 16, 30)), latitude: 40.7, longitude: -74, weather, dark: false }),
  bg: [1, 1, 1],
  time: 0,
  cloudX: 0,
  cloudY: 0,
  fieldWidth: 25,
  fieldHeight: 12,
})

describe('SkyGL', () => {
  it("sends the scene's cirrus to the shader (uTwi.z)", () => {
    const { ctx, uniforms } = fakeGl()
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as WebGLRenderingContext)
    const sky = SkyGL.create(canvas)
    expect(sky).not.toBeNull()

    const veiled = frame(SKY_PRESETS.cirrus)
    sky!.draw(100, 50, veiled)
    expect(veiled.scene.cirrus).toBeGreaterThan(0.8)
    expect(uniforms.get('uTwi')![2]).toBe(veiled.scene.cirrus)
    expect(uniforms.get('uCover')![0]).toBe(0)

    sky!.draw(100, 50, frame(CLEAR_SKY))
    expect(uniforms.get('uTwi')![2]).toBe(0)
  })

  it("sends the scene's soft masses, dusk ramp and skyglow to the shader (uVeil, uSkyglow), and no stars", () => {
    const { ctx, uniforms } = fakeGl()
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as WebGLRenderingContext)
    const sky = SkyGL.create(canvas)
    const veiled = frame(SKY_PRESETS.cirrus)
    sky!.draw(100, 50, veiled)
    expect(uniforms.get('uVeil')).toEqual([veiled.scene.veil, veiled.scene.dusk])
    expect(uniforms.get('uSkyglow')).toEqual([...veiled.scene.skyglow, veiled.scene.skyglowAmount])
    expect(uniforms.has('uStars')).toBe(false)
  })

  it("sends the scene's clear-sky texture amounts to the shader (uTex)", () => {
    const { ctx, uniforms } = fakeGl()
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as WebGLRenderingContext)
    const sky = SkyGL.create(canvas)
    const clear = frame(CLEAR_SKY)
    sky!.draw(100, 50, clear)
    expect(uniforms.get('uTex')).toEqual([clear.scene.sunPattern, clear.scene.texture, clear.scene.strata])
    expect(clear.scene.sunPattern).toBeGreaterThan(0)
  })

  it('sends the four gradient colours (uTop, uUpper, uLower, uHorizon)', () => {
    const { ctx, uniforms } = fakeGl()
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as WebGLRenderingContext)
    const sky = SkyGL.create(canvas)
    const clear = frame(CLEAR_SKY)
    sky!.draw(100, 50, clear)
    expect(uniforms.get('uTop')).toEqual([...clear.scene.top])
    expect(uniforms.get('uUpper')).toEqual([...clear.scene.upper])
    expect(uniforms.get('uLower')).toEqual([...clear.scene.lower])
    expect(uniforms.get('uHorizon')).toEqual([...clear.scene.horizon])
  })

  it('redraws the field texture only when the field changes (its size, time or offset)', () => {
    const { ctx } = fakeGl()
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as WebGLRenderingContext)
    const sky = SkyGL.create(canvas)
    const f = frame(CLEAR_SKY)
    sky!.draw(100, 50, f)
    // The field pass and the sky pass.
    expect(ctx.drawArrays).toHaveBeenCalledTimes(2)
    // Same field, a new strength (a theme fade): the sky pass alone.
    sky!.draw(100, 50, { ...f, scene: { ...f.scene, strength: 0.5 } })
    expect(ctx.drawArrays).toHaveBeenCalledTimes(3)
    sky!.draw(100, 50, { ...f, time: 1 })
    expect(ctx.drawArrays).toHaveBeenCalledTimes(5)
    sky!.draw(100, 50, { ...f, time: 1, cloudX: 0.5 })
    expect(ctx.drawArrays).toHaveBeenCalledTimes(7)
    sky!.draw(100, 50, { ...f, time: 1, cloudX: 0.5, fieldWidth: 30 })
    expect(ctx.drawArrays).toHaveBeenCalledTimes(9)
  })

  it('the shader draws high cloud as strands by cirrus', () => {
    expect(SKY_FRAGMENT).toContain('float ci = uTwi.z;')
    expect(SKY_FRAGMENT).toContain('if (ci > 0.01) {')
  })
})
