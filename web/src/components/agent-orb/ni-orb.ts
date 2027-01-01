/*
 * The Native Intelligence orb, Aurora: the agent, as a drop of liquid with a pair of eyes and sheets of color
 * folding through it. White until its person picks another color.
 *
 *   const orb = new Orb(canvas, { size: 64, state: 'resting', dark: false });
 *   orb.state = 'working';            // it moves from one state to the next by itself
 *   orb.level = () => micLevel;       // 0 to 1, read each frame while listening or speaking
 *   orb.look = { color: 'violet', hat: 'beret', wear: 'teal' };   // what its person picked; wear is the hat's color
 *   orb.dark = true;  orb.size = 20;  orb.watched = false;  orb.poke();  orb.remove();
 *   orb.aim = { x: 0.4, y: -0.8 };   // look that way, -1 to 1 each; null lets it look where it likes
 *   orb.shut = true;                 // keep its eyes closed
 *   saver(true);                     // Low Power Mode, for every orb on the page
 *
 * It has eyes from 14 px and a hat from 28. Smaller than 14 it is the plain drop, in its color. orb.eyes overrides the eyes.
 *
 * It is alive wherever it shows: it blinks at uneven times, looks around, breathes, and light moves inside it.
 * Paused, it sleeps: it still breathes. Only failed holds still, once it is drawn: it means that it stopped.
 *
 * The canvas is PAD times the orb, for the light around it, and pulls itself back with a margin: give it a box of
 * `size` and do not clip it.
 *
 * Every orb on a page shares ONE WebGL context and ONE frame loop, and is copied into its own small canvas. It uses
 * every pixel a screen has, up to three a point, and the wider colors where the screen has them. It draws 60 pictures
 * a second while it works, listens, talks, changes, blinks or looks, and 30 at rest; at 32 px or smaller 30 and 20;
 * asleep 16, or 10 when small. An orb off screen, in a hidden tab, not watched, or settled in failed draws nothing.
 * With Reduce Motion each state is one still picture. With no WebGL, or if the drawing program will not start, it is
 * a plain dot in its color (orbDraws() says so beforehand).
 *
 * The drawing is the design's own code (the master design file, "The agent's orb"),
 * with types added and its media query read through @/lib/media-query. Safe to import
 * on a server.
 */
import { mediaMatches, REDUCED_MOTION_QUERY, subscribeMedia } from '@/lib/media-query'

export const STATES = ['resting', 'working', 'listening', 'speaking', 'needs', 'done', 'failed', 'paused'] as const;
export type OrbState = (typeof STATES)[number];
/** What a person picked for it. */
export interface OrbLook { color: keyof typeof COLORS; hat: (typeof HATS)[number]; wear: keyof typeof WEAR }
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
interface Frame { w: number[]; hat: number; mini: number; size: number; look: OrbLook; poked: number; time: number; turn: number; age: number; level: number; tiny: number; still: boolean; eyes: number; gx: number; gy: number; lx: number; ly: number; lid: number; closed: number; clock: number; drift: number }
const I = Object.fromEntries(STATES.map((s, i) => [s, i])) as Record<OrbState, number>;
/** The canvas is this much wider than the orb, for the light around it. */
export const PAD = 1.6;
/**
 * Its colors. White until its person picks another. `all` is every color at once. Show a swatch in `main`: the orb matches it.
 * `ink`: its face is dark, since white would not show. `rim`: a darker edge, for light colors on a light page.
 */
export const COLORS = {
  white: { name: 'White', deep: '#6f6be8', pale: '#f3f1ff', sky: '#ffffff', ink: 1, light: { main: '#f4f2fa', rim: 1, grey: 0.62 }, dark: { main: '#f4f2fa', rim: 0.12, grey: 0.36 } },
  all: { name: 'All colors', deep: '#0f2eb3', pale: '#85c9ff', sky: '#dff2ff', ink: 0, light: { main: '#2563eb', rim: 0, grey: 1.2 }, dark: { main: '#3073ff', rim: 0, grey: 0.74 } },
  blue: { name: 'Blue', deep: '#0f2eb3', pale: '#85c9ff', sky: '#dff2ff', ink: 0, light: { main: '#2563eb', rim: 0, grey: 1.2 }, dark: { main: '#3073ff', rim: 0, grey: 0.74 } },
  orange: { name: 'Orange', deep: '#b00000', pale: '#ffbb87', sky: '#fccdbf', ink: 0, light: { main: '#e4570f', rim: 0.26, grey: 0.92 }, dark: { main: '#e4570f', rim: 0.02, grey: 0.57 } },
  coral: { name: 'Coral', deep: '#b82a45', pale: '#ffc5b8', sky: '#ffe5e3', ink: 1, light: { main: '#f0707f', rim: 0.51, grey: 0.77 }, dark: { main: '#f0707f', rim: 0.05, grey: 0.47 } },
  peach: { name: 'Peach', deep: '#b5643d', pale: '#ffddb8', sky: '#fff3e5', ink: 1, light: { main: '#f0ab78', rim: 0.87, grey: 0.58 }, dark: { main: '#f0ab78', rim: 0.1, grey: 0.36 } },
  gold: { name: 'Gold', deep: '#a79138', pale: '#fdf1c4', sky: '#fef9e3', ink: 1, light: { main: '#efdb8e', rim: 1, grey: 0.46 }, dark: { main: '#efdb8e', rim: 0.15, grey: 0.29 } },
  lime: { name: 'Lime', deep: '#589800', pale: '#cff7b0', sky: '#ecffdd', ink: 1, light: { main: '#a5da58', rim: 0.98, grey: 0.52 }, dark: { main: '#a5da58', rim: 0.11, grey: 0.32 } },
  green: { name: 'Green', deep: '#008242', pale: '#a3edbc', sky: '#d9fde4', ink: 1, light: { main: '#22c072', rim: 0.55, grey: 0.67 }, dark: { main: '#22c072', rim: 0.06, grey: 0.41 } },
  turquoise: { name: 'Turquoise', deep: '#008e85', pale: '#a4f4eb', sky: '#dbfffd', ink: 1, light: { main: '#1ed3c6', rim: 0.82, grey: 0.57 }, dark: { main: '#1ed3c6', rim: 0.09, grey: 0.35 } },
  sky: { name: 'Sky blue', deep: '#0084bb', pale: '#a9ecff', sky: '#defeff', ink: 1, light: { main: '#41c4ff', rim: 0.79, grey: 0.59 }, dark: { main: '#41c4ff', rim: 0.09, grey: 0.37 } },
  violet: { name: 'Violet', deep: '#7200c1', pale: '#c6c4ff', sky: '#d5c9fa', ink: 0, light: { main: '#9259fb', rim: 0.17, grey: 1.01 }, dark: { main: '#9259fb', rim: 0.01, grey: 0.62 } },
  magenta: { name: 'Magenta', deep: '#8c02bb', pale: '#ffaeff', sky: '#f8cfff', ink: 0, light: { main: '#d43af5', rim: 0.33, grey: 0.92 }, dark: { main: '#d43af5', rim: 0.03, grey: 0.57 } },
  pink: { name: 'Pink', deep: '#b0469f', pale: '#ffcafa', sky: '#ffefff', ink: 1, light: { main: '#ee8bdb', rim: 0.76, grey: 0.64 }, dark: { main: '#ee8bdb', rim: 0.08, grey: 0.4 } },
  slate: { name: 'Slate', deep: '#5c6e8d', pale: '#d0dbee', sky: '#f1f6ff', ink: 1, light: { main: '#95a6c4', rim: 0.59, grey: 0.69 }, dark: { main: '#95a6c4', rim: 0.06, grey: 0.42 } },
};
/** Its hats. To take one out, delete its name here and its drawing in wearing(): whoever had it has no hat. */
export const HATS = ['none', 'beret', 'beanie'] as const;
/** The colors of the hats. */
export const WEAR = { black: '#27272b', teal: '#58c0a8', sky: '#41c4ff', violet: '#9a62ff', coral: '#eb7575', gold: '#efdb8e', white: '#f4f2fa' };
const TAU = Math.PI * 2;
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const HEAD = `precision highp float;
uniform vec2 uRes; uniform float uDark, uTiny;
/* how much each state is showing, 0 to 1 */
uniform float uRest, uWork, uHear, uTalk, uNeed, uDone, uFail, uNap;
uniform float uLevel, uSwell, uSwellOn, uClock, uOwn, uWhite; uniform vec3 uC[5]; uniform vec3 uB[4]; uniform vec2 uSquash;
/* its color: where light enters, the body, where light leaves, the soft light on top; eyes dark or white, edge line, grey */
uniform vec3 uDeep, uMain, uPale, uSky; uniform float uInk, uRim, uGrey;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
vec3 srgb(vec3 c){return pow(clamp(c,0.,1.),vec3(1./2.2));}
/* its hues, one after the other and round again */
vec3 pal(float x){
  x=fract(x)*5.; float k=smoothstep(.12,.88,fract(x)); vec3 a,b;
  if(x<1.){a=uC[0];b=uC[1];}else if(x<2.){a=uC[1];b=uC[2];}else if(x<3.){a=uC[2];b=uC[3];}else if(x<4.){a=uC[3];b=uC[4];}else{a=uC[4];b=uC[0];}
  return mix(a,b,k);
}
/* the light around it, in the hue of the side it leaves from */
vec4 around(vec2 p,float d,float px,float strength){
  float square=max(abs(p.x),abs(p.y)); if(d>.72||square>1.59) return vec4(0.);
  float an=atan(p.y,p.x)/6.2832, t=uClock, dd=max(d,0.), edge=smoothstep(.72,.38,d);
  vec3 c=pal(an+t*.07+dd*.25);
  float a=exp(-dd*mix(5.2,3.9,uDark))*strength*mix(.62,.66,uDark);
  edge*=smoothstep(1.59,1.20,square);
  a*=edge;
  /* its voice goes out in waves of color */
  if(uTalk>.01){ float wave=pow(.5+.5*sin(d*26.-t*11.),3.)*exp(-dd*3.2)*uTalk*uLevel*smoothstep(.02,.09,d);
  c=mix(c,pal(d*1.4-t*.45),wave); a=max(a,wave*.9*edge); }
  /* one ring, when it wants something or is done */
  if(uSwellOn>.01){ float ring=smoothstep(.040+px,.0,abs(d-uSwell*.55))*uSwellOn*smoothstep(1.59,1.40,square);
  c=mix(c,pal(an*2.+uSwell),ring); a=max(a,ring*.85); }
  c=srgb(c); return vec4(c*a,a);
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
uniform vec4 uLife; /* how alive, its own clock, where the light has moved to x, y */
uniform vec3 uZ; uniform vec4 uRip; uniform vec3 uAmber; uniform float uK, uK2, uFront;
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map0(vec3 q){ return length(vec3((q.xy-uB[0].xy)/uSquash,q.z))-uB[0].z; }
float map(vec3 q){
  vec3 s=vec3((q.xy-uB[0].xy)/uSquash,q.z); float l=length(s), g=9.;
  if(uB[1].z>.01) g=length(q-vec3(uB[1].xy,uZ.x))-uB[1].z;
  if(uB[2].z>.01) g=smin(g,length(q-vec3(uB[2].xy,uZ.y))-uB[2].z,uK2);
  if(uB[3].z>.01) g=smin(g,length(q-vec3(uB[3].xy,uZ.z))-uB[3].z,uK2);
  float sq=min(uSquash.x,uSquash.y), far=(l-uB[0].z*1.12)*sq;
  if(far>.22) return min(far,g); /* well clear of it: no need to work out its ripples */
  vec3 u=s/max(l,1e-4);
  float e=uRip.x*(sin(u.x*2.6+uRip.y)*sin(u.y*2.9-uRip.y*.8)+.6*sin(u.y*4.1+uRip.y*1.3)*sin(u.z*3.4+uRip.y))
         +uRip.z*sin(9.5*(1.-u.z)+uRip.w*-1.)*.5*smoothstep(-.3,.4,u.z);
  e+=uLife.x*(.010*sin(u.x*2.1+u.y*1.7+uLife.y*.9)+.009*sin(u.y*3.1-u.x*1.4-uLife.y*1.23)+.005*sin(u.x*4.7-u.z*2.+uLife.y*1.7));
  float d=(l-uB[0].z*(1.+e))*sq;
  return smin(d,g,uK);
}
/* the same outline seen flat: enough for the glow, and it says where there is anything to look for */
float flat2(vec2 p){
  vec2 s=(p-uB[0].xy)/uSquash; float l=length(s), an=atan(s.y,s.x);
  float e=uLife.x*(.012*sin(an*2.+uLife.y*.9)+.009*sin(an*3.-uLife.y*1.23)), d=(l-uB[0].z*(1.+e))*min(uSquash.x,uSquash.y), g=9.;
  if(uB[1].z>.01) g=length(p-uB[1].xy)-uB[1].z;
  if(uB[2].z>.01) g=smin(g,length(p-uB[2].xy)-uB[2].z,uK2);
  if(uB[3].z>.01) g=smin(g,length(p-uB[3].xy)-uB[3].z,uK2);
  return smin(d,g,uK);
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
/* slow currents of light inside it: bright where they cross, 0 to 1 */
float flow(vec3 q,float t){
  q.xy+=.34*vec2(sin(q.y*2.3+t*.62),cos(q.x*2.1-t*.51)); q.xy+=.2*vec2(cos(q.y*4.1-t*.83+q.z*2.),sin(q.x*3.7+t*.71));
  float a=.5+.5*sin(q.x*3.4+q.y*2.3+t*.5), b=.5+.5*sin(q.y*3.9-q.x*1.9-t*.42+1.7);
  return clamp(a*a*a*.75+b*b*b*b*.65,0.,1.);
}
vec4 orb(vec2 p,float px){
  float d=9., nearest=9., out2=flat2(p); vec3 q=vec3(p,uFront), hit=q;
  if(out2<.07){ for(int i=0;i<STEPS;i++){ d=map(q); if(d<nearest){ nearest=d; hit=q; } if(d<px*.12||q.z<-.5) break; q.z-=d*.92; } }
  q=hit; /* at the edge, the closest the ray came */
  float asleep=max(uNap,uFail);
  float body=smoothstep(px*1.25,px*.16,nearest);
  vec4 o=vec4(0.);
  if(body>.001){
    vec2 e=vec2(1.,-1.)*(.003+px*.4);
    vec3 n=normalize(e.xyy*map(q+e.xyy)+e.yyx*map(q+e.yyx)+e.yxy*map(q+e.yxy)+e.xxx*map(q+e.xxx));
    n.z=max(n.z,.0);
    float t=uClock, z=clamp(n.z,0.,1.), rim=pow(1.-z,2.2);
    vec3 at=vec3((q.xy-uB[0].xy)/uB[0].z,q.z), into=refract(vec3(0.,0.,-1.),n,.72), deep=lin(uDeep), blue=lin(uMain), pale=mix(lin(uPale),lin(uMain)*1.12,uOwn*.72), c;
    float lit=clamp(dot(n,normalize(vec3(.34+uLife.z*.9,-.80,.42+uLife.w*.4))),0.,1.), shade=smoothstep(-.9,.75,-n.y*.45+n.z*.85);
    float near=flow(at+into*.45,t*1.5), 
#ifdef SMALL
      far=.3;
#else
      far=flow(at*1.2+into*1.1+vec3(2.7,1.3,0.),t*1.1);
#endif
    /* Aurora: sheets of color that fold through each other */
    vec2 v=at.xy*.9+into.xy*.55; float s=t*.42;
    v+=.42*vec2(sin(v.y*2.1+s*1.3),cos(v.x*1.9-s*1.1)); v+=.24*vec2(sin(v.y*3.7-s*1.7+1.),cos(v.x*3.3+s*1.9));
    float h=v.y*.27+v.x*.15+.10*sin(v.x*2.3-s*2.)+.13*sin(s*.9)+.07*sin(s*2.1+2.);
    c=pal(h+.27); vec3 c2=pal(h+.47+.14*far);
    float fold=smoothstep(-.25,.85,sin(v.x*2.6+v.y*1.7+s*2.2)); c=mix(c,c2,fold*.72);
    c=mix(c,blue,uOwn*mix(.72,.85-.07*uDark,uWhite));
    /* white keeps its shadows in color, or it would look grey */
    c*=mix(vec3(.52+mix(.62,.50,uOwn)*shade),mix(mix(vec3(.60,.60,.98),pal(h+.1),.30),vec3(1.03),smoothstep(.05,.95,shade)),uWhite); c+=mix(pal(h+.14)*.70,blue*.30,uOwn)*pow(lit,1.9); c+=mix(pale,c2,.55)*pow(near,1.6)*.34*z*(1.-uOwn*.7);
    c=mix(c,pal(h+.5)*.95,rim*mix(mix(.62,.40,uOwn),.62-.17*uDark,uWhite));
    /* what comes off it has a hue of its own */
    for(int i=1;i<4;i++){ if(uB[i].z>.01){ float zi=i==1?uZ.x:i==2?uZ.y:uZ.z, own=smoothstep(.16,.0,length(q-vec3(uB[i].xy,zi))-uB[i].z)*smoothstep(-.02,.22,map0(q));
      vec3 k=pal(float(i)*.2+.32+t*.05), kk=mix(k*(.72+.50*shade)+k*pow(lit,2.)*.5,uAmber*(.80+.26*shade)+vec3(1.,.9,.7)*pow(lit,3.)*.30,uNeed); c=mix(c,kk,own*mix(.92,1.,uNeed)*(1.-asleep)); } }
    float bare=uNeed*smoothstep(.10,.0,length(q-vec3(uB[1].xy,uZ.x))-uB[1].z);
    c=mix(c,mix(deep*.34,mix(deep,pal(h+.55),.35)*.62,uWhite),pow(1.-z,mix(2.,2.6-1.1*uTiny,uWhite))*uRim*mix(.7,.85,uWhite)*(1.-bare)); /* a light color on a light page needs an edge */
    /* a soft window overhead, and a small light low on the other side */
    float box=smoothstep(.36,.20,length(vec2(n.x+.36-uLife.z,(n.y-.56-uLife.w)*1.25))), sky=smoothstep(.35,.98,reflect(vec3(0.,0.,-1.),n).y);
    c+=uSky*sky*.10; c=mix(c,vec3(1.),box*.86*(1.-uTiny*.35)*(1.-asleep*.6));
#ifndef SMALL
    c+=uSky*.24*(1.-asleep)*(1.-uTiny)*smoothstep(.20,.04,length(vec2((n.x-.52+uLife.z*.8)*.8,n.y+.60-uLife.w)));
#endif
    float grey=dot(c,vec3(.25,.6,.15));
    c=mix(c,mix(vec3(grey)*vec3(.86,.97,1.2),c,.30)*uGrey,uFail*.9);
    c=mix(c,mix(vec3(grey),c,.72)*mix(.62,.52,uDark)+lin(vec3(.10,.10,.32))*.55,uNap*.85);
    if(uEyes>.01){
      vec2 f=(p-uB[0].xy)/uSquash/uB[0].z;
      float ex=px/uB[0].z, l=min(eye(f,-1.),eye(f,1.));
      float ink=uInk, white=1.-ink;
      c=mix(c,deep*.8,exp(-max(l,0.)*13.)*.34*uEyes*white*(1.-asleep*.6)*(1.-uTiny*.5));
      c+=pale*exp(-max(l,0.)*26.)*.42*uEyes*white*(1.-asleep);
      vec3 on=mix(mix(vec3(1.),lin(vec3(.86,.91,1.)),asleep),lin(vec3(.09,.085,.12)),ink);
      c=mix(c,on,smoothstep(ex,-ex,l)*uEyes);
    }
    o=vec4(srgb(c)*body,body);
  }
  if(o.a>.996) return o;
  return over(o,around(p,mix(out2,min(out2,nearest),step(nearest,1.)),px,(1.-asleep*.72)*(.80+.35*uTiny*uWhite*(1.-uDark)+.25*uWork+.2*uNeed+.45*uLevel*(uHear+uTalk))));
}` + TAIL;

/**
 * The drop's eyes in each state: gaze x, gaze y, half width, half height, tilt, bend.
 * They sit on the main ball and are sized by it, so they shrink when it does.
 */
const EYE: Record<OrbState, (o: Frame) => number[]> = {
  resting(o) { return [o.gx, 0.05 + o.gy, 0.09, 0.205 * o.lid, 0, 0]; },
  /* it watches the smaller drops go round */
  working(o) { return [0.24 * Math.cos(o.turn), 0.10 - 0.12 * Math.sin(o.turn), 0.12, 0.235 * o.lid, 0, 0]; },
  listening(o) { return [0.6 * o.gx, 0.13 + 0.5 * o.gy, 0.1, (0.225 + 0.07 * o.level) * o.lid, 0.13, 0]; },
  speaking(o) { return [0.05 * Math.sin(o.time * 1.3) + 0.6 * o.gx, 0.07 + 0.6 * o.gy, 0.11, (0.15 + 0.05 * (1 - o.level)) * o.lid, 0, 0.045 * o.lid]; },
  needs(o) { const a = asks(o); return [0.45 * o.gx + 0.10 * a.beat, 0.06 + 0.4 * o.gy + 0.05 * a.beat, 0.115, 0.235 * o.lid, 0, 0]; },
  /* it smiles, and then its eyes open again */
  done(o) { const k = !o.still ? smooth(SMILE_S, SMILE_S + 0.3, o.age) : 0, e = [0.5 * o.gx * (1 - k), 0.06, 0.155, 0.045, 0, 0.13]; return k ? EYE.resting(o).map((v, i) => mix(e[i], v, k)) : e; },
  failed() { return [0.03, -0.06, 0.18, 0.062, 0.42, 0]; },
  paused() { return [0, -0.04, 0.17, 0.048, 0, -0.10]; },
};
/** How long the smile stays. */
const SMILE_S = 1.7;
/** Below this size, in px, the eyes are left off and it is the plain drop. The app uses nothing smaller than 14. */
export const EYES_FROM = 14;
/** Below this size its hat is left off: it would be a speck. */
export const HAT_FROM = 28;
/**
 * Eyes on a small one (under 28 px) are drawn to a size in points, not in proportion, or they would be specks: open eyes at least
 * this wide and tall, closed or smiling ones this wide and thick, and this much room between the two.
 */
const SMALL_EYE = { wide: 2.2, tall: 4.2, arc: 3.2, thick: 1.5, apart: 2.0 };
function smallEyes(e: number[], spread: number, scale: number, r: number, k: number, open: number) {
  // e: gaze x, y, half width, half height; r: the ball in points; k: how small, 0 to 1. Gives the same back in the ball's own measure.
  const w0 = e[2] * scale * r, h0 = e[3] * scale * r, S = SMALL_EYE;
  const w = Math.max(w0, mix(S.arc, S.wide, open) / 2), h = Math.max(h0, mix(S.thick, Math.min(S.tall, r * 0.95), open) / 2);
  const sp = Math.max(spread * r, w + S.apart / 2), room = r * 0.80 - sp - w, gx = Math.sign(e[0]) * Math.min(Math.abs(e[0]) * r * 1.25, Math.max(0.35, room + 0.5));
  return { w: mix(w0, w, k) / r, h: mix(h0, h, k) / r, spread: mix(spread, sp / r, k), x: mix(e[0], gx / r, k) };
}
/** How fast things go round in each state. */
const SPEED: Record<OrbState, number> = { resting: 0.5, working: 3.1, listening: 1.4, speaking: 1, needs: 0.4, done: 0.5, failed: 0, paused: 0 };
/** Needs you: a small amber dot beside it. The dot jumps twice and rests, every 2.8 s, and less after a while; the eyes follow it a little. */
function asks(o: Frame) {
  let h = 0, g = 0;
  if (!o.still) {
    const u = (o.age + 0.1) % 2.8, hop = (s: number, d: number) => (u > s && u < s + d ? Math.sin((Math.PI * (u - s)) / d) : 0), calm = mix(1, 0.5, smooth(9, 14, o.age));
    h = calm * (hop(0.1, 0.34) + 0.75 * hop(0.5, 0.32)); g = calm * (hop(0.16, 0.34) + 0.75 * hop(0.56, 0.32));
  }
  // At the top right; with a hat on, beside the ball instead. It's bigger on a small one, or nobody would see it.
  const hat = o.hat && o.look.hat !== 'none', a = hat ? 0.16 : 0.70, x = hat ? -0.17 : -0.15, y = hat ? 0 : -0.15, r = 0.79 - 0.05 * o.tiny;
  const size = 0.33 + 0.08 * o.tiny, far = r + size + 0.055 + 0.045 * o.tiny + 0.03 * h;
  return { ball: [x, y, r], dot: [x + far * Math.cos(a), y + far * Math.sin(a) + 0.10 * h, size + 0.045 * h], beat: g, dip: 0.025 * g * (1 - o.tiny) };
}
/** The dot's amber, in linear light: the same on light and dark pages. */
const AMBER = [0.93, 0.27, 0.0] as const;
/** Where the liquid and the eyes are, worked out from how much each state is showing. */
function feed(gl: WebGLRenderingContext, at: Drop['at'], o: Frame) {
  const w = o.w, W = (k: OrbState) => w[I[k]], b = new Float32Array(12), t = o.time, a = o.turn, jump = (age: number) => Math.exp(-age * 3.2) * Math.sin(age * 11), hop = jump(o.age) * W('done') + jump(o.poked);
  // With a hat on, it makes room above, and needs you puts its dot beside the ball.
  const hat = o.hat * (o.look.hat !== 'none' ? 1 : 0), room = 1 - 0.13 * hat;
  const bob = o.still ? 0 : 0.05 * Math.sin(t * 2.2);
  const nap = W('paused'), Z = [0, 0, 0], c0 = o.clock, ask = asks(o);
  // the ball
  b[0] = -0.4 * W('failed') + 0.06 * W('working') * Math.cos(a * 0.7); b[1] = 0.06 * W('working') * Math.sin(a * 0.9) - 0.08 * nap - 0.08 * W('failed');
  b[2] = 0.95 * W('resting') + (0.61 + 0.07 * o.mini) * W('working') + 0.86 * W('listening') + (0.76 + 0.12 * o.level) * W('speaking') + 0.95 * W('done') + (0.56 + 0.12 * o.mini) * W('failed') + 0.86 * nap;
  // Working: three drops go round it, behind and in front, and touch it as they pass.
  for (let i = 0; i < 3; i++) {
    const g = a * 1.05 + i * 2.094, rot = [-0.55, 0.10, 0.70][i], X = 1.06 * Math.cos(g), Y = -0.36 * Math.sin(g), wk = W('working');
    b[3 + i * 3] = wk * (X * Math.cos(rot) - Y * Math.sin(rot)); b[4 + i * 3] = wk * (X * Math.sin(rot) + Y * Math.cos(rot)); b[5 + i * 3] = wk * [0.25, 0.21, 0.175][i]; Z[i] = wk * 0.78 * Math.sin(g);
  }
  // Needs you: the ball makes room for its dot.
  const need = W('needs'); for (let j = 0; j < 3; j++) { b[j] += need * ask.ball[j]; b[3 + j] += need * ask.dot[j]; }
  // Asleep: a small bubble goes up now and then.
  const u = (c0 * 0.21) % 1; b[3] += nap * (0.52 + 0.13 * Math.sin(u * 7)); b[4] += nap * (0.42 + 0.72 * u); b[5] += nap * (o.still ? 0 : 0.135 * Math.sin(Math.PI * u) ** 0.8);
  b[6] += (0.55 + 0.11 * o.mini) * W('failed'); b[7] -= 0.02 * W('failed'); b[8] += 0.33 * W('failed');
  for (let i = 0; i < 12; i++) b[i] *= room; for (const i of [1, 4, 7, 10]) b[i] -= 0.1 * hat;
  // It breathes, drifts a little and leans the way it looks. Nothing here moves while it is off or has failed.
  // A small one breathes deeper, or nobody could tell. A still picture is not caught mid-breath: it is round.
  const up = 1 - 0.55 * nap - 0.7 * W('failed'), c = o.clock, calmer = 1 - 0.6 * W('working'), breath = o.still ? 0 : mix(Math.sin(c * 1.75) * 0.7 + Math.sin(c * 1.03 + 1) * 0.3, Math.sin(c * 1.05) * 1.5, nap), deeper = 1 + 1.6 * o.tiny;
  b[0] += up * calmer * (o.drift * (0.03 * Math.sin(c * 0.61) + 0.014 * Math.sin(c * 1.13 + 2)) + 0.16 * o.lx); b[1] += up * calmer * (o.drift * (0.03 * Math.sin(c * 0.79 + 1.1) + 0.01 * Math.sin(c * 1.37)) + 0.12 * o.ly);
  b[2] *= 1 - 0.035 * up * calmer * o.drift + 0.012 * up * breath * deeper;
  const swell = (1 - 0.8 * need * o.tiny) * 0.034 * up * calmer * breath * deeper, dip = 0.022 * up * (1 - o.lid);
  const talk = W('speaking') * (o.level - 0.35);
  const squash = [1 + 0.16 * hop + 0.05 * nap - swell + dip - 0.10 * talk - need * ask.dip, 1 - 0.18 * hop - 0.06 * nap + swell - dip + 0.12 * talk + need * ask.dip];
  gl.uniform1f(at('uClock'), c); gl.uniform1f(at('uFront'), Math.max(b[2] * 1.12, Z[0] + b[5], Z[1] + b[8], Z[2] + b[11], b[8]) + 0.02); gl.uniform3f(at('uZ'), Z[0], Z[1], Z[2]); gl.uniform1f(at('uK2'), 0.05); gl.uniform3f(at('uAmber'), ...AMBER);
  gl.uniform4f(at('uLife'), 1, c, up * (0.09 * Math.sin(c * 0.47) - 0.35 * o.lx), up * (0.05 * Math.sin(c * 0.39 + 1.7) - 0.3 * o.ly));
  gl.uniform3fv(at('uB'), b);
  const v = o.level * (W('listening'));
  gl.uniform4f(at('uRip'), 0.017 * W('resting') + 0.02 * W('working') + 0.035 * W('listening') + 0.03 * W('speaking'), t * 1.1, 0.13 * v + 0.05 * o.level * W('speaking'), t * 8);
  gl.uniform2f(at('uSquash'), squash[0], squash[1]);
  gl.uniform1f(at('uK'), 0.18 * W('working') + 0.1 - 0.088 * need);
  gl.uniform1f(at('uEyes'), o.eyes);
  if (o.eyes) {
    const e = [0, 0, 0, 0, 0, 0]; STATES.forEach((s, i) => { if (w[i] > 0.001) EYE[s](o).forEach((v, k) => { e[k] += v * w[i]; }); });
    if (o.closed) { e[2] = mix(e[2], 0.17, o.closed); e[3] = mix(e[3], 0.045, o.closed); e[5] = mix(e[5], -0.05, o.closed); }
    // Halfway between two states it blinks, so the eyes change shape while they are shut.
    const shut = o.still ? 1 : 1 - 0.75 * smooth(0.25, 0.5, 1 - Math.max(...w));
    const spread = 0.33 + 0.05 * o.tiny + 0.08 * W('needs') + 0.05 * W('done') + 0.07 * W('working') + 0.05 * W('failed'), scale = 1 + 0.35 * o.tiny + 0.3 * W('working');
    if (o.mini > 0) {
      // Shut, smiling or lowered eyes are lines; every other state has open ones. A blink closes them to a line and no thinner.
      const smile = W('done') * (o.still ? 1 : 1 - smooth(SMILE_S, SMILE_S + 0.3, o.age)), line = clamp(Math.max(smile, W('failed'), nap, o.closed));
      const lid = o.still ? 1 : o.lid, m = smallEyes([e[0], e[1], e[2], line > 0.5 ? e[3] : e[3] / Math.max(lid, 0.05)], spread, scale, b[2] * o.size / 2, o.mini, 1 - line);
      const h = line > 0.5 ? m.h : Math.max(m.h * lid * shut, 0.55 / (b[2] * o.size / 2));
      gl.uniform4f(at('uEye'), m.x, e[1], m.w, h); gl.uniform4f(at('uEye2'), e[4], e[5] * mix(1, 1.9, o.mini * line), m.spread, 1);
    } else { gl.uniform4f(at('uEye'), e[0], e[1], e[2], e[3] * shut); gl.uniform4f(at('uEye2'), e[4], e[5], spread, scale); }
  }
  return { x: b[0], y: b[1], r: b[2], sx: squash[0], sy: squash[1], lean: -0.16 * W('failed') + 0.1 * W('paused') + 0.08 * Math.sin(o.turn) * W('working') };
}

/**
 * What it wears, drawn over the liquid: `at` is the main ball, and one unit is its radius.
 * Hats sit on the ball and tip with it. Each piece is lighter at the top, like the drop.
 */
function wearing(c: CanvasRenderingContext2D, n: number, at: ReturnType<typeof feed>, look: OrbLook, dark: boolean, show: number, asleep: number) {
  const { hat } = look; if (hat === 'none') return;
  const u = n / 2 / PAD, [r, g, b] = rgb(WEAR[look.wear]), tone = (k: number) => `rgb(${[r, g, b].map((v) => Math.round(255 * (k > 0 ? mix(v, 1, k) : v * (1 + k)))).join()})`;
  const light = 0.3 * r + 0.6 * g + 0.1 * b > 0.6, fill = (y0: number, y1: number) => { const f = c.createLinearGradient(0, y0, 0, y1); f.addColorStop(0, tone(light ? 0.35 : 0.24)); f.addColorStop(0.55, tone(0)); f.addColorStop(1, tone(-0.22)); return f; };
  const shape = (y0: number, y1: number, draw: () => void) => { c.beginPath(); draw(); c.fillStyle = fill(y0, y1); c.fill(); c.stroke(); };
  c.save(); c.globalAlpha = show * (1 - 0.25 * asleep); c.translate(n / 2 + at.x * u, n / 2 - at.y * u); c.scale(at.r * u * at.sx, at.r * u * at.sy); c.rotate(at.lean);
  c.lineJoin = c.lineCap = 'round'; c.lineWidth = 0.025; c.strokeStyle = dark ? 'rgba(255,255,255,.22)' : light ? 'rgba(20,20,40,.34)' : 'rgba(0,0,0,.18)';
  if (hat === 'beanie') {
    shape(-1.46, -1.16, () => c.arc(0, -1.36, 0.13, 0, TAU));
    shape(-1.3, -0.6, () => { c.moveTo(-0.72, -0.7); c.bezierCurveTo(-0.72, -1.46, 0.72, -1.46, 0.72, -0.7); c.closePath(); });
    shape(-0.8, -0.52, () => c.roundRect(-0.8, -0.8, 1.6, 0.25, 0.12));
  } else if (hat === 'beret') {
    c.rotate(-0.16); shape(-1.42, -1.16, () => c.roundRect(-0.03, -1.4, 0.08, 0.22, 0.04));
    shape(-1.28, -0.66, () => { c.moveTo(-0.62, -0.74); c.bezierCurveTo(-1.16, -0.86, -0.86, -1.27, -0.06, -1.25); c.bezierCurveTo(0.72, -1.25, 0.9, -0.94, 0.6, -0.76); c.quadraticCurveTo(0, -0.94, -0.62, -0.74); c.closePath(); });
  }
  c.restore();
}

/* ---------- one context for them all ---------- */
const toLab = (h: string) => { const [r, g, b] = rgb(h).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
const toRgb = (L: number, C: number, h: number) => { const A = C * Math.cos(h), B = C * Math.sin(h), l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]; };
const HUES: Partial<Record<OrbLook['color'], number[][]>> = {};
/** Five hues for a picked color: its own, and its neighbours round the wheel. Linear light. */
export function hues(k: OrbLook['color']): number[][] {
  const made = HUES[k]; if (made) return made;
  if (k === 'all' || k === 'white') return (HUES[k] = ['#12d6ff', '#1f5cff', '#5a35ff', '#e52cf0', '#ff5a5f'].map((h) => rgb(h).map((v) => v ** 2.2)));
  const [, a, b] = toLab(COLORS[k].light.main), C = Math.hypot(a, b), h = Math.atan2(b, a), soft = k === 'slate' ? 0.45 : 1;
  const L0 = toLab(COLORS[k].light.main)[0];
  // Its own color twice, so that is what you see: then a neighbour on each side, and one accent.
  return (HUES[k] = [[-34, 0.09], [0, 0], [6, -0.05], [34, 0.02], [66, 0.09]].map(([d, up], i) => { const l = clamp(L0 + up, 0.5, 0.92); let c = i === 1 ? Math.max(C, 0.27 * soft * 0.8) : 0.27 * soft, v; do { v = toRgb(l, c, h + (d * Math.PI) / 180); c -= 0.005; } while (c > 0 && (Math.min(...v) < 0 || Math.max(...v) > 1)); return v.map((x) => clamp(x)); }));
}
let saving = false;
/** Low Power Mode: call it with true and every orb draws half as often and at two pixels a point. */
export function saver(on: boolean) { if (saving === !!on) return; saving = !!on; for (const o of live) o.size = o.size; }
/** A screen has up to three pixels a point, and it uses them all; the large ones stop at this many across. */
const MOST = 640;
let gl: WebGLRenderingContext | null = null, sheet: HTMLCanvasElement | null = null, buf: WebGLBuffer | null = null, drop: { small?: Drop; full?: Drop } = {}, broken = false;
function context(): WebGLRenderingContext | null {
  if (gl && !gl.isContextLost()) return gl;
  sheet = document.createElement('canvas'); sheet.width = sheet.height = 64;
  gl = sheet.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  drop = {}; if (mediaMatches('(color-gamut: p3)') && 'drawingBufferColorSpace' in gl) gl.drawingBufferColorSpace = 'display-p3';
  buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enable(gl.SCISSOR_TEST);
  return gl;
}
function program(gl: WebGLRenderingContext, small = false): Drop {
  const which = small ? 'small' : 'full', made = drop[which]; if (made) return made;
  const make = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error('orb: ' + gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, DROP.replace('precision', (small ? '#define SMALL\n#define STEPS 16' : '#define STEPS 28') + '\nprecision')));
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error('orb: ' + gl.getProgramInfoLog(p));
  const loc: Record<string, WebGLUniformLocation | null> = {}; return (drop[which] = { p, at: (n) => (n in loc ? loc[n] : (loc[n] = gl.getUniformLocation(p, n))) });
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
  return { color: pick(Object.keys(COLORS) as OrbLook['color'][], o.color, 'white'), hat: pick(HATS, o.hat, 'none'), wear: pick(Object.keys(WEAR) as OrbLook['wear'][], o.wear, 'black') };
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
    this.canvas = canvas; canvas._orb = this; this.ctx = canvas.getContext('2d', mediaMatches('(color-gamut: p3)') ? { colorSpace: 'display-p3' } : undefined);
    this._state = state; this._dark = dark; this.level = level; this.still = still; this.drift = drift; this._watched = watched; this._eyes = eyes; this._look = lookOf(look); this.poked = 9; this.ey = 1;
    this.w = STATES.map((s) => (s === state ? 1 : 0)); this.time = 1.2; this.turn = 0.6; this.age = state === 'done' ? 9 : 0; this.lv = 0; this.last = 0; this.shownAt = 0; this.visible = !seen;
    this._aim = null; this._shut = false; this.dirty = true; this.moved = 0; this.size = size; this.ey = this.sees; live.add(this); seen?.observe(canvas); wake();
  }
  get size(): number { return this._size; }
  set size(v: number) { this._size = v; const box = v * PAD, dpr = Math.min(saving ? 2 : 3, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1); this.px = Math.min(MOST, Math.max(8, Math.round(box * dpr))); this.canvas.width = this.canvas.height = this.px; Object.assign(this.canvas.style, { width: box + 'px', height: box + 'px', margin: (v - box) / 2 + 'px', display: 'block' }); this.wake(); }
  get state(): OrbState { return this._state; }
  set state(s: OrbState) { if (!(s in I) || s === this._state) return; this._state = s; this.age = 0; this.wake(); }
  /** false while nobody can see the window it is in: it stops drawing until it is true again. */
  get watched(): boolean { return this._watched; } set watched(v: boolean) { this._watched = !!v; if (v) { this.last = 0; this.wake(); } }
  /** null: eyes from 14 px up. Say true or false where the orb is drawn at one size and shown at another. */
  get eyes(): boolean | null { return this._eyes; } set eyes(v: boolean | null) { if (v !== this._eyes) { this._eyes = v; this.wake(); } }
  get sees(): number { return (this._eyes ?? this._size >= EYES_FROM) ? 1 : 0; }
  /** Where it looks: { x, y }, -1 to 1 each, y down like the page. null: wherever it likes. */
  get aim(): OrbAim | null { return this._aim; } set aim(v: OrbAim | null) { const a = v ? { x: clamp(v.x, -1, 1), y: clamp(v.y, -1, 1) } : null; if (a?.x === this._aim?.x && a?.y === this._aim?.y) return; this._aim = a; this.wake(); }
  /** Its eyes closed, for as long as it is true. */
  get shut(): boolean { return this._shut; } set shut(v: boolean) { if (!!v !== this._shut) { this._shut = !!v; this.wake(); } }
  /** What its person picked: { color, hat, wear }. Leave out what they did not. */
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
    // Full pace while it works, talks, changes, blinks or looks. Only alive: 30 a second, 20 when it is small, 16 asleep.
    const calmNow = !busy && this.poked > 1 && this.moved > (SETTLE_S[s] ?? 1);
    // A blink or a look goes by in a quarter of a second, so those get every picture.
    const glance = (this.lived - this.blinkAt < 0.3 || Math.abs(this.tx - this.gx) > 0.012);
    this.gap = s === 'paused' && this.moved > 1 ? (small ? 98 : 62) : calmNow && !glance ? (small ? 48 : 31) : small ? 31 : 15; if (saving) this.gap = Math.max(31, this.gap * 2); if (now - this.shownAt < this.gap) return true;
    if (this.still || calm) { if (this.dirty) this.pose(); return false; }
    if (this.asleep) return false;
    const dt = this.last ? Math.min(0.06, (now - this.last) / 1000) : 0.016; this.last = this.shownAt = now; this.moved += dt;
    this.step(dt); this.paint(); this.dirty = false;
    // Failed: it settles, and then draws nothing until something changes. Asleep, it only breathes.
    if (s === 'failed' && this.moved > 1.6) { this.asleep = true; return false; }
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
    let made: Drop; try { made = program(g, this._size <= 32); } catch (e) { broken = true; console.warn(e); return this.flat(); }
    const n = this.px; if (sheet.width < n || sheet.height < n) { sheet.width = Math.max(sheet.width, n); sheet.height = Math.max(sheet.height, n); }
    const { p, at } = made; g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, buf); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.viewport(0, 0, n, n); g.scissor(0, 0, n, n); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    const w = this.w, f = (k: string, v: number) => g.uniform1f(at(k), v); g.uniform2f(at('uRes'), n, n);
    const tiny = 1 - smooth(20, 56, this._size);
    const paint = COLORS[this._look.color], theme = this._dark ? paint.dark : paint.light, v3 = (k: string, h: string) => { const [r, gr, b] = rgb(h); g.uniform3f(at(k), r, gr, b); };
    v3('uDeep', paint.deep); v3('uPale', paint.pale); v3('uSky', paint.sky); v3('uMain', theme.main); f('uInk', paint.ink ? 1 : 0); f('uOwn', this._look.color === 'all' ? 0 : 1); f('uWhite', this._look.color === 'white' ? 1 : 0); g.uniform3fv(at('uC'), hues(this._look.color).flat()); f('uRim', theme.rim); f('uGrey', theme.grey);
    f('uDark', this._dark ? 1 : 0); f('uTiny', tiny); f('uLevel', this.lv);
    ['uRest', 'uWork', 'uHear', 'uTalk', 'uNeed', 'uDone', 'uFail', 'uNap'].forEach((k, i) => f(k, w[i]));
    // Done: one ring goes out from it.
    const once = clamp((this.age - 0.35) / 1.1);
    f('uSwell', 1 - (1 - once) ** 3); f('uSwellOn', held ? 0 : w[I.done] * (once > 0 ? 1 - once : 0) * 0.9);
    const hatOn = this._size >= HAT_FROM ? this.ey : 0, mini = 1 - smooth(20, 28, this._size);
    const at0 = feed(g, at, { w, hat: hatOn, mini, size: this._size, look: this._look, poked: this.poked, time: this.time, turn: this.turn, age: this.age, level: this.lv, tiny, still: held, eyes: this.ey, closed: this.closed, clock: held ? 3 : this.clock, drift: held ? 0 : this.drift, gx: held ? 0.26 * (this._aim?.x ?? 0) : this.gx, gy: held ? -0.24 * (this._aim?.y ?? 0) : this.gy, lx: held ? 0 : this.lx, ly: held ? 0 : this.ly, lid: held ? 1 : this.lid });
    g.drawArrays(g.TRIANGLES, 0, 3);
    this.ctx.clearRect(0, 0, n, n); this.ctx.drawImage(sheet, 0, sheet.height - n, n, n, 0, 0, n, n);
    if (hatOn > 0.02) wearing(this.ctx, n, at0, this._look, this._dark, hatOn, w[I.failed] + w[I.paused]);
  }
  /** No WebGL: a plain dot in its color. White on a light page has an edge, or nobody would see it. */
  flat() { const n = this.px, c = this.ctx; if (!c) return; c.clearRect(0, 0, n, n); const paint = COLORS[this._look.color]; c.fillStyle = (this._dark ? paint.dark : paint.light).main; c.globalAlpha = this._state === 'paused' || this._state === 'failed' ? 0.45 : 1; c.beginPath(); c.arc(n / 2, n / 2, n / 2 / PAD, 0, TAU); c.fill(); if (this._look.color === 'white' && !this._dark) { const line = n / (this._size * PAD); c.beginPath(); c.arc(n / 2, n / 2, n / 2 / PAD - line / 2, 0, TAU); c.lineWidth = line; c.strokeStyle = '#8f8bee'; c.stroke(); } c.globalAlpha = 1; }
}
