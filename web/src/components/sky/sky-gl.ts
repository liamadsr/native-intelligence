/**
 * The WebGL1 side of the sky: two programs over one full-screen triangle.
 * Each frame draws the field (sky-field.ts) into a small texture, then the
 * sky from it at the canvas's full size (sky-shader.ts). The field is drawn
 * again only when what it depends on moved (time, the drift, its size, fog);
 * a static frame (a theme change, the sun moving) redraws the sky alone. No
 * other state between frames; the controller decides when to draw.
 */

import type { SkyScene } from '@/lib/sky/scene'
import type { Rgb } from '@/lib/sky/palette'
import { SKY_FIELD_FRAGMENT, SKY_FRAGMENT, SKY_VERTEX } from './sky-shader'

const UNIFORMS = [
  'uField', 'uRes', 'uTime', 'uCloud', 'uTop', 'uUpper', 'uLower', 'uHorizon', 'uSunCol', 'uSun', 'uVeil', 'uSkyglow', 'uCover',
  'uCloudLit', 'uCloudShade', 'uFog', 'uStorm', 'uBg', 'uStrength',
  'uSunDir', 'uGlow', 'uGlowHigh', 'uBelt', 'uShadow', 'uTwi', 'uTex',
] as const
type UniformName = (typeof UNIFORMS)[number]
const FIELD_UNIFORMS = ['uRes', 'uTime', 'uCloud', 'uFogOn'] as const
type FieldUniformName = (typeof FIELD_UNIFORMS)[number]
const DEG = Math.PI / 180

export interface SkyFrame {
  scene: SkyScene
  /** Theme surface colour, sRGB 0..1. */
  bg: Rgb
  time: number
  cloudX: number
  cloudY: number
  /** The field's size in texels (sky-field.ts FIELD_RESOLUTION of the CSS size). */
  fieldWidth: number
  fieldHeight: number
}

export class SkyGL {
  private program: WebGLProgram | null = null
  private fieldProgram: WebGLProgram | null = null
  private buffer: WebGLBuffer | null = null
  private texture: WebGLTexture | null = null
  private framebuffer: WebGLFramebuffer | null = null
  private loc = {} as Record<UniformName, WebGLUniformLocation | null>
  private fieldLoc = {} as Record<FieldUniformName, WebGLUniformLocation | null>
  /** What the field texture holds: drawn again only when this changes. */
  private fieldKey = ''
  private fieldW = 0
  private fieldH = 0

  private constructor(private gl: WebGLRenderingContext) {}

  static create(canvas: HTMLCanvasElement): SkyGL | null {
    let gl: WebGLRenderingContext | null = null
    try {
      gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'low-power',
      }) as WebGLRenderingContext | null
    } catch {
      gl = null
    }
    if (!gl) return null
    const sky = new SkyGL(gl)
    return sky.init() ? sky : null
  }

  /** (Re)build the GL objects: on create and after a context restore. */
  init(): boolean {
    const gl = this.gl
    if (gl.isContextLost()) return false
    // Nothing from before (a lost context's handles) survives a rebuild,
    // failed or not: a failed one leaves nothing to draw with.
    this.program = null
    this.fieldProgram = null
    this.texture = null
    this.framebuffer = null
    this.fieldKey = ''
    this.fieldW = 0
    this.fieldH = 0
    const program = link(gl, SKY_FRAGMENT)
    const fieldProgram = program && link(gl, SKY_FIELD_FRAGMENT)
    if (!program || !fieldProgram) {
      if (program) gl.deleteProgram(program)
      return false
    }
    this.program = program
    this.fieldProgram = fieldProgram
    this.buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    // One triangle that covers the viewport; both programs read it at attribute 0.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    for (const name of UNIFORMS) this.loc[name] = gl.getUniformLocation(program, name)
    for (const name of FIELD_UNIFORMS) this.fieldLoc[name] = gl.getUniformLocation(fieldProgram, name)
    gl.useProgram(program)
    gl.uniform1i(this.loc.uField, 0)
    // The texture and its framebuffer are made at the first draw's size.
    return true
  }

  isLost(): boolean {
    return this.gl.isContextLost()
  }

  draw(width: number, height: number, f: SkyFrame): void {
    const gl = this.gl
    if (!this.program || !this.fieldProgram || gl.isContextLost()) return
    const s = f.scene
    const fw = Math.max(1, Math.round(f.fieldWidth))
    const fh = Math.max(1, Math.round(f.fieldHeight))
    if (!this.ensureField(fw, fh)) return

    // 1. The field, only when it would come out different.
    const fogOn = s.fog > 0 ? 1 : 0
    const key = `${fw}x${fh}:${f.time}:${f.cloudX}:${f.cloudY}:${fogOn}`
    if (key !== this.fieldKey) {
      this.fieldKey = key
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
      gl.viewport(0, 0, fw, fh)
      gl.useProgram(this.fieldProgram)
      const fl = this.fieldLoc
      gl.uniform2f(fl.uRes, fw, fh)
      gl.uniform1f(fl.uTime, f.time)
      gl.uniform2f(fl.uCloud, f.cloudX, f.cloudY)
      gl.uniform1f(fl.uFogOn, fogOn)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }

    // 2. The sky, at full size, from it: the drawing buffer's own size, which
    // a browser may make smaller than the canvas asked for (a huge one).
    const bw = gl.drawingBufferWidth || width
    const bh = gl.drawingBufferHeight || height
    const l = this.loc
    gl.viewport(0, 0, bw, bh)
    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform2f(l.uRes, bw, bh)
    gl.uniform1f(l.uTime, f.time)
    gl.uniform2f(l.uCloud, f.cloudX, f.cloudY)
    rgb(gl, l.uTop, s.top)
    rgb(gl, l.uUpper, s.upper)
    rgb(gl, l.uLower, s.lower)
    rgb(gl, l.uHorizon, s.horizon)
    rgb(gl, l.uSunCol, s.sun)
    gl.uniform4f(l.uSun, s.sunX, s.sunY, s.sunGlow, s.sunDisc)
    gl.uniform2f(l.uSunDir, s.elevation * DEG, s.sunAzimuthView * DEG)
    rgb(gl, l.uGlow, s.glow)
    rgb(gl, l.uGlowHigh, s.glowHigh)
    rgb(gl, l.uBelt, s.belt)
    rgb(gl, l.uShadow, s.shadow)
    gl.uniform3f(l.uTwi, s.glowAmount, s.beltAmount, s.cirrus)
    gl.uniform3f(l.uTex, s.sunPattern, s.texture, s.strata)
    gl.uniform2f(l.uVeil, s.veil, s.dusk)
    gl.uniform4f(l.uSkyglow, s.skyglow[0], s.skyglow[1], s.skyglow[2], s.skyglowAmount)
    gl.uniform1f(l.uCover, s.cloudCover)
    rgb(gl, l.uCloudLit, s.cloudLit)
    rgb(gl, l.uCloudShade, s.cloudShade)
    gl.uniform1f(l.uFog, s.fog)
    gl.uniform1f(l.uStorm, s.storm)
    rgb(gl, l.uBg, f.bg)
    gl.uniform1f(l.uStrength, s.strength)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** The field's texture and framebuffer at this size (made, or remade on a resize). */
  private ensureField(w: number, h: number): boolean {
    const gl = this.gl
    if (this.texture && this.framebuffer && w === this.fieldW && h === this.fieldH) return true
    if (!this.texture) this.texture = gl.createTexture()
    if (!this.framebuffer) this.framebuffer = gl.createFramebuffer()
    if (!this.texture || !this.framebuffer) return false
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    // Any size (WebGL1 allows it without mipmaps and with clamping), and smooth between texels.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0)
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (!ok) return false
    this.fieldW = w
    this.fieldH = h
    this.fieldKey = ''
    return true
  }

  dispose(): void {
    const gl = this.gl
    if (!gl.isContextLost()) {
      if (this.buffer) gl.deleteBuffer(this.buffer)
      if (this.program) gl.deleteProgram(this.program)
      if (this.fieldProgram) gl.deleteProgram(this.fieldProgram)
      if (this.texture) gl.deleteTexture(this.texture)
      if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer)
    }
    this.buffer = null
    this.program = null
    this.fieldProgram = null
    this.texture = null
    this.framebuffer = null
    // Hand the context back now rather than waiting for GC (the browser keeps
    // few), but only once the canvas has left the page: a remount on the same
    // canvas (React's dev double effect) gets this very context back from
    // getContext, and a lost one would leave it with nothing to draw with.
    if (!(gl.canvas as HTMLCanvasElement).isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

function rgb(gl: WebGLRenderingContext, loc: WebGLUniformLocation | null, c: Rgb): void {
  gl.uniform3f(loc, c[0], c[1], c[2])
}

/** The shared vertex shader with this fragment shader, the position bound to attribute 0. */
function link(gl: WebGLRenderingContext, fragment: string): WebGLProgram | null {
  const vs = compile(gl, gl.VERTEX_SHADER, SKY_VERTEX)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment)
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  const program = gl.createProgram()
  if (!program) return null
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.bindAttribLocation(program, 0, 'aPos')
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (process.env.NODE_ENV !== 'production') console.warn('[sky] link failed', gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return null
  }
  return program
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    if (process.env.NODE_ENV !== 'production') console.warn('[sky] compile failed', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}
