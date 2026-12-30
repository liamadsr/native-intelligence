/*
 * The Native Intelligence orb: the agent, as a drop of blue liquid with a pair of eyes.
 *
 *   const orb = new Orb(canvas, { size: 64, state: 'resting', dark: false });
 *   orb.state = 'working';            // it moves from one state to the next by itself
 *   orb.level = () => micLevel;       // 0 to 1, read each frame while listening or speaking
 *   orb.look = { color: 'peach', mouth: true, glasses: 'shades', hat: 'none' };   // what its person picked
 *   orb.dark = true;  orb.size = 20;  orb.watched = false;  orb.poke();  orb.remove();
 *   orb.aim = { x: 0.4, y: -0.8 };   // look that way, -1 to 1 each; null lets it look where it likes
 *   orb.shut = true;                 // keep its eyes closed
 *
 * Under 28 px the face and what it wears are left off and it is the plain drop, in its
 * color. orb.eyes overrides that.
 *
 * It is alive wherever it shows: it blinks at uneven times, looks around, breathes, and light moves inside it. Only
 * failed and paused hold still, once they are drawn: they mean that it stopped.
 *
 * Every orb on a page shares ONE WebGL context and ONE frame loop, and is copied
 * into its own small canvas. An orb off screen, in a hidden tab, not watched, or
 * settled in failed or paused draws nothing. At rest it draws about 30 times a second, 20 when small. With Reduce Motion each
 * state is one still picture. With no WebGL, or if the drawing program will not start, it is a plain dot in its color
 * (orbDraws() says so beforehand).
 *
 * The drawing is the design's own code (the master design file, "The agent's orb"),
 * with types added and its media query read through @/lib/media-query. Safe to import
 * on a server.
 */
import { mediaMatches, REDUCED_MOTION_QUERY, subscribeMedia } from '@/lib/media-query'

export const STATES = ['resting', 'working', 'listening', 'speaking', 'needs', 'done', 'failed', 'paused'] as const;
export type OrbState = (typeof STATES)[number];
/** What a person picked for it. */
export interface OrbLook { color: keyof typeof COLORS; mouth: boolean; glasses: (typeof GLASSES)[number]; hat: (typeof HATS)[number]; headphones: boolean; bowTie: boolean; wear: keyof typeof WEAR }
export interface OrbOptions {
  size?: number; state?: OrbState; dark?: boolean;
  /** 0 to 1, read each frame while listening or speaking. */
  level?: (() => number) | null;
  still?: boolean; watched?: boolean; eyes?: boolean | null; look?: Partial<OrbLook> | null;
  /** How far it drifts in its place: 0 on a line or a ledge. */
  drift?: number;
}
export type OrbAim = { x: number; y: number };
type OrbCanvas = HTMLCanvasElement & { _orb?: Orb | null };
type Drop = { p: WebGLProgram; at: (n: string) => WebGLUniformLocation | null };
/** What the drop is drawn from, each frame. */
interface Frame { w: number[]; look: OrbLook; poked: number; time: number; turn: number; age: number; level: number; tiny: number; still: boolean; eyes: number; gx: number; gy: number; lx: number; ly: number; lid: number; closed: number; clock: number; drift: number }
const I = Object.fromEntries(STATES.map((s, i) => [s, i])) as Record<OrbState, number>;
/** The canvas is this much wider than the orb, for the light around it. */
export const PAD = 1.5;
/**
 * Its colors: blue until its person picks another. They are the bot's own colors, by the same names, plus the
 * logo's blue. `ink`: its face is dark, since white would not show. `rim`: a darker edge, for light colors on a light page.
 */
export const COLORS = {
  blue: { name: 'Blue', deep: '#0f2eb3', pale: '#85c9ff', sky: '#dff2ff', ink: 0, light: { main: '#2563eb', glow: '#2563eb', rim: 0, grey: 1.2 }, dark: { main: '#3073ff', glow: '#4d8fff', rim: 0, grey: 0.74 } },
  orange: { name: 'Orange', deep: '#b00000', pale: '#ffbb87', sky: '#fccdbf', ink: 0, light: { main: '#e4570f', glow: '#e95015', rim: 0.26, grey: 0.92 }, dark: { main: '#e4570f', glow: '#e4570f', rim: 0.02, grey: 0.57 } },
  coral: { name: 'Coral', deep: '#b82a45', pale: '#ffc5b8', sky: '#ffe5e3', ink: 1, light: { main: '#f0707f', glow: '#f46e70', rim: 0.51, grey: 0.77 }, dark: { main: '#f0707f', glow: '#f0707f', rim: 0.05, grey: 0.47 } },
  peach: { name: 'Peach', deep: '#b5643d', pale: '#ffddb8', sky: '#fff3e5', ink: 1, light: { main: '#f0ab78', glow: '#da9160', rim: 0.87, grey: 0.58 }, dark: { main: '#f0ab78', glow: '#f0ab78', rim: 0.1, grey: 0.36 } },
  gold: { name: 'Gold', deep: '#a79138', pale: '#fdf1c4', sky: '#fef9e3', ink: 1, light: { main: '#efdb8e', glow: '#b9a453', rim: 1, grey: 0.46 }, dark: { main: '#efdb8e', glow: '#efdb8e', rim: 0.15, grey: 0.29 } },
  lime: { name: 'Lime', deep: '#589800', pale: '#cff7b0', sky: '#ecffdd', ink: 1, light: { main: '#a5da58', glow: '#78ba33', rim: 0.98, grey: 0.52 }, dark: { main: '#a5da58', glow: '#a5da58', rim: 0.11, grey: 0.32 } },
  green: { name: 'Green', deep: '#008242', pale: '#a3edbc', sky: '#d9fde4', ink: 1, light: { main: '#22c072', glow: '#04c16f', rim: 0.55, grey: 0.67 }, dark: { main: '#22c072', glow: '#22c072', rim: 0.06, grey: 0.41 } },
  turquoise: { name: 'Turquoise', deep: '#008e85', pale: '#a4f4eb', sky: '#dbfffd', ink: 1, light: { main: '#1ed3c6', glow: '#00beb2', rim: 0.82, grey: 0.57 }, dark: { main: '#1ed3c6', glow: '#1ed3c6', rim: 0.09, grey: 0.35 } },
  sky: { name: 'Sky blue', deep: '#0084bb', pale: '#a9ecff', sky: '#defeff', ink: 1, light: { main: '#41c4ff', glow: '#0eb3f0', rim: 0.79, grey: 0.59 }, dark: { main: '#41c4ff', glow: '#41c4ff', rim: 0.09, grey: 0.37 } },
  violet: { name: 'Violet', deep: '#7200c1', pale: '#c6c4ff', sky: '#d5c9fa', ink: 0, light: { main: '#9259fb', glow: '#9554ff', rim: 0.17, grey: 1.01 }, dark: { main: '#9259fb', glow: '#9259fb', rim: 0.01, grey: 0.62 } },
  magenta: { name: 'Magenta', deep: '#8c02bb', pale: '#ffaeff', sky: '#f8cfff', ink: 0, light: { main: '#d43af5', glow: '#d630fb', rim: 0.33, grey: 0.92 }, dark: { main: '#d43af5', glow: '#d43af5', rim: 0.03, grey: 0.57 } },
  pink: { name: 'Pink', deep: '#b0469f', pale: '#ffcafa', sky: '#ffefff', ink: 1, light: { main: '#ee8bdb', glow: '#e07acd', rim: 0.76, grey: 0.64 }, dark: { main: '#ee8bdb', glow: '#ee8bdb', rim: 0.08, grey: 0.4 } },
  slate: { name: 'Slate', deep: '#5c6e8d', pale: '#d0dbee', sky: '#f1f6ff', ink: 1, light: { main: '#95a6c4', glow: '#94a5c5', rim: 0.59, grey: 0.69 }, dark: { main: '#95a6c4', glow: '#95a6c4', rim: 0.06, grey: 0.42 } },
  white: { name: 'White', deep: '#a3a1aa', pale: '#f7f6fb', sky: '#f9f8fa', ink: 1, light: { main: '#f4f2fa', glow: '#a5a3ab', rim: 1, grey: 0.4 }, dark: { main: '#f4f2fa', glow: '#f4f2fa', rim: 0.15, grey: 0.25 } },
};
/** What a drop can have, besides its color. Glasses and the mouth are drawn with the liquid, the rest over it. */
export const GLASSES = ['none', 'round', 'square', 'shades'] as const, HATS = ['none', 'beret', 'beanie', 'party', 'crown'] as const;
/** The colors of hats, headphones and the bow tie. */
export const WEAR = { black: '#27272b', teal: '#58c0a8', sky: '#41c4ff', violet: '#9a62ff', coral: '#eb7575', gold: '#efdb8e', white: '#f4f2fa' };
const TAU = Math.PI * 2;
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const HEAD = `precision highp float;
uniform vec2 uRes; uniform float uDark, uTiny, uTime;
/* how much each state is showing, 0 to 1 */
uniform float uRest, uWork, uHear, uTalk, uNeed, uDone, uFail, uNap;
uniform float uLevel, uSwell, uSwellOn;
/* its color: where light enters, the body, where light leaves, the glow, the soft light on top; eyes dark or white, edge line, grey */
uniform vec3 uDeep, uMain, uPale, uGlow, uSky; uniform float uInk, uRim, uGrey;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
vec3 srgb(vec3 c){return pow(clamp(c,0.,1.),vec3(1./2.2));}
/* light around the ball: a soft glow on dark, a soft blue shade on light, and one slow ring when asked */
vec4 around(vec2 p,float d,float px,float strength){
  float g=exp(-max(d,0.)*mix(7.5,5.,uDark))*strength;
  float edge=smoothstep(.5,.34,d);
  vec3 c=uGlow;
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
uniform vec4 uEye, uEye2, uMouth; uniform float uEyes, uGlass, uMouthOn; /* gaze x, y, half width, half height; tilt, bend, spread, scale */
uniform vec4 uLife; /* how alive, its own clock, where the light has moved to x, y */
uniform vec3 uB[4]; uniform vec4 uRip; uniform vec2 uSquash; uniform float uK;
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map(vec3 q){
  vec3 s=vec3((q.xy-uB[0].xy)/uSquash,q.z); float l=length(s); vec3 u=s/max(l,1e-4);
  float e=uRip.x*(sin(u.x*2.6+uRip.y)*sin(u.y*2.9-uRip.y*.8)+.6*sin(u.y*4.1+uRip.y*1.3)*sin(u.z*3.4+uRip.y))
         +uRip.z*sin(9.5*(1.-u.z)+uRip.w*-1.)*.5*smoothstep(-.3,.4,u.z);
  e+=uLife.x*(.010*sin(u.x*2.1+u.y*1.7+uLife.y*.9)+.009*sin(u.y*3.1-u.x*1.4-uLife.y*1.23)+.005*sin(u.x*4.7-u.z*2.+uLife.y*1.7));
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
/* the mouth, a stroke that bends or opens: height, half width, half height, bend */
float mouth(vec2 q){
  q=(q-vec2(uEye.x*.8,uMouth.x+uEye.y*.6))/uEye2.w; q.y+=uMouth.w*(1.-q.x*q.x/(uMouth.y*uMouth.y));
  float m=min(uMouth.y,uMouth.z); vec2 b=abs(q)-uMouth.yz+m;
  return (length(max(b,0.))+min(max(b.x,b.y),0.)-m)*uEye2.w;
}
/* glasses sit round the eyes and turn with them: 1 round, 2 square, 3 shades */
float lens(vec2 q,float side){
  q-=vec2(side*uEye2.z*1.06*(1.-.12*abs(uEye.x))+uEye.x*.8,uEye.y*.9); q/=mix(1.,uEye2.w,.45);
  if(uGlass<1.5) return (length(q)-.315)*mix(1.,uEye2.w,.45);
  vec2 h=uGlass<2.5?vec2(.285,.25):vec2(.33,.27); float m=uGlass<2.5?.09:.13;
  vec2 b=abs(q)-h+m; return (length(max(b,0.))+min(max(b.x,b.y),0.)-m)*mix(1.,uEye2.w,.45);
}
/* slow currents of light inside it: bright where they cross, 0 to 1 */
float flow(vec3 q,float t){
  q.xy+=.34*vec2(sin(q.y*2.3+t*.62),cos(q.x*2.1-t*.51)); q.xy+=.2*vec2(cos(q.y*4.1-t*.83+q.z*2.),sin(q.x*3.7+t*.71));
  float a=.5+.5*sin(q.x*3.4+q.y*2.3+t*.5), b=.5+.5*sin(q.y*3.9-q.x*1.9-t*.42+1.7);
  return clamp(a*a*a*.75+b*b*b*b*.65,0.,1.);
}
vec4 orb(vec2 p,float px){
  float t=1.45, d=9., nearest=9.; vec3 q=vec3(p,t), hit=q;
  for(int i=0;i<44;i++){ d=map(q); if(d<nearest){ nearest=d; hit=q; } if(d<.0004||q.z<-1.3) break; q.z-=d*.88; }
  q=hit;   /* at the edge, the closest the ray came */
  float asleep=max(uNap,uFail);
  float body=smoothstep(px*1.1,-px*.2,nearest-.002);
  vec4 o=vec4(0.);
  if(body>.001){
    vec2 e=vec2(.004+px*.5,0.);
    vec3 n=normalize(vec3(map(q+e.xyy)-map(q-e.xyy),map(q+e.yxy)-map(q-e.yxy),map(q+e.yyx)-map(q-e.yyx)));
    n.z=max(n.z,.0);
    float edge=pow(1.-clamp(n.z,0.,1.),2.4);
    vec3 deep=lin(uDeep), blue=lin(uMain), pale=lin(uPale);
    /* clear liquid: dark where light enters, bright where it leaves */
    float out1=clamp(dot(n,normalize(vec3(.34+uLife.z*.9,-.86,.38+uLife.w*.4))),0.,1.);
    vec3 c=mix(deep,blue,smoothstep(-.75,.7,-n.y*.55+n.z*.75));
    c+=pale*pow(out1,2.2)*.62*(1.-uInk*.55);
    c+=pale*edge*.34*(1.-uRim);
    c=mix(c,deep*.34,pow(1.-clamp(n.z,0.,1.),2.)*uRim);   /* a light color on a light page needs an edge */
    /* it is deep: you see the currents through the surface, bent by it, and they pass behind each other */
    if(uLife.x>.01){
      vec3 at=vec3((q.xy-uB[0].xy)/uB[0].z,q.z), into=refract(vec3(0.,0.,-1.),n,.74); float t=uLife.y, thick=clamp(n.z,0.,1.);
      float near=flow(at+into*.42,t), far=flow(at*1.25+into*1.15+vec3(2.7,1.3,0.),t*.72);
      vec2 g=at.xy-vec2(.34*sin(t*.41+.6),-.30+.16*cos(t*.33)); float heart=exp(-dot(g,g)*3.2);
      float k=uLife.x*(1.-asleep)*(1.-uTiny*.45);
      c=mix(c,deep,k*.50*smoothstep(.62,-.35,at.y*-.8+.35*sin(t*.37+at.x*1.6)));
      c=mix(c,deep*.8,k*.55*smoothstep(.72,.12,n.z)*smoothstep(-.75,.5,n.y+.35*n.x));   /* it turns away into the dark at the edge */
      c+=pale*k*thick*(far*.16+near*.17+heart*.27)*(1.-uInk*.5);
      c+=lin(uGlow)*k*thick*far*.12;
    }
    /* a soft light overhead, reflected */
    vec3 rf=reflect(vec3(0.,0.,-1.),n);
    float sky=smoothstep(.30,.96,rf.y), box=smoothstep(.40,.12,length(vec2(n.x+.36-uLife.z,(n.y-.56-uLife.w)*1.25)));
    c+=uSky*sky*.16;
    c=mix(c,vec3(1.),box*.80*(1.-uTiny*.35)*(1.-asleep*.75));
    /* a small second light, low on the other side */
    c+=uSky*uLife.x*.17*(1.-asleep)*(1.-uTiny)*smoothstep(.24,.0,length(vec2((n.x-.52+uLife.z*.8)*.8,n.y+.60-uLife.w)));
    float grey=dot(c,vec3(.25,.6,.15));
    c=mix(c,mix(vec3(grey)*vec3(.86,.97,1.2),c,.34)*uGrey,asleep*.88);
    if(uEyes>.01){
      vec2 f=(p-uB[0].xy)/uSquash/uB[0].z;
      float ex=px/uB[0].z, l=min(eye(f,-1.),eye(f,1.));
      float ink=uInk;
      if(uGlass>.5){
        float g=min(lens(f,-1.),lens(f,1.)), w=.034;
        float gx=uEye.x*.8, gy=uEye.y*.9, bar=max(abs(f.y-gy-.06)-w*.8,abs(f.x-gx)-uEye2.z*1.06);
        float arm=max(max(abs(f.y-gy-.05)-w*.7,uEye2.z*1.06+.2-abs(f.x-gx)),abs(f.x)-.93);
        float line=uGlass>2.5?g:abs(g)-w; line=min(line,max(min(bar,arm),-g));
        vec3 frame=lin(vec3(.10,.105,.13))+vec3(.13)*smoothstep(-.1,.3,f.y-gy);
        c=mix(c,frame,smoothstep(ex,-ex,line)*uEyes);
        if(uGlass>2.5){ l=max(l,g+.035); ink*=1.-smoothstep(ex,-ex,g); }
      }
      if(uMouthOn>.5) l=min(l,mouth(f));
      float white=1.-ink;
      c=mix(c,deep*.8,exp(-max(l,0.)*13.)*.34*uEyes*white*(1.-asleep*.6)*(1.-uTiny*.5));
      c+=pale*exp(-max(l,0.)*26.)*.42*uEyes*white*(1.-asleep)*(uGlass>2.5?.3:1.);
      vec3 on=mix(mix(vec3(1.),lin(vec3(.86,.91,1.)),asleep),lin(vec3(.09,.085,.12)),ink);
      c=mix(c,on,smoothstep(ex,-ex,l)*uEyes);
    }
    o=vec4(srgb(c)*body,body);
  }
  return over(o,around(p,nearest,px,(1.-asleep*.85)*(.62+.3*uWork+.7*uLevel*(uHear+uTalk))));
}` + TAIL;

/**
 * The drop's eyes in each state: gaze x, gaze y, half width, half height, tilt, bend.
 * They sit on the main ball and are sized by it, so they shrink when it does.
 */
const EYE: Record<OrbState, (o: Frame) => number[]> = {
  resting(o) { return [o.gx, 0.05 + o.gy, 0.09, 0.205 * o.lid, 0, 0]; },
  /* it watches the smaller drops go round */
  working(o) { return [0.27 * Math.cos(o.turn + 3.64), 0.02 + 0.24 * Math.sin(o.turn + 3.64), 0.115, 0.215 * o.lid, 0, 0]; },
  listening(o) { return [0.6 * o.gx, 0.13 + 0.5 * o.gy, 0.1, (0.225 + 0.07 * o.level) * o.lid, 0.13, 0]; },
  speaking(o) { return [0.05 * Math.sin(o.time * 1.3) + 0.6 * o.gx, 0.07 + 0.6 * o.gy, 0.11, (0.15 + 0.05 * (1 - o.level)) * o.lid, 0, 0.045 * o.lid]; },
  needs(o) { const up = o.still ? 0 : smooth(0.15, 0.4, o.age) * (1 - smooth(0.9, 1.2, o.age)); return [0.45 * o.gx, 0.08 + 0.2 * up + 0.4 * o.gy, 0.185, 0.25 * o.lid, 0, 0]; },
  /* it smiles, and then its eyes open again */
  done(o) { const k = !o.still ? smooth(SMILE_S, SMILE_S + 0.3, o.age) : 0, e = [0.5 * o.gx * (1 - k), 0.06, 0.155, 0.045, 0, 0.13]; return k ? EYE.resting(o).map((v, i) => mix(e[i], v, k)) : e; },
  failed() { return [0.03, -0.06, 0.18, 0.062, 0.42, 0]; },
  paused() { return [0, 0, 0.18, 0.055, 0, -0.05]; },
};
/** The mouth in each state, for those who want one: height, half width, half height, bend. */
const MOUTH: Record<OrbState, (o: Frame) => number[]> = {
  resting: () => [-0.33, 0.15, 0.036, 0.055], working: () => [-0.34, 0.085, 0.036, 0], listening: (o) => [-0.33, 0.07, 0.05 + 0.03 * o.level, 0],
  speaking: (o) => [-0.33, 0.12, 0.045 + 0.13 * o.level, 0.01], needs: () => [-0.36, 0.085, 0.085, 0], done: () => [-0.27, 0.23, 0.042, 0.13],
  failed: () => [-0.38, 0.13, 0.036, -0.06], paused: () => [-0.34, 0.08, 0.036, 0],
};
/** How long the smile stays. */
const SMILE_S = 1.7;
/** Below this size, in px, the eyes are left off and it is the plain drop. */
export const EYES_FROM = 28;
/** How fast things go round in each state. */
const SPEED: Record<OrbState, number> = { resting: 0.5, working: 3.1, listening: 1.4, speaking: 1, needs: 0.4, done: 0.5, failed: 0, paused: 0 };
/** Where the liquid and the eyes are, worked out from how much each state is showing. */
function feed(gl: WebGLRenderingContext, at: Drop['at'], o: Frame) {
  const w = o.w, W = (k: OrbState) => w[I[k]], b = new Float32Array(12), t = o.time, a = o.turn, jump = (age: number) => Math.exp(-age * 3.2) * Math.sin(age * 11), hop = jump(o.age) * W('done') + jump(o.poked);
  // With a hat on, it makes room above, and the raised drop goes up beside the hat.
  const hat = o.eyes * (o.look.hat !== 'none' ? 1 : 0), room = 1 - 0.13 * hat;
  const bob = o.still ? 0 : 0.05 * Math.sin(t * 2.2);
  // the ball
  b[0] = -0.4 * W('failed') + 0.17 * W('working') * Math.cos(a); b[1] = -0.3 * W('needs') + 0.17 * W('working') * Math.sin(a) - 0.42 * W('paused') - 0.08 * W('failed');
  b[2] = 0.95 * W('resting') + 0.52 * W('working') + 0.86 * W('listening') + (0.6 + 0.34 * o.level) * W('speaking') + 0.68 * W('needs') + 0.95 * W('done') + 0.56 * W('failed') + 0.82 * W('paused');
  // what comes off it
  b[3] = -0.56 * W('working') * Math.cos(a + 0.5); b[4] = -0.56 * W('working') * Math.sin(a + 0.5) + (0.76 + bob) * W('needs'); b[5] = 0.36 * W('working') + 0.23 * W('needs');
  b[3] += 0.62 * hat * W('needs'); b[4] -= 0.2 * hat * W('needs');
  b[6] = 0.66 * W('working') * Math.cos(-a * 0.62 + 2) + 0.55 * W('failed'); b[7] = 0.66 * W('working') * Math.sin(-a * 0.62 + 2) - 0.02 * W('failed'); b[8] = 0.23 * W('working') + 0.33 * W('failed');
  for (let i = 0; i < 9; i++) b[i] *= room; for (const i of [1, 4, 7]) b[i] -= 0.1 * hat;
  // It breathes, drifts a little and leans the way it looks. Nothing here moves while it is off or has failed.
  // A small one breathes deeper, or nobody could tell. A still picture is not caught mid-breath: it is round.
  const up = 1 - W('paused') - W('failed'), c = o.clock, calmer = 1 - 0.6 * W('working'), breath = o.still ? 0 : Math.sin(c * 1.45) * 0.75 + Math.sin(c * 0.83 + 1) * 0.25, deeper = 1 + 1.6 * o.tiny;
  b[0] += up * calmer * (o.drift * (0.03 * Math.sin(c * 0.61) + 0.014 * Math.sin(c * 1.13 + 2)) + 0.16 * o.lx); b[1] += up * calmer * (o.drift * (0.03 * Math.sin(c * 0.79 + 1.1) + 0.01 * Math.sin(c * 1.37)) + 0.12 * o.ly);
  b[2] *= 1 - 0.035 * up * calmer * o.drift + 0.012 * up * breath * deeper;
  const swell = 0.024 * up * calmer * breath * deeper, dip = 0.022 * up * (1 - o.lid);
  const squash = [1 + 0.16 * hop + 0.13 * W('paused') - swell + dip, 1 - 0.18 * hop - 0.42 * W('paused') + swell - dip];
  gl.uniform4f(at('uLife'), up, c, up * (0.09 * Math.sin(c * 0.47) - 0.35 * o.lx), up * (0.05 * Math.sin(c * 0.39 + 1.7) - 0.3 * o.ly));
  gl.uniform3fv(at('uB'), b);
  const v = o.level * (W('listening'));
  gl.uniform4f(at('uRip'), 0.011 * W('resting') + 0.02 * W('working') + 0.035 * W('listening') + 0.03 * W('speaking'), t * 1.1, 0.13 * v, t * 8);
  gl.uniform2f(at('uSquash'), squash[0], squash[1]);
  gl.uniform1f(at('uK'), 0.26 * W('working') + 0.1);
  gl.uniform1f(at('uEyes'), o.eyes); gl.uniform1f(at('uGlass'), GLASSES.indexOf(o.look.glasses)); gl.uniform1f(at('uMouthOn'), o.look.mouth ? 1 : 0);
  if (o.eyes) {
    const e = [0, 0, 0, 0, 0, 0]; STATES.forEach((s, i) => { if (w[i] > 0.001) EYE[s](o).forEach((v, k) => { e[k] += v * w[i]; }); });
    if (o.closed) { e[2] = mix(e[2], 0.17, o.closed); e[3] = mix(e[3], 0.045, o.closed); e[5] = mix(e[5], -0.05, o.closed); }
    const m = [0, 0, 0, 0]; if (o.look.mouth) { STATES.forEach((s, i) => { if (w[i] > 0.001) MOUTH[s](o).forEach((v, k) => { m[k] += v * w[i]; }); }); gl.uniform4f(at('uMouth'), m[0], m[1], m[2], m[3]); }
    // Halfway between two states it blinks, so the eyes change shape while they are shut.
    const shut = o.still ? 1 : 1 - 0.75 * smooth(0.25, 0.5, 1 - Math.max(...w));
    // Behind glasses the eyes are a little smaller, and behind shades they are lights on the lens.
    const [ew, eh] = { none: [1, 1], round: [0.86, 0.78], square: [0.86, 0.74], shades: [0.8, 0.62] }[o.look.glasses], low = Math.min(1, e[3] / 0.16);
    gl.uniform4f(at('uEye'), e[0], e[1], e[2] * ew, e[3] * mix(1, eh, low) * shut); gl.uniform4f(at('uEye2'), e[4], e[5], 0.33 + 0.05 * o.tiny + 0.08 * W('needs') + 0.05 * W('done') + 0.07 * W('working') + 0.05 * W('failed'), 1 + 0.35 * o.tiny + 0.3 * W('working'));
  }
  return { x: b[0], y: b[1], r: b[2], sx: squash[0], sy: squash[1], lean: -0.16 * W('failed') + 0.1 * W('paused') + 0.08 * Math.sin(o.turn) * W('working') };
}

/**
 * What it wears, drawn over the liquid: `at` is the main ball, and one unit is its radius.
 * Hats sit on the ball and tip with it. Each piece is lighter at the top, like the drop.
 */
function wearing(c: CanvasRenderingContext2D, n: number, at: ReturnType<typeof feed>, look: OrbLook, dark: boolean, show: number, asleep: number) {
  const { hat, headphones, bowTie } = look; if (hat === 'none' && !headphones && !bowTie) return;
  const u = n / 2 / PAD, [r, g, b] = rgb(WEAR[look.wear]), tone = (k: number) => `rgb(${[r, g, b].map((v) => Math.round(255 * (k > 0 ? mix(v, 1, k) : v * (1 + k)))).join()})`;
  const light = 0.3 * r + 0.6 * g + 0.1 * b > 0.6, fill = (y0: number, y1: number) => { const f = c.createLinearGradient(0, y0, 0, y1); f.addColorStop(0, tone(light ? 0.35 : 0.24)); f.addColorStop(0.55, tone(0)); f.addColorStop(1, tone(-0.22)); return f; };
  const shape = (y0: number, y1: number, draw: () => void) => { c.beginPath(); draw(); c.fillStyle = fill(y0, y1); c.fill(); c.stroke(); };
  c.save(); c.globalAlpha = show * (1 - 0.25 * asleep); c.translate(n / 2 + at.x * u, n / 2 - at.y * u); c.scale(at.r * u * at.sx, at.r * u * at.sy); c.rotate(at.lean);
  c.lineJoin = c.lineCap = 'round'; c.lineWidth = 0.025; c.strokeStyle = dark ? 'rgba(255,255,255,.22)' : light ? 'rgba(20,20,40,.34)' : 'rgba(0,0,0,.18)';
  if (headphones) {
    c.save(); c.lineWidth = 0.12; c.strokeStyle = tone(light ? -0.12 : 0.1); c.beginPath(); c.arc(0, 0, 1.06, Math.PI * 1.03, Math.PI * 1.97); c.stroke(); c.restore();
    for (const side of [-1, 1]) shape(-0.32, 0.3, () => c.roundRect(side * 1.03 - 0.13, -0.3, 0.26, 0.58, 0.12));
  }
  if (bowTie) {
    const y = 0.9; for (const side of [-1, 1]) shape(y - 0.2, y + 0.2, () => { c.moveTo(side * 0.05, y - 0.05); c.quadraticCurveTo(side * 0.24, y - 0.24, side * 0.4, y - 0.2); c.quadraticCurveTo(side * 0.46, y, side * 0.4, y + 0.2); c.quadraticCurveTo(side * 0.24, y + 0.24, side * 0.05, y + 0.05); c.closePath(); });
    shape(y - 0.1, y + 0.1, () => c.roundRect(-0.085, y - 0.095, 0.17, 0.19, 0.06));
  }
  if (hat === 'beanie') {
    shape(-1.46, -1.16, () => c.arc(0, -1.36, 0.13, 0, TAU));
    shape(-1.3, -0.6, () => { c.moveTo(-0.72, -0.7); c.bezierCurveTo(-0.72, -1.46, 0.72, -1.46, 0.72, -0.7); c.closePath(); });
    shape(-0.8, -0.52, () => c.roundRect(-0.8, -0.8, 1.6, 0.25, 0.12));
  } else if (hat === 'beret') {
    c.rotate(-0.16); shape(-1.42, -1.16, () => c.roundRect(-0.03, -1.4, 0.08, 0.22, 0.04));
    shape(-1.28, -0.66, () => { c.moveTo(-0.62, -0.74); c.bezierCurveTo(-1.16, -0.86, -0.86, -1.27, -0.06, -1.25); c.bezierCurveTo(0.72, -1.25, 0.9, -0.94, 0.6, -0.76); c.quadraticCurveTo(0, -0.94, -0.62, -0.74); c.closePath(); });
  } else if (hat === 'party') {
    c.rotate(0.14); const cone = () => { c.moveTo(-0.42, -0.84); c.lineTo(-0.045, -1.52); c.quadraticCurveTo(0, -1.58, 0.045, -1.52); c.lineTo(0.42, -0.84); c.quadraticCurveTo(0, -0.98, -0.42, -0.84); c.closePath(); };
    shape(-1.55, -0.84, cone); c.save(); c.beginPath(); cone(); c.clip(); c.strokeStyle = light ? 'rgba(20,20,40,.28)' : 'rgba(255,255,255,.6)'; c.lineWidth = 0.07; for (const y of [-1.3, -1.1, -0.9]) { c.beginPath(); c.moveTo(-0.5, y + 0.12); c.lineTo(0.5, y - 0.12); c.stroke(); } c.restore();
    shape(-1.66, -1.46, () => c.arc(0, -1.56, 0.1, 0, TAU));
  } else if (hat === 'crown') {
    shape(-1.36, -0.74, () => { c.moveTo(-0.52, -0.76); c.lineTo(-0.6, -1.22); c.lineTo(-0.27, -1.02); c.lineTo(0, -1.34); c.lineTo(0.27, -1.02); c.lineTo(0.6, -1.22); c.lineTo(0.52, -0.76); c.quadraticCurveTo(0, -0.93, -0.52, -0.76); c.closePath(); });
    for (const [x, y] of [[-0.6, -1.25], [0, -1.37], [0.6, -1.25]]) shape(y - 0.07, y + 0.07, () => c.arc(x, y, 0.07, 0, TAU));
  }
  c.restore();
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
/** Whether this browser can draw it at all. False: it would be the plain dot. */
export function orbDraws(): boolean {
  if (broken) return false;
  const g = context(); if (!g) return false;
  try { program(g); return true; } catch (e) { broken = true; console.warn(e); return false; }
}

let calm = mediaMatches(REDUCED_MOTION_QUERY);
/** The moment each state is drawn at when nothing may move. */
const POSE: Record<OrbState, number> = { resting: 2.1, working: 1.35, listening: 1.1, speaking: 1.6, needs: 0.7, done: 3, failed: 0, paused: 0 };
/** How long each of these moves at full pace before it is only alive (s). */
const SETTLE_S: Partial<Record<OrbState, number>> = { needs: 11, done: 2.6 };
const live = new Set<Orb>(); let raf = 0, nap: ReturnType<typeof setTimeout> | undefined;
const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) { const o = (e.target as OrbCanvas)._orb; if (o) { o.visible = e.isIntersecting; if (o.visible) o.wake(); } } wake(); }, { rootMargin: '40px' }) : null;
function wake() { clearTimeout(nap); nap = undefined; if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); }
function tick(now: number) {
  raf = 0; let due = Infinity;
  for (const o of live) if (o.frame(now)) due = Math.min(due, o.gap - (now - o.shownAt));
  if (due === Infinity || document.hidden) return;
  // Every one is calm: sleep until just before the next picture, so the browser is not woken for frames nobody draws.
  if (due > 20) nap = setTimeout(wake, due - 14); else wake();
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { for (const o of live) o.last = 0; wake(); });
subscribeMedia(REDUCED_MOTION_QUERY, () => { calm = mediaMatches(REDUCED_MOTION_QUERY); for (const o of live) o.wake(); wake(); });

function lookOf(v?: Partial<OrbLook> | null): OrbLook {
  const o = v || {}, pick = <T,>(list: readonly T[], x: T | undefined, d: T): T => (x !== undefined && list.includes(x) ? x : d);
  return { color: pick(Object.keys(COLORS) as OrbLook['color'][], o.color, 'blue'), mouth: !!o.mouth, glasses: pick(GLASSES, o.glasses, 'none'), hat: pick(HATS, o.hat, 'none'), headphones: !!o.headphones, bowTie: !!o.bowTie, wear: pick(Object.keys(WEAR) as OrbLook['wear'][], o.wear, 'black') };
}

/** How far shut the eyes are, `s` seconds into a blink: quick to close, slower to open. */
const lidAt = (s: number) => (s < 0 || s > 0.26 ? 1 : 1 - 0.93 * (s < 0.07 ? smooth(0, 0.07, s) : 1 - smooth(0.1, 0.26, s)));

export class Orb {
  canvas: OrbCanvas; ctx: CanvasRenderingContext2D | null; level: (() => number) | null; still: boolean; drift: number;
  _state: OrbState; _dark: boolean; _watched: boolean; _eyes: boolean | null; _look: OrbLook; _aim: OrbAim | null; _shut: boolean; _size = 0;
  /** How much each state is showing, the eyes, the clock, the turn, the time in this state, the voice. */
  w: number[]; ey: number; time: number; turn: number; age: number; lv: number;
  /** Since it was poked. Where its eyes go, are, and the light and the body after them. How open they are, and how closed on purpose. */
  poked: number; tx = 0; ty = 0; gx = 0; gy = 0; lx = 0; ly = 0; lid = 1; closed = 0;
  /** Its own clock, never the same as another's, how long it has lived, and when it blinks and looks next. */
  clock = Math.random() * 97; lived = 0; blinkAt = -9; nextBlink = 0.8 + Math.random() * 1.4; twin = false; nextLook = 0.5 + Math.random() * 0.9;
  last: number; shownAt: number; moved: number; px = 0; visible: boolean; dirty: boolean; asleep = false;
  /** The least time between two pictures now (ms). */
  gap = 15;
  constructor(canvas: OrbCanvas, { size = 64, state = 'resting', dark = false, level = null, still = false, watched = true, eyes = null, look = null, drift = 1 }: OrbOptions = {}) {
    this.canvas = canvas; canvas._orb = this; this.ctx = canvas.getContext('2d');
    this._state = state; this._dark = dark; this.level = level; this.still = still; this.drift = drift; this._watched = watched; this._eyes = eyes; this._look = lookOf(look); this.poked = 9; this.ey = 1;
    this.w = STATES.map((s) => (s === state ? 1 : 0)); this.time = 1.2; this.turn = 0.6; this.age = state === 'done' ? 9 : 0; this.lv = 0; this.last = 0; this.shownAt = 0; this.visible = !seen;
    this._aim = null; this._shut = false; this.dirty = true; this.moved = 0; this.size = size; this.ey = this.sees; live.add(this); seen?.observe(canvas); wake();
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
  /** Where it looks: { x, y }, -1 to 1 each, y down like the page. null: wherever it likes. */
  get aim(): OrbAim | null { return this._aim; } set aim(v: OrbAim | null) { const a = v ? { x: clamp(v.x, -1, 1), y: clamp(v.y, -1, 1) } : null; if (a?.x === this._aim?.x && a?.y === this._aim?.y) return; this._aim = a; this.wake(); }
  /** Its eyes closed, for as long as it is true. */
  get shut(): boolean { return this._shut; } set shut(v: boolean) { if (!!v !== this._shut) { this._shut = !!v; this.wake(); } }
  /** What its person picked: { color, mouth, glasses, hat, headphones, bowTie, wear }. Leave out what they did not. */
  get look(): OrbLook { return this._look; } set look(v: Partial<OrbLook> | null) { this._look = lookOf(v); this.wake(); }
  get dark(): boolean { return this._dark; } set dark(v: boolean) { this._dark = !!v; this.wake(); }
  wake() { this.dirty = true; this.asleep = false; this.moved = 0; wake(); }
  /** Where it looks and when it blinks: never on a beat. */
  live(dt: number) {
    const s = (this.lived += dt), r = Math.random; this.clock += dt;
    if (s >= this.nextBlink) { this.blinkAt = s; this.twin = !this.twin && r() < 0.28; this.nextBlink = s + (this.twin ? 0.3 : 1.5 + 3.9 * r() ** 1.4); }
    const a = this._aim;
    if (a || this._shut) this.lookAt(a && !this._shut ? 0.26 * a.x : 0, a && !this._shut ? -0.24 * a.y : 0, 0.16, 0.5);
    else if (s >= this.nextLook) {
      const home = Math.abs(this.tx) > 0.05 && r() < 0.6;
      if (home) this.lookAt(0, 0, 0.2, 0.9 + 2.2 * r()); else this.lookAt((r() < 0.5 ? -1 : 1) * (0.13 + 0.17 * r()), -0.09 + 0.2 * r(), 0.2, 0.6 + 1.3 * r());
    }
    const quick = 1 - Math.exp(-dt * 21), slow = 1 - Math.exp(-dt * 4);
    this.gx += (this.tx - this.gx) * quick; this.gy += (this.ty - this.gy) * quick; this.lx += (this.gx - this.lx) * slow; this.ly += (this.gy - this.ly) * slow;
    this.lid = lidAt(s - this.blinkAt); this.closed += ((this._shut ? 1 : 0) - this.closed) * (1 - Math.exp(-dt * 14)); if (!this._shut && this.closed < 0.002) this.closed = 0;
  }
  /** Turn its eyes, often with a blink when it is `far`, and leave them there for `stay` seconds. */
  lookAt(x: number, y: number, far: number, stay: number) {
    if (Math.hypot(x - this.tx, y - this.ty) > far && this.lived - this.blinkAt > 0.6 && Math.random() < 0.5) this.blinkAt = this.lived;
    this.tx = x; this.ty = y; this.nextLook = this.lived + stay;
  }
  /** A small hop, for a click on it. */
  poke() { if (this.poked > 0.6) { this.poked = 0; this.wake(); } }
  remove() { live.delete(this); seen?.unobserve(this.canvas); this.canvas._orb = null; }
  /** Draw one frame if one is due. Says whether it wants another. */
  frame(now: number): boolean {
    if (!this.ctx || !this.visible || !this._watched) return false;
    const s = this._state, busy = s === 'working' || s === 'listening' || s === 'speaking', small = this._size <= 32;
    // Full pace while it works, talks or changes. Only alive: 30 a second, and 20 when it is small.
    const calmNow = !busy && this.poked > 1 && this.moved > (SETTLE_S[s] ?? 1);
    this.gap = calmNow ? (small ? 48 : 31) : small ? 31 : 15; if (now - this.shownAt < this.gap) return true;
    if (this.still || calm) { if (this.dirty) this.pose(); return false; }
    if (this.asleep) return false;
    const dt = this.last ? Math.min(0.06, (now - this.last) / 1000) : 0.016; this.last = this.shownAt = now; this.moved += dt;
    this.step(dt); this.paint(); this.dirty = false;
    // It stopped: the picture settles, and then costs nothing.
    if ((s === 'failed' || s === 'paused') && this.moved > 1.6) { this.last = 0; this.asleep = true; return false; }
    return true;
  }
  step(dt: number) {
    const target = I[this._state], k = 1 - Math.exp(-dt * 8.5); let sum = 0;
    for (let i = 0; i < 8; i++) { this.w[i] += ((i === target ? 1 : 0) - this.w[i]) * k; if (this.w[i] < 0.0015) this.w[i] = 0; sum += this.w[i]; }
    for (let i = 0; i < 8; i++) this.w[i] /= sum;
    let v = 0; STATES.forEach((s, i) => { v += this.w[i] * SPEED[s]; });
    this.ey += (this.sees - this.ey) * k; if (Math.abs(this.sees - this.ey) < 0.01) this.ey = this.sees;
    this.time += dt; this.turn += v * dt; this.age += dt; this.poked += dt; this.live(dt);
    const want = this._state === 'listening' || this._state === 'speaking' ? clamp(this.level ? this.level() : 0) : 0;
    this.lv += (want - this.lv) * (1 - Math.exp(-dt * (want > this.lv ? 22 : 9)));
  }
  /** The state as one still picture. */
  pose(t = POSE[this._state]) {
    this.w = STATES.map((s) => (s === this._state ? 1 : 0)); this.time = t + 1; this.turn = t * 1.7; this.age = this.poked = 9; this.lv = this._state === 'listening' || this._state === 'speaking' ? 0.62 : 0; this.ey = this.sees; this.closed = this._shut ? 1 : 0; this.moved = 0; this.paint(true); this.dirty = false;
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
    const paint = COLORS[this._look.color], theme = this._dark ? paint.dark : paint.light, v3 = (k: string, h: string) => { const [r, gr, b] = rgb(h); g.uniform3f(at(k), r, gr, b); };
    v3('uDeep', paint.deep); v3('uPale', paint.pale); v3('uSky', paint.sky); v3('uMain', theme.main); v3('uGlow', theme.glow); f('uInk', paint.ink ? 1 : 0); f('uRim', theme.rim); f('uGrey', theme.grey);
    f('uDark', this._dark ? 1 : 0); f('uTiny', tiny); f('uTime', this.time); f('uLevel', this.lv);
    ['uRest', 'uWork', 'uHear', 'uTalk', 'uNeed', 'uDone', 'uFail', 'uNap'].forEach((k, i) => f(k, w[i]));
    // Needs you: three slow rings, one every three seconds, and then it waits quietly. Done: one ring.
    const beat = this.age / 3.2, on = w[I.needs] * (beat < 3 ? 1 : 0), ph = beat % 1, once = clamp((this.age - 0.35) / 1.1);
    f('uSwell', on > 0.01 ? smooth(0, 0.6, ph) : 1 - (1 - once) ** 3); f('uSwellOn', held ? 0 : on > 0.01 ? on * smooth(0.0, 0.08, ph) * (1 - smooth(0.12, 0.6, ph)) : w[I.done] * (once > 0 ? 1 - once : 0) * 0.9);
    const at0 = feed(g, at, { w, look: this._look, poked: this.poked, time: this.time, turn: this.turn, age: this.age, level: this.lv, tiny, still: held, eyes: this.ey, closed: this.closed, clock: held ? 3 : this.clock, drift: held ? 0 : this.drift, gx: held ? 0.26 * (this._aim?.x ?? 0) : this.gx, gy: held ? -0.24 * (this._aim?.y ?? 0) : this.gy, lx: held ? 0 : this.lx, ly: held ? 0 : this.ly, lid: held ? 1 : this.lid });
    g.drawArrays(g.TRIANGLES, 0, 3);
    this.ctx.clearRect(0, 0, n, n); this.ctx.drawImage(sheet, 0, sheet.height - n, n, n, 0, 0, n, n);
    if (this.ey > 0.02) wearing(this.ctx, n, at0, this._look, this._dark, this.ey, w[I.failed] + w[I.paused]);
  }
  /** No WebGL: the plain dot it has always been. */
  flat() { const n = this.px, c = this.ctx; if (!c) return; c.clearRect(0, 0, n, n); const paint = COLORS[this._look.color]; c.fillStyle = (this._dark ? paint.dark : paint.light).main; c.globalAlpha = this._state === 'paused' || this._state === 'failed' ? 0.45 : 1; c.beginPath(); c.arc(n / 2, n / 2, n / 2 / PAD, 0, TAU); c.fill(); c.globalAlpha = 1; }
}
