/**
 * The sky's two shaders (WebGL1), drawn one after the other each frame:
 *
 *  1. The field (SKY_FIELD_FRAGMENT), into a small texture at a quarter of
 *     the CSS size (lib/sky/sky-field.ts): one slow noise pattern, broad
 *     and lying down, value noise through two levels of domain warping
 *     strong enough to draw it out into long ribbons with a thin crease where
 *     one turns over. Twenty value-noise calls a texel, light work
 *     at that size. Nothing in it is fine, so the bilinear lookup below shows
 *     no texel.
 *  2. The sky (SKY_FRAGMENT), at full resolution (the canvas is the CSS size
 *     times the device pixel ratio, up to SKY_MAX_DPR): no noise of its own
 *     but the grain (and high cloud's strands, when there is high cloud), five
 *     reads of the small field texture (one softened by the other four), a
 *     few exp calls.
 *
 * The silk (Liam, 12-07, after another app's sky: "this silky texture that
 * we're missing") is the field bending the sky itself, not cloud painted
 * over it. The clear sky is four colours from the zenith down (uTop, uUpper,
 * uLower, uHorizon: palette.ts), each overlapping the next, the pale lower
 * one holding the bottom half by day. Each pixel's place in that gradient is
 * pushed up or down by the field, strongly, so the pale band rises into the
 * blue as soft white masses with silky edges and the blue sinks between
 * them: that fold is most of what reads as cloud. The same field lifts and
 * lowers the brightness a few percent, much more under an overcast lid, where
 * the gradient is nearly flat and the mottle has to carry the cloud. Where
 * the field peaks is the cloud's bright material: at a low sun it takes the
 * sun's colour; by day, looking toward the sun, its thick core greys a little
 * and its thin edge glows, and with the sun behind you it turns white; at
 * night it is a dim lift, lit by the city. Only a closing deck greys it toward
 * the cloud's own colours.
 *
 * The screen is a window onto the sky (scene.ts VIEW_*): each pixel is a
 * direction, elevation from just below the horizon at the bottom to about
 * 50° at the top, azimuth across about 100°. On top of the gradient, from
 * that direction and the sun's, at the folded height:
 *   - city skyglow (uSkyglow) low in the sky once the daylight goes;
 *   - around the sky relative to the sun (uTex.x): whiter toward it, deepest
 *     about 90° from it;
 *   - in twilight, the glow on the sun's side (orange low, pink and violet
 *     above), a little of it all round (GLOW_FLOOR), and away from the sun
 *     the Belt of Venus over Earth's shadow.
 * The sun is only its broad forward glow, drawn at the pixel's own
 * direction (unfolded) so it stays round: no disc.
 *
 * Then a soft vignette, the mix over the theme's surface (uBg) by uStrength,
 * and last, per device pixel, a static photographic grain (three hashes
 * averaged, near-gaussian) and a dither under one 8-bit step, so no slow fade
 * bands. Rain and snow are drawn crisp on a canvas of their own
 * (sky-precip.ts); the storm's darkening stays here. No stars.
 */

import { VIEW_BOTTOM_DEG, VIEW_CURVE, VIEW_TOP_DEG, VIEW_WIDTH_DEG } from '@/lib/sky/scene'
import { FIELD_ASPECT, FIELD_DRIFT, FIELD_FLATTEN, FIELD_SCALE, FIELD_SOFTEN, FIELD_STRETCH, FIELD_WARP, VEIL_DENSITY } from '@/lib/sky/sky-field'

/** How much of the twilight glow reaches round the sky away from the sun's side. */
export const GLOW_FLOOR = 0.3
/** City skyglow's height scale above the horizon, degrees: it hugs the horizon, leaving the blue above it. */
export const SKYGLOW_HEIGHT_DEG = 5
/**
 * The clear sky's pattern around the sun (uTex.x): brighter toward it (at
 * it, before the glow) / darker about 90° from it, and how much more
 * saturated it is there.
 */
export const SKY_SUN_BRIGHT = 0.12
export const SKY_SUN_DEEP = 0.07
export const SKY_SUN_SAT = 0.2
/**
 * The canvas is the CSS size times the device pixel ratio up to this, so the
 * grain is one device pixel on a retina screen and the cost stays bounded on
 * anything denser.
 */
export const SKY_MAX_DPR = 2
/**
 * The grain's strength: three uniform hashes averaged (a standard deviation
 * of about a sixth) times this, so about ±1.3 8-bit steps typically; the
 * dither, uniform, spans this many 8-bit steps.
 */
export const SKY_GRAIN = 0.03
export const SKY_DITHER = 1.6
/** How much the corners darken, at most: a whisper of a lens. */
export const SKY_VIGNETTE = 0.18

export const SKY_VERTEX = /* glsl */ `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

const PRECISION = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`

/** A precision-safe hash (Dave Hoskins' "Hash without Sine", MIT), and value noise with the quintic fade. */
const NOISE = /* glsl */ `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`

export const SKY_FIELD_FRAGMENT = /* glsl */ `${PRECISION}
#define FIELD_ASPECT ${FIELD_ASPECT.toFixed(3)}
#define FIELD_DRIFT ${FIELD_DRIFT.toFixed(3)}
#define FIELD_SCALE ${FIELD_SCALE.toFixed(3)}
#define FIELD_STRETCH ${FIELD_STRETCH.toFixed(3)}
#define FIELD_WARP ${FIELD_WARP.toFixed(3)}
#define FIELD_FLATTEN ${FIELD_FLATTEN.toFixed(3)}

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uCloud;
uniform float uFogOn;
${NOISE}
// Each octave about twice as fine and turned 37° off the last, so nothing
// lines up with the screen or the noise's grid. Four broad octaves only:
// large soft masses, no wisps. 0..1.
const mat2 OCTAVE = mat2(1.56, 1.17, -1.17, 1.56);

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = OCTAVE * p + vec2(13.7, 4.1);
    a *= 0.5;
  }
  return v / 0.9375;
}

void main() {
  // Screen-height units from the middle (the tighter of the height and the
  // width over FIELD_ASPECT), slid along the wind by the controller's offset.
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.y, uRes.x / FIELD_ASPECT) + uCloud * FIELD_DRIFT;
  // The noise broad and lying down (FIELD_SCALE, FIELD_STRETCH): a swoosh or
  // two across the screen. The offset is added before, so it still slides at
  // FIELD_DRIFT screen heights per unit.
  vec2 pw = FIELD_SCALE * vec2(FIELD_STRETCH * p.x, p.y);
  float t = uTime;
  // Two levels of domain warping, each drifting slowly on its own, so the
  // folds breathe and reform as they go instead of only sliding.
  vec2 q = vec2(fbm(pw + t * vec2(0.024, 0.014)),
                fbm(pw + vec2(5.2, 1.3) - t * vec2(0.017, 0.021)));
  vec2 w = 1.4 * pw + FIELD_WARP * q;
  vec2 r = vec2(fbm(w + vec2(1.7, 9.2) + t * vec2(0.009, -0.006)),
                fbm(w + vec2(8.3, 2.8) - t * vec2(0.006, 0.009)));
  float f = fbm(1.1 * pw + 0.9 * FIELD_WARP * r);
  // Pulled a little toward the middle: soft.
  f = mix(f, 0.5, FIELD_FLATTEN);
  // Two channels for the field (a coarse and a fine step: linear filtering
  // keeps their sum exact), its second warp for the bright sheet, and the fog's
  // banks when there is fog.
  float hi = floor(f * 255.0) / 255.0;
  float fogBank = 0.0;
  if (uFogOn > 0.5) fogBank = fbm(0.85 * p + vec2(4.1, 7.7)) * 0.6 + fbm(2.3 * p + vec2(9.3, 1.2)) * 0.4;
  gl_FragColor = vec4(hi, (f - hi) * 255.0, r.y, fogBank);
}
`

export const SKY_FRAGMENT = /* glsl */ `${PRECISION}
#define VIEW_BOTTOM ${VIEW_BOTTOM_DEG.toFixed(1)}
#define VIEW_TOP ${VIEW_TOP_DEG.toFixed(1)}
#define VIEW_WIDTH ${VIEW_WIDTH_DEG.toFixed(1)}
#define VIEW_CURVE ${VIEW_CURVE.toFixed(3)}
#define DEG 0.01745329
#define FIELD_SOFTEN ${FIELD_SOFTEN.toFixed(3)}
#define FIELD_ASPECT ${FIELD_ASPECT.toFixed(3)}
#define FIELD_DRIFT ${FIELD_DRIFT.toFixed(3)}
#define VEIL_DENSITY ${VEIL_DENSITY.toFixed(3)}
#define SUN_BRIGHT ${SKY_SUN_BRIGHT.toFixed(3)}
#define SUN_DEEP ${SKY_SUN_DEEP.toFixed(3)}
#define SUN_SAT ${SKY_SUN_SAT.toFixed(3)}
#define GLOW_FLOOR ${GLOW_FLOOR.toFixed(3)}
#define SKYGLOW_H ${SKYGLOW_HEIGHT_DEG.toFixed(1)}
#define GRAIN ${SKY_GRAIN.toFixed(4)}
#define DITHER ${SKY_DITHER.toFixed(3)}
#define VIGNETTE ${SKY_VIGNETTE.toFixed(3)}

uniform sampler2D uField;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uCloud;
uniform vec3 uTop;
uniform vec3 uUpper;      // the sky about 30° up
uniform vec3 uLower;      // about 10° up
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform vec4 uSun;        // x, y (0..1, y up), glow, disc
uniform vec2 uSunDir;     // elevation, azimuth from the window's middle (radians)
uniform vec3 uGlow;       // twilight glow, low on the sun's side
uniform vec3 uGlowHigh;   // the same glow higher up (pink, violet)
uniform vec3 uBelt;       // Belt of Venus
uniform vec3 uShadow;     // Earth's shadow
uniform vec3 uTwi;        // glow amount, belt amount, cirrus (scene.cirrus, 0..1)
uniform vec2 uVeil;       // thin cloud, dusk ramp (scene.veil, scene.dusk)
uniform vec4 uSkyglow;    // city skyglow haze colour, amount (scene.skyglow, scene.skyglowAmount)
uniform float uCover;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uFog;
uniform float uStorm;
uniform vec3 uBg;
uniform float uStrength;
uniform vec3 uTex;        // sun-relative pattern (scene.sunPattern, 0..1); y, z unused
${NOISE}
// The clear sky in the direction at (x, y) of the window (y folded by the
// field). hz: the horizon haze's share there (how far the sun's glow reaches).
vec3 skyAt(float x, float y, out float hz) {
  float elD = mix(VIEW_BOTTOM, VIEW_TOP, pow(clamp(y, 0.0, 1.0), VIEW_CURVE));
  float az = (x - 0.5) * VIEW_WIDTH * DEG;
  float el = elD * DEG;
  // Height above the horizon, eased through zero (no crease along the horizon line).
  float h = 0.5 * (elD + sqrt(elD * elD + 4.0));
  float cosG = sin(el) * sin(uSunDir.x) + cos(el) * cos(uSunDir.x) * cos(az - uSunDir.y);
  float dAz = az - uSunDir.y;
  // The haze falls off exponentially with elevation; from sunset on its tail
  // is longer (a deep zenith through a lighter middle).
  hz = mix(0.7 * exp(-h / 7.0) + 0.3 * exp(-h / 26.0), 0.35 * exp(-h / 6.0) + 0.65 * exp(-h / 32.0), uVeil.y);
  // Four colours from the horizon up, each overlapping the next: the pale
  // lower band holds the bottom half by day, so where the field folds it
  // upward it shows as soft white masses in the blue.
  float g = clamp(y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uLower, smoothstep(0.0, 0.45, g));
  col = mix(col, uUpper, smoothstep(0.32, 0.78, g));
  col = mix(col, uTop, smoothstep(0.62, 1.0, g));

  // Around the sky, relative to the sun: whiter and brighter toward it,
  // deepest and most saturated about 90° from it, lifting a little opposite.
  float sp = uTex.x;
  if (sp > 0.002) {
    float gamma = acos(clamp(cosG, -1.0, 1.0));
    float cg2 = cosG * cosG;
    float toward = exp(-gamma * 2.0);
    float perp = 1.0 - cg2;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, 1.0 + sp * (SUN_SAT * perp - 0.15 * toward));
    col *= 1.0 + sp * (SUN_BRIGHT * toward + 0.02 * cg2 - SUN_DEEP * perp);
    col = mix(col, uSunCol, sp * 0.06 * toward);
  }

  // Twilight on the sun's side: a glow along the horizon at the sun's
  // azimuth, orange low and pink then violet above.
  float twi = uTwi.x;
  if (twi > 0.002) {
    float side = exp(-dAz * dAz / 1.45);
    float bandH = mix(6.0, 12.0, smoothstep(-10.0 * DEG, 1.0 * DEG, uSunDir.x));
    float band = exp(-h / bandH);
    float high = exp(-h / (bandH * 3.2)) * (1.0 - smoothstep(-1.0 * DEG, 5.0 * DEG, uSunDir.x));
    vec3 gcol = mix(uGlow, uGlowHigh, smoothstep(0.0, bandH * 1.8, h));
    float gw = twi * mix(GLOW_FLOOR * (1.0 - smoothstep(-1.0 * DEG, 4.0 * DEG, uSunDir.x)), 1.0, side) * clamp(band * 0.9 + high * 0.3, 0.0, 1.0);
    col = mix(col, gcol, clamp(gw, 0.0, 0.92));
  }

  // Away from the sun: the Belt of Venus over Earth's shadow.
  float bel = uTwi.y;
  if (bel > 0.002) {
    float anti = smoothstep(0.3, 1.35, abs(dAz));
    float dip = clamp(-uSunDir.x / DEG, 0.0, 9.0);
    float shTop = 0.8 + dip * 0.9;
    float shadow = 1.0 - smoothstep(shTop - 2.5, shTop + 2.5, elD);
    float bz = (elD - shTop - 3.0) / (elD > shTop + 3.0 ? 7.5 : 3.5);
    float belt = exp(-bz * bz);
    col = mix(col, uBelt, belt * bel * anti * 0.65);
    col = mix(col, uShadow, shadow * bel * anti * 0.6);
  }

  // City skyglow, low in the sky once the daylight has gone.
  float sg = uSkyglow.a * (0.85 * exp(-h / SKYGLOW_H) + 0.1 * exp(-h / 30.0));
  return mix(col, uSkyglow.rgb, sg);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float aspect = uRes.x / max(uRes.y, 1.0);

  // The field (sky-field.ts): coarse + fine channels, the bright sheet, fog banks.
  vec4 fs = texture2D(uField, uv);
  // Softened for air (Liam, 12-07: "more like liquid than air"): four more
  // taps FIELD_SOFTEN of the screen height away, the cross turned by a
  // per-pixel hash, so a fold's crest and its creases melt into a fine-grained
  // haze instead of a glassy line. The shapes and their drift are the field's.
  float ba = hash(floor(frag)) * 6.2832;
  vec2 o1 = FIELD_SOFTEN * vec2(cos(ba) / aspect, sin(ba));
  vec2 o2 = FIELD_SOFTEN * vec2(-sin(ba) / aspect, cos(ba));
  vec4 a1 = texture2D(uField, uv + o1);
  vec4 a2 = texture2D(uField, uv - o1);
  vec4 a3 = texture2D(uField, uv + o2);
  vec4 a4 = texture2D(uField, uv - o2);
  float around = 0.25 * ((a1.r + a2.r + a3.r + a4.r) + (a1.g + a2.g + a3.g + a4.g) / 255.0);
  float f = mix(fs.r + fs.g / 255.0, around, 0.85);

  // How much cloud: the forecast's, or a thinner sky's veil; past 0.85 the deck.
  float amount = min(1.0, max(uCover, uVeil.x * VEIL_DENSITY));
  float deck = smoothstep(0.85, 1.0, uCover);
  float night = 1.0 - smoothstep(-10.0 * DEG, -3.0 * DEG, uSunDir.x);
  // The fold's strength: large even in a fair sky (its pale band lifted into
  // the blue is what reads as cloud), more with more cloud, calmer once the
  // light goes (a dusk or night sky folds less).
  float dens = (1.1 + amount) * mix(0.25, 1.0, smoothstep(-6.0 * DEG, 0.0, uSunDir.x));
  float day = smoothstep(-2.0 * DEG, 4.0 * DEG, uSunDir.x);
  float lowSun = day * (1.0 - smoothstep(4.0 * DEG, 22.0 * DEG, uSunDir.x));

  // The fold: this pixel's place in the gradient, pushed by the field.
  // A fine dither on it, so no fold lands on one exact line.
  float y = uv.y + (f - 0.5) * (0.18 + 0.6 * dens) * (0.88 + 0.3 * uv.y) + 0.015 * (hash(floor(frag) + 17.0) - 0.5);
  float hz;
  vec3 col = skyAt(uv.x, y, hz);

  // The brightness, by the same field: gentle in a clear sky, the cloud
  // base's light and dark under an overcast lid.
  col *= 1.0 + (f - 0.5) * (0.1 + 0.15 * amount + 0.7 * deck) * (0.85 + 0.45 * uv.y);

  // The field's bright material (where it peaks) and its thickest part.
  float mat = smoothstep(0.47, 0.78, f);
  float thick = smoothstep(0.6, 0.82, f);
  float edge = mat * (1.0 - thick);

  // Under a closing deck the material takes the cloud's own colours (until
  // then the folds alone show the cloud).
  vec3 cloudC = mix(uCloudShade, uCloudLit, 0.35 + 0.5 * mat);
  col = mix(col, cloudC, mat * deck * (0.6 - 0.25 * night));

  // At a low sun the material shows the sun's transmitted colour, the sky
  // between it keeps its blue (luminance kept: a chromatic multiply).
  vec3 sunTint = uSunCol / max(dot(uSunCol, vec3(0.2126, 0.7152, 0.0722)), 0.1);
  col *= mix(vec3(1.0), mix(vec3(1.0), sunTint, 0.55), mat * lowSun);

  // This pixel's own direction (unfolded): its angle from the sun.
  float elD = mix(VIEW_BOTTOM, VIEW_TOP, pow(clamp(uv.y, 0.0, 1.0), VIEW_CURVE));
  float az = (uv.x - 0.5) * VIEW_WIDTH * DEG;
  float el = elD * DEG;
  float cosG = sin(el) * sin(uSunDir.x) + cos(el) * cos(uSunDir.x) * cos(az - uSunDir.y);
  float gamma = acos(clamp(cosG, -1.0, 1.0));

  // The material's light by day: toward the sun its thick core greys and its
  // thin edge glows; with the sun behind you thick cloud turns white; a thin
  // part elsewhere lets the sky through, a touch cooler.
  float lit = day * smoothstep(0.05, 0.35, amount) * (1.0 - 0.6 * deck);
  if (lit > 0.001) {
    float toward = exp(-gamma * 2.2);
    float away = smoothstep(1.2, 2.1, gamma);
    vec3 il = mix(vec3(1.0), uSunCol, 0.6);
    col = mix(col, col * vec3(0.92, 0.96, 1.03), lit * edge * 0.45 * (1.0 - toward));
    col *= 1.0 - lit * toward * thick * 0.1;
    col += lit * toward * edge * 0.5 * il * (1.0 - col);
    col += lit * away * thick * 0.16 * il * (1.0 - col);
  }

  // High cloud: long, soft strands at a gentle angle, bent a little where the
  // field bends (bent hard, thin strands read as marbled liquid), a soft
  // striation across them and slow banks of more and less.
  // Overlay-blended: they show on a bright sky and melt into a dark one, with
  // a dim lift at night (the city's light on them).
  float ci = uTwi.z;
  if (ci > 0.01) {
    vec2 cp = (frag - 0.5 * uRes) / min(uRes.y, uRes.x / FIELD_ASPECT) + uCloud * (FIELD_DRIFT * 1.3);
    float ang = 0.26 + 0.25 * (f - 0.5);
    float ca = cos(ang);
    float sa = sin(ang);
    vec2 cr = vec2(ca * cp.x + sa * cp.y, -sa * cp.x + ca * cp.y);
    float wob = vnoise(cr * vec2(2.4, 3.6) + vec2(11.1, 6.3)) - 0.5;
    float strands = vnoise(vec2(cr.x * 0.75, cr.y * 8.0 + wob * 1.6) + vec2(7.7, 2.2 + uTime * 0.012));
    float fine = vnoise(vec2(cr.x * 1.7, cr.y * 16.6 + wob * 3.0) + vec2(3.3, 9.1 - uTime * 0.02));
    float bank = vnoise(cr * vec2(0.4, 1.6) + vec2(3.1, 8.4) + uTime * vec2(0.012, 0.007));
    float veil = smoothstep(0.3, 0.95, strands * 0.8 + fine * 0.2) * smoothstep(0.3, 0.85, bank)
      * smoothstep(0.08, 0.3, uv.y);
    vec3 cw = min(mix(uCloudLit, uSunCol, 0.35 * lowSun) * 1.15, vec3(1.0));
    vec3 ov = mix(2.0 * col * cw, 1.0 - 2.0 * (1.0 - col) * (1.0 - cw), step(vec3(0.5), col));
    col = mix(col, ov, ci * veil * 0.55);
    col += mix(uHorizon, uSkyglow.rgb, 0.5) * veil * ci * night * 0.3;
  }

  // At night the material is lit by the city: a dim lift where the field peaks.
  vec3 milk = mix(uHorizon, uSkyglow.rgb, 0.5 * uSkyglow.a) * 0.55;
  col += milk * clamp(f - 0.46, 0.0, 0.4) * night * (0.8 + 0.4 * uv.y) * (0.6 + 0.8 * amount);

  // Low down by day, a patchy haze texture that drifts with the field
  // (brighter and darker in turn: no wash of its own).
  float hband = 1.0 - smoothstep(0.02, 0.52, uv.y);
  col *= 1.0 + (smoothstep(0.3, 0.72, f) - 0.5) * 0.06 * day * hband;

  // A soft bright sheet where the second warp rises.
  col = mix(col, col * 1.05 + 0.015, smoothstep(0.45, 0.95, fs.b) * min(dens, 1.5) * 0.2);

  // Fog: distinct banks with ragged insides, thicker toward the bottom; the gaps nearly clear.
  if (uFog > 0.0) {
    vec3 haze = mix(uHorizon, vec3(dot(uHorizon, vec3(0.3333))), 0.5) * 1.04;
    float bank = smoothstep(0.4, 0.62, 0.5 * f + 0.5 * fs.a);
    col = mix(col, haze, uFog * (0.15 + 0.75 * bank) * (1.0 - uv.y * 0.4));
  }

  // The sun: only its broad forward glow, stronger near the horizon (no
  // disc: the light, not the body, is what a photograph of the sky keeps).
  float glow = exp(-gamma * 3.2) * 0.4 * uSun.z * (0.7 + 0.5 * hz);
  col = mix(col, uSunCol, 0.6 * (1.0 - exp(-glow * 0.9))) + uSunCol * glow * 0.12;

  // Rain and snow are drawn over this, crisp, by sky-precip.ts; the storm's
  // darkening stays here.
  col *= 1.0 - uStorm * 0.15;

  col = max(col, 0.0);
  // A film's shoulder instead of a hard cut: highlights above 0.9 roll off,
  // scaled together, and what overexposes bleaches toward white.
  float hm = max(col.r, max(col.g, col.b));
  if (hm > 0.9) {
    float nm = 0.9 + 0.1 * (1.0 - exp(-(hm - 0.9) * 15.0));
    col *= nm / hm;
    col = mix(col, vec3(nm), clamp((hm - 1.0) * 0.6, 0.0, 0.85));
  }

  // A whisper of a vignette.
  float vd = length((uv - 0.5) * vec2(aspect, 1.0));
  col *= 1.0 - VIGNETTE * smoothstep(0.6, 1.3, vd);

  // Over the theme surface, the same everywhere.
  vec3 outc = mix(uBg, col, uStrength);
  // Static photographic grain, one device pixel: three hashes averaged,
  // near-gaussian, monochrome; then a dither under one 8-bit step.
  float gn = (hash(frag + 0.37) + hash(frag + 5.21) + hash(frag + 11.93)) / 3.0;
  outc += (gn - 0.5) * GRAIN;
  outc += (hash(frag * 1.37 + 23.1) - 0.5) * (DITHER / 255.0);
  gl_FragColor = vec4(outc, 1.0);
}
`
