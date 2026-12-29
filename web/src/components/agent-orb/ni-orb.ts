/*
 * The Native Intelligence orb: the agent, as a drop of blue liquid with a pair of eyes.
 *
 *   const orb = new Orb(canvas, { size: 64, state: 'resting', dark: false });
 *   orb.state = 'working';            // it moves from one state to the next by itself
 *   orb.level = () => micLevel;       // 0 to 1, read each frame while listening or speaking
 *   orb.dark = true;  orb.size = 20;  orb.watched = false;  orb.remove();
 *
 * Under 28 px the eyes are left off and it is the plain drop. orb.eyes overrides that.
 *
 * Every orb on a page shares ONE WebGL context and ONE frame loop, and is copied
 * into its own small canvas. An orb off screen, in a hidden tab, not watched, or
 * settled in a state that does not move draws nothing. With Reduce Motion each
 * state is one still picture. With no WebGL, or if the drawing program will not start, it is the plain blue dot.
 *
 * The drawing is the design's own code (the master design file, "The agent's orb"),
 * with types added and its media query read through @/lib/media-query. Safe to import
 * on a server. The iPhone app carries a built copy: after a change here, run
 * `node scripts/build-ios-orb.mjs`.
 */
import { mediaMatches, subscribeMedia } from '@/lib/media-query'

export const STATES = ['resting', 'working', 'listening', 'speaking', 'needs', 'done', 'failed', 'paused'] as const;
export type OrbState = (typeof STATES)[number];
export interface OrbOptions {
  size?: number; state?: OrbState; dark?: boolean;
  /** 0 to 1, read each frame while listening or speaking. */
  level?: (() => number) | null;
  still?: boolean; watched?: boolean; eyes?: boolean | null; breathe?: boolean | null;
}
type OrbCanvas = HTMLCanvasElement & { _orb?: Orb | null };
type Drop = { p: WebGLProgram; at: (n: string) => WebGLUniformLocation | null };
/** What the drop is drawn from, each frame. */
interface Look { w: number[]; gaze: number; side: number; time: number; turn: number; age: number; level: number; tiny: number; still: boolean; eyes: number; awake: number }
const I = Object.fromEntries(STATES.map((s, i) => [s, i])) as Record<OrbState, number>;
/** The canvas is this much wider than the orb, for the light around it. */
export const PAD = 1.5;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const HEAD = `precision highp float;
uniform vec2 uRes; uniform float uDark, uTiny, uTime;
/* how much each state is showing, 0 to 1 */
uniform float uRest, uWork, uHear, uTalk, uNeed, uDone, uFail, uNap;
uniform float uLevel, uSwell, uSwellOn;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
vec3 srgb(vec3 c){return pow(clamp(c,0.,1.),vec3(1./2.2));}
/* light around the ball: a soft glow on dark, a soft blue shade on light, and one slow ring when asked */
vec4 around(vec2 p,float d,float px,float strength){
  float g=exp(-max(d,0.)*mix(7.5,5.,uDark))*strength;
  float edge=smoothstep(.5,.34,d);
  vec3 c=mix(vec3(.145,.388,.922),vec3(.3,.56,1.),uDark);
  float a=g*edge*mix(.34,.5,uDark);
  float ring=smoothstep(.045+px,.0,abs(d-uSwell*.4))*uSwellOn;
  a=max(a,ring*mix(.5,.6,uDark));
  return vec4(c*a,a);
}
vec4 over(vec4 top,vec4 under){return top+under*(1.-top.a);}
`;
const TAIL = `
void main(){
  vec2 p=(gl_FragCoord.xy/uRes*2.-1.)*${PAD.toFixed(2)};
  float px=2.*${PAD.toFixed(2)}/uRes.x;
  vec4 c=orb(p,px);
  c.rgb+=(hash(gl_FragCoord.xy)-.5)/255.*c.a;
  gl_FragColor=c;
}`;

/* ---------- The drop: the dot itself, made of liquid. Its outline and its eyes say what it is doing. ---------- */
const DROP = HEAD + `
uniform vec4 uEye, uEye2; uniform float uEyes; /* gaze x, y, half width, half height; tilt, bend, spread, scale */
uniform vec3 uB[4]; uniform vec4 uRip; uniform vec2 uSquash; uniform float uK;
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map(vec3 q){
  vec3 s=vec3((q.xy-uB[0].xy)/uSquash,q.z); float l=length(s); vec3 u=s/max(l,1e-4);
  float e=uRip.x*(sin(u.x*2.6+uRip.y)*sin(u.y*2.9-uRip.y*.8)+.6*sin(u.y*4.1+uRip.y*1.3)*sin(u.z*3.4+uRip.y))
         +uRip.z*sin(9.5*(1.-u.z)+uRip.w*-1.)*.5*smoothstep(-.3,.4,u.z);
  float d=(l-uB[0].z*(1.+e))*min(uSquash.x,uSquash.y);
  for(int i=1;i<4;i++){ if(uB[i].z>.01) d=smin(d,length(q-vec3(uB[i].xy,0.))-uB[i].z,uK); }
  return d;
}
/* two short strokes of light, each a little thicker at the top, like the end of the logo's line */
float eye(vec2 q,float side){
  float turn=1.-.35*smoothstep(.0,.5,abs(uEye.x)+.0)*step(0.,side*uEye.x);
  q=(q-vec2(side*uEye2.z*(1.-.25*abs(uEye.x))+uEye.x,uEye.y))/uEye2.w; q.x/=turn;
  float c=cos(uEye2.x*side), s=sin(uEye2.x*side); q=vec2(q.x*c-q.y*s,q.x*s+q.y*c);
  q.y+=uEye2.y*(q.x*q.x/(uEye.z*uEye.z)-.45);
  q.x/=1.+.16*clamp(q.y/max(uEye.w,.02),-1.,1.);
  float m=min(uEye.z,uEye.w); vec2 b=abs(q)-vec2(uEye.z,uEye.w)+m;
  return (length(max(b,0.))+min(max(b.x,b.y),0.)-m)*uEye2.w;
}
vec4 orb(vec2 p,float px){
  float t=1.45, d=9., nearest=9.; vec3 q=vec3(p,t);
  for(int i=0;i<44;i++){ d=map(q); nearest=min(nearest,d); if(d<.0004||q.z<-1.3) break; q.z-=d*.88; }
  float asleep=max(uNap,uFail);
  float body=smoothstep(px*1.1,-px*.2,nearest-.002);
  vec4 o=vec4(0.);
  if(body>.001){
    vec2 e=vec2(.004+px*.5,0.);
    vec3 n=normalize(vec3(map(q+e.xyy)-map(q-e.xyy),map(q+e.yxy)-map(q-e.yxy),map(q+e.yyx)-map(q-e.yyx)));
    n.z=max(n.z,.0);
    float edge=pow(1.-clamp(n.z,0.,1.),2.4);
    vec3 deep=lin(vec3(.06,.18,.70)), blue=lin(mix(vec3(.145,.388,.922),vec3(.19,.45,1.),uDark)), pale=lin(vec3(.52,.79,1.));
    /* clear liquid: dark where light enters, bright where it leaves */
    float out1=clamp(dot(n,normalize(vec3(.34,-.86,.38))),0.,1.);
    vec3 c=mix(deep,blue,smoothstep(-.75,.7,-n.y*.55+n.z*.75));
    c+=pale*pow(out1,2.2)*.62;
    c+=pale*edge*.34;
    /* a soft light overhead, reflected */
    vec3 rf=reflect(vec3(0.,0.,-1.),n);
    float sky=smoothstep(.30,.96,rf.y), box=smoothstep(.40,.12,length(vec2(n.x+.36,(n.y-.56)*1.25)));
    c+=vec3(.75,.88,1.)*sky*.16;
    c=mix(c,vec3(1.),box*.80*(1.-uTiny*.35)*(1.-asleep*.75));
    float grey=dot(c,vec3(.25,.6,.15));
    c=mix(c,mix(vec3(grey)*vec3(.86,.97,1.2),c,.34)*mix(1.2,.74,uDark),asleep*.88);
    if(uEyes>.01){
      vec2 f=(p-uB[0].xy)/uSquash/uB[0].z;
      float ex=px/uB[0].z, l=min(eye(f,-1.),eye(f,1.));
      c=mix(c,lin(vec3(.05,.16,.62)),exp(-max(l,0.)*13.)*.34*uEyes*(1.-asleep*.6)*(1.-uTiny*.5));
      c+=lin(vec3(.40,.72,1.))*exp(-max(l,0.)*26.)*.42*uEyes*(1.-asleep);
      c=mix(c,mix(vec3(1.),lin(vec3(.86,.91,1.)),asleep),smoothstep(ex,-ex,l)*uEyes);
    }
    o=vec4(srgb(c)*body,body);
  }
  return over(o,around(p,nearest,px,(1.-asleep*.85)*(.62+.3*uWork+.7*uLevel*(uHear+uTalk))));
}` + TAIL;

/**
 * The drop's eyes in each state: gaze x, gaze y, half width, half height, tilt, bend.
 * They sit on the main ball and are sized by it, so they shrink when it does.
 */
const EYE: Record<OrbState, (o: Look) => number[]> = {
  resting(o) { const g = o.gaze; return [0.1 * o.side * smooth(0.12, 0.4, g) * (1 - smooth(1.25, 1.55, g)), 0.05 + 0.02 * Math.sin(o.time * 0.8), 0.088, 0.2 * (o.still ? 1 : 1 - 0.9 * (bump(g - 0.14) + bump(g - 1.4))), 0, 0]; },
  /* it watches the smaller drops go round */
  working(o) { return [0.27 * Math.cos(o.turn + 3.64), 0.02 + 0.24 * Math.sin(o.turn + 3.64), 0.115, 0.215 * blink(o.time * 0.8, o.still), 0, 0]; },
  listening(o) { return [0, 0.13, 0.1, 0.225 + 0.07 * o.level, 0.13, 0]; },
  speaking(o) { return [0.05 * Math.sin(o.time * 1.3), 0.07, 0.11, 0.15 + 0.05 * (1 - o.level), 0, 0.045]; },
  needs(o) { const up = o.still ? 0 : smooth(0.15, 0.4, o.age) * (1 - smooth(0.9, 1.2, o.age)); return [0, 0.08 + 0.2 * up, 0.185, 0.25, 0, 0]; },
  done() { return [0, 0.06, 0.155, 0.045, 0, 0.13]; },
  failed() { return [0.03, -0.06, 0.18, 0.062, 0.42, 0]; },
  paused() { return [0, 0, 0.18, 0.055, 0, -0.05]; },
};
function blink(t: number, still: boolean) { if (still) return 1; const k = t % 4.3, b = Math.min(Math.abs(k - 3.9), Math.abs(k - (Math.floor(t / 4.3) % 3 ? 9 : 4.2))); return mix(0.1, 1, smooth(0.03, 0.11, b)); }
/** Shut for a moment around zero. */
function bump(t: number) { return 1 - smooth(0.03, 0.12, Math.abs(t)); }
/** Below this size, in px, the eyes are left off and it is the plain drop. */
export const EYES_FROM = 28;
/** How fast things go round in each state. */
const SPEED: Record<OrbState, number> = { resting: 0.5, working: 3.1, listening: 1.4, speaking: 1, needs: 0.4, done: 0.5, failed: 0, paused: 0 };
/** Where the liquid and the eyes are, worked out from how much each state is showing. */
function feed(gl: WebGLRenderingContext, at: Drop['at'], o: Look) {
  const w = o.w, W = (k: OrbState) => w[I[k]], b = new Float32Array(12), t = o.time, a = o.turn, hop = Math.exp(-o.age * 3.2) * Math.sin(o.age * 11) * W('done');
  const bob = 0.05 * Math.sin(t * 2.2) * o.awake;
  // the ball
  b[0] = -0.4 * W('failed') + 0.17 * W('working') * Math.cos(a); b[1] = -0.3 * W('needs') + 0.17 * W('working') * Math.sin(a) - 0.42 * W('paused') - 0.08 * W('failed');
  b[2] = 0.95 * W('resting') + 0.52 * W('working') + 0.86 * W('listening') + (0.6 + 0.34 * o.level) * W('speaking') + 0.68 * W('needs') + 0.95 * W('done') + 0.56 * W('failed') + 0.82 * W('paused');
  // what comes off it
  b[3] = -0.56 * W('working') * Math.cos(a + 0.5); b[4] = -0.56 * W('working') * Math.sin(a + 0.5) + (0.76 + bob) * W('needs'); b[5] = 0.36 * W('working') + 0.23 * W('needs');
  b[6] = 0.66 * W('working') * Math.cos(-a * 0.62 + 2) + 0.55 * W('failed'); b[7] = 0.66 * W('working') * Math.sin(-a * 0.62 + 2) - 0.02 * W('failed'); b[8] = 0.23 * W('working') + 0.33 * W('failed');
  gl.uniform3fv(at('uB'), b);
  const v = o.level * (W('listening'));
  gl.uniform4f(at('uRip'), 0.02 * W('resting') + 0.02 * W('working') + 0.035 * W('listening') + 0.03 * W('speaking'), t * 1.1, 0.13 * v, t * 8);
  gl.uniform2f(at('uSquash'), 1 + 0.16 * hop + 0.13 * W('paused'), 1 - 0.18 * hop - 0.42 * W('paused'));
  gl.uniform1f(at('uK'), 0.26 * W('working') + 0.1);
  gl.uniform1f(at('uEyes'), o.eyes);
  if (o.eyes) {
    const e = [0, 0, 0, 0, 0, 0]; STATES.forEach((s, i) => { if (w[i] > 0.001) EYE[s](o).forEach((v, k) => { e[k] += v * w[i]; }); });
    // Halfway between two states it blinks, so the eyes change shape while they are shut.
    const shut = o.still ? 1 : 1 - 0.75 * smooth(0.25, 0.5, 1 - Math.max(...w));
    gl.uniform4f(at('uEye'), e[0], e[1], e[2], e[3] * shut); gl.uniform4f(at('uEye2'), e[4], e[5], 0.33 + 0.05 * o.tiny + 0.08 * W('needs') + 0.05 * W('done') + 0.07 * W('working') + 0.05 * W('failed'), 1 + 0.35 * o.tiny + 0.3 * W('working'));
  }
}

/* ---------- one context for them all ---------- */
let gl: WebGLRenderingContext | null = null, sheet: HTMLCanvasElement | null = null, buf: WebGLBuffer | null = null, drop: Drop | null = null, broken = false;
function context(): WebGLRenderingContext | null {
  if (gl && !gl.isContextLost()) return gl;
  sheet = document.createElement('canvas'); sheet.width = sheet.height = 64;
  gl = sheet.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  drop = null;
  buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enable(gl.SCISSOR_TEST);
  return gl;
}
function program(gl: WebGLRenderingContext): Drop {
  if (drop) return drop;
  const make = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error('orb: ' + gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, DROP));
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error('orb: ' + gl.getProgramInfoLog(p));
  const loc: Record<string, WebGLUniformLocation | null> = {}; return (drop = { p, at: (n) => (n in loc ? loc[n] : (loc[n] = gl.getUniformLocation(p, n))) });
}

const CALM = '(prefers-reduced-motion: reduce)';
let calm = mediaMatches(CALM);
/** The moment each state is drawn at when nothing may move. */
const POSE: Record<OrbState, number> = { resting: 2.1, working: 1.35, listening: 1.1, speaking: 1.6, needs: 0.7, done: 3, failed: 0, paused: 0 };
/** Resting, it holds still and looks round once in a while: how long a look takes, in seconds, and how many before it stops until something happens. */
const LOOK_S = 1.9, LOOKS = 25;
const live = new Set<Orb>(); let raf = 0;
const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) { const o = (e.target as OrbCanvas)._orb; if (o) { o.visible = e.isIntersecting; if (o.visible) o.wake(); } } wake(); }, { rootMargin: '40px' }) : null;
function wake() { if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); }
function tick(now: number) {
  raf = 0; let any = false;
  for (const o of live) if (o.frame(now)) any = true;
  if (any && !document.hidden) wake();
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { for (const o of live) o.last = 0; wake(); });
subscribeMedia(CALM, () => { calm = mediaMatches(CALM); for (const o of live) o.wake(); });

export class Orb {
  canvas: OrbCanvas; ctx: CanvasRenderingContext2D | null; level: (() => number) | null; still: boolean; breathe: boolean | null;
  _state: OrbState; _dark: boolean; _watched: boolean; _eyes: boolean | null; _size = 0;
  /** How much each state is showing, the eyes, the clock, the turn, the time in this state, the voice. */
  w: number[]; ey: number; time: number; turn: number; age: number; lv: number;
  last: number; shownAt: number; moved: number; gaze = 9; side = 1; looks = 0; timer: ReturnType<typeof setTimeout> | undefined; px = 0; awake: number; visible: boolean; dirty: boolean; asleep = false;
  constructor(canvas: OrbCanvas, { size = 64, state = 'resting', dark = false, level = null, still = false, watched = true, eyes = null, breathe = null }: OrbOptions = {}) {
    this.canvas = canvas; canvas._orb = this; this.ctx = canvas.getContext('2d');
    this._state = state; this._dark = dark; this.level = level; this.still = still; this.breathe = breathe; this._watched = watched; this._eyes = eyes; this.ey = 1;
    this.w = STATES.map((s) => (s === state ? 1 : 0)); this.time = 1.2; this.turn = 0.6; this.age = state === 'done' ? 9 : 0; this.lv = 0; this.last = 0; this.shownAt = 0; this.visible = !seen;
    this.awake = 1; this.dirty = true; this.moved = 0; this.size = size; this.ey = this.sees; live.add(this); seen?.observe(canvas); wake();
  }
  get size(): number { return this._size; }
  set size(v: number) { this._size = v; const box = v * PAD, dpr = Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1); this.px = Math.min(720, Math.max(8, Math.round(box * dpr))); this.canvas.width = this.canvas.height = this.px; Object.assign(this.canvas.style, { width: box + 'px', height: box + 'px', margin: (v - box) / 2 + 'px', display: 'block' }); this.wake(); }
  get state(): OrbState { return this._state; }
  set state(s: OrbState) { if (!(s in I) || s === this._state) return; this._state = s; this.age = 0; this.wake(); }
  /** false while nobody can see the window it is in: it stops drawing until it is true again. */
  get watched(): boolean { return this._watched; } set watched(v: boolean) { this._watched = !!v; if (v) { this.last = 0; this.wake(); } }
  /** null: eyes from 28 px up. Say true or false where the orb is drawn at one size and shown at another. */
  get eyes(): boolean | null { return this._eyes; } set eyes(v: boolean | null) { if (v !== this._eyes) { this._eyes = v; this.wake(); } }
  get sees(): number { return (this._eyes ?? this._size >= EYES_FROM) ? 1 : 0; }
  get dark(): boolean { return this._dark; } set dark(v: boolean) { this._dark = !!v; this.wake(); }
  wake() { this.dirty = true; this.asleep = false; this.moved = 0; this.looks = 0; clearTimeout(this.timer); this.timer = undefined; wake(); }
  /** Look to one side and back. */
  lookRound() { this.timer = undefined; if (!live.has(this) || this._state !== 'resting' || !this.visible || !this._watched || document.hidden || calm) return; this.looks++; this.gaze = 0; this.side = Math.random() < 0.5 ? -1 : 1; this.asleep = false; this.moved = 0; wake(); }
  remove() { live.delete(this); clearTimeout(this.timer); seen?.unobserve(this.canvas); this.canvas._orb = null; }
  /** Draw one frame if one is due. Says whether it wants another. */
  frame(now: number): boolean {
    if (!this.ctx || !this.visible || !this._watched) return false;
    const tinyNow = this._size <= 32, gap = tinyNow || (this._state === 'resting' && this.moved > 1) ? 31 : 15; if (now - this.shownAt < gap) return true;
    if (this.still || calm) { if (this.dirty) this.pose(); return false; }
    if (this.asleep) return false;
    const dt = this.last ? Math.min(0.06, (now - this.last) / 1000) : 0.016; this.last = this.shownAt = now; this.moved += dt;
    this.step(dt); this.paint(); this.dirty = false;
    // Only work and voices keep moving. The rest settle, and then cost nothing.
    const s = this._state, busy = s === 'working' || s === 'listening' || s === 'speaking', rest = s === 'resting' && (this.breathe ?? !tinyNow);
    const go = busy || this.gaze < LOOK_S || this.moved < (s === 'needs' ? 11 : s === 'done' ? 2.6 : 1.6);
    if (!go) { this.last = 0; this.asleep = true; if (rest && this.looks < LOOKS && this.timer === undefined) this.timer = setTimeout(() => this.lookRound(), 7000 + Math.random() * 8000); } return go;
  }
  step(dt: number) {
    const target = I[this._state], k = 1 - Math.exp(-dt * 8.5); let sum = 0;
    for (let i = 0; i < 8; i++) { this.w[i] += ((i === target ? 1 : 0) - this.w[i]) * k; if (this.w[i] < 0.0015) this.w[i] = 0; sum += this.w[i]; }
    for (let i = 0; i < 8; i++) this.w[i] /= sum;
    let v = 0; STATES.forEach((s, i) => { v += this.w[i] * SPEED[s]; });
    this.ey += (this.sees - this.ey) * k; if (Math.abs(this.sees - this.ey) < 0.01) this.ey = this.sees;
    this.time += dt; this.turn += v * dt; this.age += dt; this.gaze += dt;
    const want = this._state === 'listening' || this._state === 'speaking' ? clamp(this.level ? this.level() : 0) : 0;
    this.lv += (want - this.lv) * (1 - Math.exp(-dt * (want > this.lv ? 22 : 9)));
  }
  /** The state as one still picture. */
  pose(t = POSE[this._state]) {
    this.w = STATES.map((s) => (s === this._state ? 1 : 0)); this.time = t + 1; this.turn = t * 1.7; this.age = this.gaze = 9; this.lv = this._state === 'listening' || this._state === 'speaking' ? 0.62 : 0; this.ey = this.sees; this.moved = 0; this.paint(true); this.dirty = false;
  }
  paint(held = false) {
    if (!this.ctx) return;
    const g = broken ? null : context(); if (!g || !sheet) return this.flat();
    let made: Drop; try { made = program(g); } catch (e) { broken = true; console.warn(e); return this.flat(); }
    const n = this.px; if (sheet.width < n || sheet.height < n) { sheet.width = Math.max(sheet.width, n); sheet.height = Math.max(sheet.height, n); }
    const { p, at } = made; g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, buf); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.viewport(0, 0, n, n); g.scissor(0, 0, n, n); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    const w = this.w, f = (k: string, v: number) => g.uniform1f(at(k), v); g.uniform2f(at('uRes'), n, n);
    const tiny = 1 - smooth(20, 56, this._size);
    f('uDark', this._dark ? 1 : 0); f('uTiny', tiny); f('uTime', this.time); f('uLevel', this.lv);
    ['uRest', 'uWork', 'uHear', 'uTalk', 'uNeed', 'uDone', 'uFail', 'uNap'].forEach((k, i) => f(k, w[i]));
    // Needs you: three slow rings, one every three seconds, and then it waits quietly. Done: one ring.
    const beat = this.age / 3.2, on = w[I.needs] * (beat < 3 ? 1 : 0), ph = beat % 1, once = clamp((this.age - 0.35) / 1.1);
    this.awake = 1 - smooth(9, 10.6, this.age);
    f('uSwell', on > 0.01 ? smooth(0, 0.6, ph) : 1 - (1 - once) ** 3); f('uSwellOn', held ? 0 : on > 0.01 ? on * smooth(0.0, 0.08, ph) * (1 - smooth(0.12, 0.6, ph)) : w[I.done] * (once > 0 ? 1 - once : 0) * 0.9);
    feed(g, at, { w, gaze: this.gaze, side: this.side, time: this.time, turn: this.turn, age: this.age, level: this.lv, tiny, still: held, eyes: this.ey, awake: held ? 0 : this.awake });
    g.drawArrays(g.TRIANGLES, 0, 3);
    this.ctx.clearRect(0, 0, n, n); this.ctx.drawImage(sheet, 0, sheet.height - n, n, n, 0, 0, n, n);
  }
  /** No WebGL: the plain dot it has always been. */
  flat() { const n = this.px, c = this.ctx; if (!c) return; c.clearRect(0, 0, n, n); c.fillStyle = this._dark ? '#60a5fa' : '#2563eb'; c.globalAlpha = this._state === 'paused' || this._state === 'failed' ? 0.45 : 1; c.beginPath(); c.arc(n / 2, n / 2, n / 2 / PAD, 0, TAU); c.fill(); c.globalAlpha = 1; }
}
