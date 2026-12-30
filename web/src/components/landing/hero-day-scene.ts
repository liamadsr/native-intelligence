/**
 * The agent's day as one line, in 3D. It climbs through the morning, falls
 * into the night and rises into the next morning, wearing the sky of each
 * hour. Seen from the side it is the day; seen from the front it is the logo.
 *
 * THIS FILE IS THE ONLY ONE THAT IMPORTS THREE.JS, and hero-day.tsx imports
 * it on demand, once the section is near the screen. It draws one frame when
 * asked and keeps no clock: the section asks when the scroll, the pointer,
 * the size or the theme has changed, so a still page costs nothing.
 *
 * The words, the icons and the dot are the page's own elements, laid flat and
 * sharp over the canvas; this file only says where on the line they belong.
 */
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three'
import { DOT_BOX, END, EVENTS, START, clamp, clock, mix, smooth, type Moment } from './hero-day-events'

// ─── The logo's centre line ─────────────────────────────────────────────────
// In the units of the mark's own file (public/brand/ni-mark.svg).
const R1 = 124.2
const R2 = 146
const LEFT = 154.7
const RIGHT = 811.6
const TOP = 176.8
const BOTTOM = 874
const FOOT = 903.6
const TIP = 442.2
/** The line's width where it starts and where it ends: it thickens as it goes. */
const THIN = 74.2
const FULL = 182.6
const DOT = { x: 811.7, y: 182, r: 122 }
/** The mark's units to the scene's, and the mark's middle. */
const UNIT = 3 / 875
const MID_X = 483
const MID_Y = 515
/** The logo's own colors along the N, left to right: the gradient of ni-mark.svg and of ni-mark-on-dark.svg, which runs from INK_FROM over INK_WIDE. */
export const INK = {
  light: [[0, '#4038ff'], [0.1, '#5a3cff'], [0.26, '#d23cf6'], [0.42, '#7a62ff'], [0.62, '#8ba0ff'], [1, '#b3a3ff']],
  dark: [[0, '#8f8bff'], [0.1, '#a08bff'], [0.26, '#f58bff'], [0.42, '#b7a8ff'], [0.62, '#cfe2ff'], [1, '#fff4fb']],
} as const
const INK_FROM = 110
const INK_WIDE = 790
/** The camera's distance from which the front view is exactly the mark. */
const FAR = 46

type Point = readonly [x: number, y: number]

/** A place on the mark, 0 at its foot and 1 at its tip. */
const mark = (() => {
  const c1: Point = [LEFT + R1, TOP + R1]
  const c2: Point = [RIGHT - R2, BOTTOM - R2]
  const dx = c2[0] - c1[0]
  const dy = c2[1] - c1[1]
  const turn = Math.atan2(dy, dx) - Math.acos((R1 + R2) / Math.hypot(dx, dy))
  const points: Point[] = [
    [LEFT, FOOT],
    [LEFT, c1[1]],
  ]
  for (let i = 0; i <= 90; i++) {
    const a = mix(-Math.PI, turn, i / 90)
    points.push([c1[0] + R1 * Math.cos(a), c1[1] + R1 * Math.sin(a)])
  }
  for (let i = 0; i <= 90; i++) {
    const a = mix(turn + Math.PI, 0, i / 90)
    points.push([c2[0] + R2 * Math.cos(a), c2[1] + R2 * Math.sin(a)])
  }
  points.push([RIGHT, TIP])
  const run = [0]
  for (let i = 1; i < points.length; i++) run.push(run[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  return (share: number): Point => {
    const at = share * run[run.length - 1]
    let i = 1
    while (i < run.length - 1 && run[i] < at) i++
    const t = (at - run[i - 1]) / (run[i] - run[i - 1] || 1)
    return [mix(points[i - 1][0], points[i][0], t), mix(points[i - 1][1], points[i][1], t)]
  }
})()

/** An hour's place on the mark: noon at its highest point and midnight at its lowest, smooth through both turns. */
const along = (() => {
  let high = 0
  let low = 0.5
  for (let i = 0; i <= 600; i++) {
    const y = mark(i / 600)[1]
    if (y < mark(high)[1]) high = i / 600
    if (i > 300 && y > mark(low)[1]) low = i / 600
  }
  const keys: Point[] = [
    [START, 0],
    [12.5, high],
    [24, low],
    [END, 1],
  ]
  const slopes = keys.slice(1).map((key, i) => (key[1] - keys[i][1]) / (key[0] - keys[i][0]))
  const tangents = [slopes[0], 2 / (1 / slopes[0] + 1 / slopes[1]), 2 / (1 / slopes[1] + 1 / slopes[2]), slopes[2]]
  return (hour: number) => {
    let i = 0
    while (i < 2 && hour > keys[i + 1][0]) i++
    const width = keys[i + 1][0] - keys[i][0]
    const t = clamp((hour - keys[i][0]) / width)
    const t2 = t * t
    const t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * keys[i][1] + (t3 - 2 * t2 + t) * width * tangents[i] + (-2 * t3 + 3 * t2) * keys[i + 1][1] + (t3 - t2) * width * tangents[i + 1]
  }
})()

/** How deep the day runs into the scene, and where its floor is. */
const DEPTH = 9
const FLOOR = -2.74
const depthOf = (hour: number) => DEPTH * (0.5 - (hour - START) / (END - START))

/** A point of the mark pushed to its hour's depth, scaled so the front view stays exact. */
function lift([x, y]: Point, hour: number, into = new Vector3()): Vector3 {
  const z = depthOf(hour)
  const k = (FAR - z) / FAR
  return into.set((x - MID_X) * UNIT * k, (MID_Y - y) * UNIT * k, z)
}
const placeOf = (hour: number, into?: Vector3) => lift(mark(along(hour)), hour, into)
const radiusOf = (hour: number) => lineRadius(hour) * UNIT * ((FAR - depthOf(hour)) / FAR)
/** Half the line's width at an hour, in the mark's units. */
export const lineRadius = (hour: number) => mix(THIN, FULL, along(hour)) / 2
/** The dot, in the mark's units: the logo's own once it is home, and until then wide enough to hide the end of the line it draws, also while it hops (its ball is then about 0.84 of its box). */
const COVER = 1.3
export const dotRadius = (hour: number, leap: number) => mix(Math.max(DOT.r * 0.86, lineRadius(hour) * COVER), DOT.r, leap)
/** The night's stops hang under the line; the day's stand over it. */
const hangs = (hour: number) => hour > 19 && hour < 27

// ─── The sky ────────────────────────────────────────────────────────────────
// The app's own colours by the sun's height (lib/sky/palette.ts, PHOTO_STOPS):
// zenith, upper, lower, horizon, sun.
type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
const SKY = (
  [
    [-18, '#13182c', '#1b2134', '#292d42', '#3f3f50', '#5c6fae'],
    [-9, '#2a3656', '#33406a', '#485286', '#7a6876', '#7d74a8'],
    [-6, '#37496c', '#42537c', '#5e6aa2', '#9c8190', '#c98a86'],
    [-1, '#395170', '#516486', '#9290a8', '#c99c80', '#f6a56c'],
    [2, '#334a5f', '#576a86', '#bcb6a3', '#d9a969', '#ffb35c'],
    [8, '#324e70', '#5d7ca2', '#bcc6c6', '#e4cfa6', '#ffd38a'],
    [19, '#31527d', '#648bb9', '#b7d3e5', '#e7e6e1', '#fff0d2'],
    [27, '#36598a', '#81a2c7', '#e2ecf9', '#ccd7d7', '#fff8ea'],
    [60, '#2f5486', '#7b9fc8', '#dfeaf8', '#cfdadb', '#ffffff'],
  ] as const
).map(([height, ...colors]) => ({ height, colors: colors.map(rgb) }))

const blend = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]

function skyAt(hour: number) {
  const s = Math.sin(((hour - 6) / 12) * Math.PI)
  const height = s > 0 ? 46 * s ** 1.25 : 34 * s
  const e = clamp(height, -18, 60)
  let i = 1
  while (i < SKY.length - 1 && SKY[i].height < e) i++
  const a = SKY[i - 1]
  const b = SKY[i]
  const t = clamp((e - a.height) / (b.height - a.height))
  const [top, upper, lower, horizon, sun] = a.colors.map((color, n) => blend(color, b.colors[n], t))
  return { top, upper, lower, horizon, sun, height, day: smooth(-8, 14, height) }
}

// ─── The line's shape ───────────────────────────────────────────────────────
const RINGS = 520
const SIDES = 40

/** A tube along the day. Each point knows its hour, so the shader can cut the line where the day has got to. */
function tube(radius: (hour: number) => number, capped: boolean): BufferGeometry {
  const hourOf = (i: number) => START + (END - START) * (i / RINGS)
  const centres = Array.from({ length: RINGS + 1 }, (_, i) => placeOf(hourOf(i)))
  const tangent = (i: number) => centres[Math.min(RINGS, i + 1)].clone().sub(centres[Math.max(0, i - 1)]).normalize()

  const rings: { hour: number; centre: Vector3; tangent: Vector3; radius: number; tilt: number }[] = []
  const cap = (i: number, end: 1 | -1, k: number) => {
    const a = ((k / 10) * Math.PI) / 2
    const r = radius(hourOf(i))
    const t = tangent(i)
    // The first cap opens out from its tip; the last closes to its own.
    const [out, across] = end < 0 ? [Math.cos(a), Math.sin(a)] : [Math.sin(a), Math.cos(a)]
    rings.push({ hour: hourOf(i), centre: centres[i].clone().addScaledVector(t, end * r * out), tangent: t, radius: r * across, tilt: end * out })
  }
  if (capped) for (let k = 0; k < 10; k++) cap(0, -1, k)
  for (let i = 0; i <= RINGS; i++) rings.push({ hour: hourOf(i), centre: centres[i], tangent: tangent(i), radius: radius(hourOf(i)), tilt: 0 })
  if (capped) for (let k = 1; k <= 10; k++) cap(RINGS, 1, k)

  const position: number[] = []
  const normal: number[] = []
  const hours: number[] = []
  const colors: number[] = []
  const n = new Vector3()
  const b = new Vector3()
  const v = new Vector3()
  const X = new Vector3(1, 0, 0)
  for (const ring of rings) {
    n.copy(X).addScaledVector(ring.tangent, -X.dot(ring.tangent)).normalize()
    b.crossVectors(ring.tangent, n)
    // The sky of its hour, wrapped round the line: zenith on top, horizon underneath, warm while the sun is low.
    const sky = skyAt(ring.hour)
    const warm = Math.exp(-(((sky.height - 3) / 9) ** 2))
    const bands = [sky.top, sky.upper, blend(sky.lower, sky.sun, 0.35 * warm), blend(sky.horizon, sky.sun, 0.75 * warm)]
    for (let j = 0; j <= SIDES; j++) {
      const a = (j / SIDES) * Math.PI * 2
      v.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a))
      position.push(ring.centre.x + v.x * ring.radius, ring.centre.y + v.y * ring.radius, ring.centre.z + v.z * ring.radius)
      v.multiplyScalar(Math.sqrt(Math.max(0, 1 - ring.tilt ** 2))).addScaledVector(ring.tangent, ring.tilt)
      normal.push(v.x, v.y, v.z)
      hours.push(ring.hour)
      const down = clamp(0.56 - v.y * 0.6) * 3
      const band = Math.min(2, Math.floor(down))
      for (const channel of blend(bands[band], bands[band + 1], down - band)) colors.push(channel ** 2.2)
    }
  }
  const index: number[] = []
  const W = SIDES + 1
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * W + j
      index.push(a, a + 1, a + W, a + 1, a + W + 1, a + W)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  geometry.setAttribute('hour', new Float32BufferAttribute(hours, 1))
  geometry.setAttribute('sky', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(index)
  return geometry
}

/** A soft studio for the reflections: light panels in a dark or a pale room. */
function studio(renderer: WebGLRenderer, dark: boolean): Texture {
  const room = new Scene()
  room.background = dark ? new Color(0x15161a) : new Color(0.92, 0.94, 0.97)
  const panel = (size: Rgb, at: Rgb, light: number) => {
    const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial({ color: new Color(light, light, light) }))
    mesh.position.set(...at)
    mesh.lookAt(0, 0, 0)
    room.add(mesh)
    return mesh
  }
  const panels = [
    panel([9, 3, 0.1], [0, 9, 2], dark ? 9 : 5),
    panel([3, 9, 0.1], [9, 1, 5], dark ? 3.2 : 4),
    panel([2, 8, 0.1], [6, 0, -9], dark ? 5 : 4),
    panel([12, 1, 0.1], [0, -7, 6], dark ? 0.6 : 2),
  ]
  const generator = new PMREMGenerator(renderer)
  const texture = generator.fromScene(room, 0.035).texture
  generator.dispose()
  for (const mesh of panels) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  return texture
}

// ─── The scene ──────────────────────────────────────────────────────────────

/** The page's own elements that the scene keeps in their places over the canvas. */
export interface DayParts {
  /** An empty box over the whole stage; the canvas goes in it. */
  stage: HTMLElement
  clock: HTMLElement
  /** The card, with one pane in it for each task. */
  card: HTMLElement
  panes: readonly HTMLElement[]
  /** The dot's box (agent-dot.tsx goes in it), DOT_BOX pixels square. */
  dot: HTMLElement
  stops: readonly HTMLElement[]
  hours: readonly HTMLElement[]
}

export interface DayView extends Moment {
  /** The task the dot is nearest to, or -1. */
  task: number
  /** The pointer over the stage, -1 to 1 each way: a mouse looks round the line a little. */
  pointer: { x: number; y: number }
  dark: boolean
  /** The finished day, whole, as the section's still pictures show it. */
  finished?: boolean
}

export interface DayScene {
  resize(): void
  draw(view: DayView): void
  /** Fewer pixels, for a computer that can't keep up. */
  soften(): void
  dispose(): void
}

/** Under this width the view follows the dot instead of showing the whole day. */
const PHONE = 640
/** From this width there is room for the time under every icon. */
const ROOMY = 860
const FIELD_OF_VIEW = 20

/** Throws when the browser can't draw 3D. `onLost` is told when the graphics card is taken away, and `onRestored` when it is back. */
export function createDayScene(parts: DayParts, { onLost, onRestored }: { onLost?: () => void; onRestored?: () => void } = {}): DayScene {
  const canvas = document.createElement('canvas')
  canvas.className = 'ni-day-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  // A browser that would draw this without a graphics card, a frame at a time, gets the still day instead.
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, failIfMajorPerformanceCaveat: true })
  renderer.toneMapping = NeutralToneMapping
  parts.stage.append(canvas)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 200)
  const uniforms = {
    uHour: { value: START },
    uMono: { value: 0 },
    uInk: { value: INK.light.map(() => new Color()) },
    uStop: { value: INK.light.map(([stop]) => stop) },
    uDot: { value: new Vector3() },
    uBlue: { value: new Color() },
    uGlow: { value: 1 },
  }
  const skin = new MeshPhysicalMaterial({ roughness: 0.34, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.22, color: 0xffffff })
  // The line is cut at the hour the day has reached, wears that hour's sky
  // (or, once it has turned, the logo's colors, by where it stands on the
  // mark), and catches the dot's light on the way.
  const inkAt = `vec3 inkAt() {
  float x = (vAt.x * ${FAR.toFixed(1)} / (${UNIT.toFixed(8)} * (${FAR.toFixed(1)} - vAt.z)) + ${(MID_X - INK_FROM).toFixed(1)}) / ${INK_WIDE.toFixed(1)};
  vec3 c = uInk[0];
  for (int i = 0; i < 5; i++) c = mix(c, uInk[i + 1], clamp((x - uStop[i]) / (uStop[i + 1] - uStop[i]), 0.0, 1.0));
  return c;
}`
  skin.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float hour; attribute vec3 sky; varying float vHour; varying vec3 vSky; varying vec3 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHour = hour; vSky = sky; vAt = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uHour, uMono, uGlow, uStop[6]; uniform vec3 uInk[6], uDot, uBlue; varying float vHour; varying vec3 vSky; varying vec3 vAt;\n' + inkAt)
      .replace('#include <color_fragment>', 'if (vHour > uHour) discard;\nvec3 ink = inkAt(); diffuseColor.rgb = mix(vSky, ink * 0.22, uMono);')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nfloat near = distance(vAt, uDot); totalEmissiveRadiance += ink * 0.8 * uMono; totalEmissiveRadiance += (1.0 - uMono) * uBlue * uGlow * (0.55 * exp(-near * near * 3.2) + 0.12 * exp(-near * 1.1)); totalEmissiveRadiance += diffuseColor.rgb * 0.16 * (1.0 - uMono);'
      )
  }
  scene.add(new Mesh(tube(radiusOf, true), skin))
  const thread = new MeshBasicMaterial({ transparent: true })
  scene.add(new Mesh(tube(() => 0.011, false), thread))
  const ringSkin = new MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 1 })
  const rings = EVENTS.map((event) => {
    const ring = new Mesh(new TorusGeometry(radiusOf(event.hour) + 0.035, 0.022, 20, 72), ringSkin)
    ring.position.copy(placeOf(event.hour))
    ring.lookAt(placeOf(event.hour + 0.05))
    scene.add(ring)
    return ring
  })
  const floorSkin = new MeshBasicMaterial({ transparent: true })
  const floor = new Mesh(new BoxGeometry(0.006, 0.006, DEPTH), floorSkin)
  floor.position.y = FLOOR
  scene.add(floor)
  const sun = new DirectionalLight(0xffffff, 1.6)
  scene.add(sun)

  let width = 1
  let height = 1
  /** The most pixels to a point: fewer on a big stage, and where drawing them turns out slow. */
  let sharpest = 2
  let cardWide = 0
  let paneTall: number[] = []
  let shade: boolean | null = null
  const rooms = new Map<boolean, Texture>()
  const dotAt = new Vector3()
  const home = new Vector3()
  const at = new Vector3()
  const seen = new Vector3()
  const track = new Vector3()
  const project = (point: Vector3): Point => {
    seen.copy(point).project(camera)
    return [(seen.x * 0.5 + 0.5) * width, (0.5 - seen.y * 0.5) * height]
  }
  const show = (element: HTMLElement, opacity: number) => {
    element.style.opacity = String(Math.round(opacity * 1000) / 1000)
  }

  function paint(dark: boolean) {
    if (shade === dark) return
    shade = dark
    let room = rooms.get(dark)
    if (!room) rooms.set(dark, (room = studio(renderer, dark)))
    scene.environment = room
    INK[dark ? 'dark' : 'light'].forEach(([, color], i) => uniforms.uInk.value[i].set(color))
    uniforms.uBlue.value.set(dark ? 0x3b82f6 : 0x2563eb)
    uniforms.uGlow.value = dark ? 1 : 0.7
    thread.color.set(dark ? 0xededed : 0x0d0d0d)
    floorSkin.color.copy(thread.color)
    ringSkin.color.set(dark ? 0xf5f5f5 : 0xffffff)
    renderer.toneMappingExposure = dark ? 1.18 : 1.08
  }

  function draw({ hour, place, home: facing, task, pointer, dark, finished = false }: DayView) {
    paint(dark)
    const phone = width < PHONE
    const turn = smooth(0, 1, facing)

    // The dot leads the line, then leaps to its place over the line's end.
    placeOf(hour, dotAt)
    lift([DOT.x, DOT.y], END, home)
    const leap = finished ? 1 : smooth(0.16, 0.63, facing)
    if (finished) dotAt.copy(home)
    else if (hour >= END) {
      dotAt.lerp(home, leap)
      dotAt.y += Math.sin(leap * Math.PI) * 0.42
    }
    uniforms.uDot.value.copy(dotAt)
    uniforms.uHour.value = hour < END ? hour - 0.02 : END + 1
    uniforms.uMono.value = turn
    thread.opacity = (dark ? 0.3 : 0.24) * (1 - turn)
    floorSkin.opacity = 0.16 * (1 - turn)
    rings.forEach((ring, i) => {
      // Each ring closes round the line as the dot leaves the stop.
      const size = (finished ? 1 : smooth(0.02, 0.4, hour - EVENTS[i].hour)) * (1 - turn)
      ring.visible = size > 0.03
      ring.scale.setScalar(Math.max(0.001, size))
    })

    // The sun of the hour: low and warm at both ends of the day, high and white at noon, cool at night.
    const sky = skyAt(hour)
    sun.color.setRGB(mix(sky.sun[0] ** 2.2, 1, turn), mix(sky.sun[1] ** 2.2, 1, turn), mix(sky.sun[2] ** 2.2, 1, turn))
    sun.intensity = mix(0.55, 2.3, sky.day) * mix(1, 0.8, turn)
    sun.position.set(6, 3 + Math.max(0, sky.height) / 7, depthOf(clamp(hour, 6, 18)) * 0.9)
    scene.environmentIntensity = dark ? 0.75 : mix(0.95, 0.5, turn)

    // The camera: beside the day, turning with it, then round to the front.
    const share = (hour - START) / (END - START)
    const side = mix(0.42, -0.2, share) + pointer.x * 0.12
    const azimuth = mix(Math.PI / 2 - side, pointer.x * 0.05, turn)
    const elevation = mix(0.16 - pointer.y * 0.07, -pointer.y * 0.02, turn)
    const aspect = width / height
    const lens = Math.tan((FIELD_OF_VIEW * Math.PI) / 360)
    /** How much of the scene's width to show. */
    const need = phone ? (finished ? 11.8 : mix(5.4, 4.6, turn)) : mix(11.1, 5.2 * aspect, turn)
    const near = Math.max(need / (2 * lens * aspect), mix(5.2, 5, turn) / (2 * lens))
    // On a low screen the line sits lower, clear of the card at the top. On a phone it comes back up for the night, clear of the clock.
    const low = (phone ? 0.42 : 0.16) + (finished ? 0 : 0.5 * clamp((600 - height) / 100) * (phone ? 1 - smooth(17, 24, hour) : 1))
    track.set(0, mix(low, 0, turn), phone && !finished ? clamp(depthOf(hour), -3.6, 3.6) * (1 - turn) * 0.92 : 0)
    // The last view is taken from the one distance where the mark is exact, through a longer lens.
    const distance = mix(near, FAR, turn * turn)
    camera.fov = (2 * Math.atan((near * lens) / distance) * 180) / Math.PI
    camera.aspect = aspect
    camera.far = distance + 30
    camera.position.set(
      track.x + Math.sin(azimuth) * Math.cos(elevation) * distance,
      track.y + Math.sin(elevation) * distance,
      track.z + Math.cos(azimuth) * Math.cos(elevation) * distance
    )
    camera.lookAt(track)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    renderer.render(scene, camera)

    // The page's own elements, over the line. Pixels to one unit of the scene:
    const scale = height / (2 * near * lens)
    const words = 1 - smooth(0, 0.35, turn)
    const [dotX, dotY] = project(dotAt)
    const dotSize = 2 * dotRadius(hour, leap) * UNIT * ((FAR - depthOf(hour)) / FAR) * scale * (distance / camera.position.distanceTo(dotAt))
    parts.dot.style.transform = `translate3d(${dotX - DOT_BOX / 2}px, ${dotY - DOT_BOX / 2}px, 0) scale(${dotSize / DOT_BOX})`
    const time = clock(hour)
    if (parts.clock.textContent !== time) parts.clock.textContent = time
    show(parts.clock, finished ? 0 : words)
    parts.hours.forEach((element, i) => {
      const [x, y] = project(at.set(0, FLOOR - 0.1, depthOf(START + i * 6)))
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, 0)`
      // Clear of the corner the page keeps for Skip and the two arrows.
      show(element, x > 8 && x < width - 130 && y < height - 16 ? words * 0.8 : 0)
    })

    /** Where a stop's icon is pinned: clear of the line, over it by day and under it by night. */
    const pin = (event: number): Point => {
      const hour = EVENTS[event].hour
      placeOf(hour, at)
      at.y += (radiusOf(hour) + (phone ? 0.3 : 0.34)) * (hangs(hour) ? -1 : 1)
      return project(at)
    }
    // The card goes along with the dot, and what it says slides through it: one task out, the next one in.
    const shown = finished ? 0 : words * smooth(0.45, 0.85, place) * (1 - smooth(0.04, 0.14, place - EVENTS.length))
    const open = shown > 0.01
    show(parts.card, shown)
    parts.card.style.visibility = open ? '' : 'hidden'
    let [left, top, tall] = [0, 0, 0]
    if (open) {
      const at = clamp(place - 1, 0, EVENTS.length - 1)
      const from = Math.min(EVENTS.length - 2, Math.floor(at))
      const slide = smooth(0.22, 0.78, at - from)
      const spot = (event: number): Rgb => {
        const hour = EVENTS[event].hour
        const [x, y] = pin(event)
        const tall = paneTall[event]
        if (phone) return [(width - cardWide) / 2, 14, tall]
        const over = hangs(hour) ? y - tall - radiusOf(hour) * 2 * scale - 104 : y - tall - 64
        return [clamp(x - cardWide / 2, 14, width - cardWide - 14), clamp(over, 6, height - tall - 8), tall]
      }
      ;[left, top, tall] = blend(spot(from), spot(from + 1), slide)
      parts.card.style.transform = `translate3d(${left}px, ${top}px, 0)`
      parts.card.style.height = `${tall}px`
      parts.panes.forEach((pane, i) => {
        const side = i - from
        pane.style.visibility = side === 0 || side === 1 ? '' : 'hidden'
        if (side !== 0 && side !== 1) return
        pane.style.transform = `translate3d(${(side - slide) * cardWide}px, 0, 0)`
        show(pane, side === 0 ? 1 - smooth(0.35, 0.95, slide) : smooth(0.05, 0.65, slide))
      })
    }

    parts.stops.forEach((element, i) => {
      const below = hangs(EVENTS[i].hour)
      const [x, y] = pin(i)
      // Under the card: the nearest task's icon may stand right by it, the others keep clear.
      const [room, above] = i === task ? [0, 42] : [22, 56]
      const under =
        open &&
        x > left - room &&
        x < left + cardWide + room &&
        y > top - 2 * room &&
        y - (below ? 0 : above) < top + tall + (room && 8)
      // The finished day has no room for them all on a narrow screen.
      const hidden = under || (finished && width < ROOMY) || x < 14 || x > width - 14
      // The dot goes by the time under an icon, not through it.
      const passing = !finished && Math.hypot(x - dotX, (below ? y + 46 : y - 8) - dotY) < dotSize / 2 + 16
      element.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, ${below ? 0 : -100}%)`
      element.toggleAttribute('data-below', below)
      element.toggleAttribute('data-tight', (width < ROOMY && task !== i) || passing)
      element.toggleAttribute('data-on', finished || hour >= EVENTS[i].hour - 0.01)
      element.toggleAttribute('data-now', task === i)
      const opacity = hidden ? 0 : words
      show(element, opacity)
      element.style.pointerEvents = opacity < 0.5 ? 'none' : ''
    })
  }

  const lost = (event: Event) => {
    event.preventDefault()
    onLost?.()
  }
  const restored = () => {
    // The reflections were drawn on the card that went away.
    rooms.forEach((room) => room.dispose())
    rooms.clear()
    shade = null
    onRestored?.()
  }
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', restored)

  return {
    resize() {
      width = Math.max(1, parts.stage.clientWidth)
      height = Math.max(1, parts.stage.clientHeight)
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, sharpest, Math.max(1, Math.sqrt(2.4e6 / (width * height)))))
      renderer.setSize(width, height, false)
      // Read once here, so a frame never has to ask the page for its layout. The card's border is the 2.
      cardWide = parts.card.offsetWidth
      paneTall = parts.panes.map((pane) => pane.offsetHeight + 2)
    },
    soften() {
      if (sharpest <= 1) return
      sharpest = Math.max(1, renderer.getPixelRatio() - 0.35)
      renderer.setPixelRatio(sharpest)
      renderer.setSize(width, height, false)
    },
    draw,
    dispose() {
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', restored)
      scene.traverse((object) => {
        if (object instanceof Mesh) (object.geometry as BufferGeometry).dispose()
      })
      for (const material of [skin, thread, ringSkin, floorSkin]) material.dispose()
      rooms.forEach((room) => room.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
