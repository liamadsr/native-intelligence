/**
 * The sky's field: one slow, soft noise pattern that the whole sky is drawn
 * through (Liam, 12-07, after another app's sky: "this silky texture that
 * we're missing"). It is not a layer of clouds painted over the sky. It
 * bends the sky itself: each pixel's place in the zenith-to-horizon gradient
 * is pushed a little up or down by the field, so the colour bands fold and
 * ripple like fabric, and the same field lifts and lowers the brightness a
 * few percent. Where the field peaks is the cloud's bright material: by day
 * it takes the light (bright where the sun is behind you, a dark core and a
 * bright rim toward it), at a low sun the sun's colour, at night a dim lift.
 *
 * The field is warped noise: value noise with a smooth (quintic) fade,
 * a few broad octaves each turned off the last, sampled through two levels
 * of domain warping (the coordinates are pushed around by noise of the same
 * kind first), then pulled part way toward the middle so nothing has an
 * edge: haze that breathes, not smoke that swirls. It is drawn small (a
 * quarter of the CSS size) into a texture, since nothing in it is fine; the
 * sky is finished from it on device pixels (sky-shader.ts).
 *
 * What reads as cloud is mostly the fold itself: the gradient's pale lower
 * band (palette.ts, the light theme's PHOTO_STOPS) lifted into the blue where
 * the field dips, so the fold is strong even in a fair sky.
 *
 * This module holds the numbers both passes share and the same arithmetic in
 * TypeScript, so it can be checked without a GPU.
 */

import { smoothstep } from './palette'

/** Field texels per CSS pixel: it has no fine detail, so a quarter is plenty. */
export const FIELD_RESOLUTION = 0.25
/**
 * The field's unit is the screen height (the tighter of the height and the
 * width over this aspect, so a tall window keeps the same size of fold).
 */
export const FIELD_ASPECT = 1.6
/**
 * The noise's frequency per screen height: under a half, so a screen holds a
 * swoosh or two, never a field of lumps.
 */
export const FIELD_SCALE = 0.45
/**
 * The noise's frequency across against up: half, so its swooshes run twice as
 * wide as they are tall, lying along the sky the way high cloud does.
 */
export const FIELD_STRETCH = 0.5
/**
 * How far the first warp pushes the second, and the second the field: strong
 * on noise this broad, it draws the folds out into long silky ribbons with a
 * thin crease where one turns over.
 */
export const FIELD_WARP = 3.4
/** How far the field is pulled toward its middle: a little, so the folds stay soft. */
export const FIELD_FLATTEN = 0.15
/**
 * How far, in screen heights, the sky looks around a pixel when it reads the
 * field (four taps, turned per pixel): what softens a fold's crest from a
 * glassy line into haze, so it reads as air, not liquid.
 */
export const FIELD_SOFTEN = 0.035
/**
 * Screen heights the field slides per unit of the controller's cloud offset
 * (scene.ts cloudDriftSpeed): at the usual speed a fold takes a minute and a
 * half or so to cross the screen; the warp's own slow change keeps it
 * breathing while it goes.
 */
export const FIELD_DRIFT = 0.12
/**
 * The thin cloud every dry sky shows (scene.veil) counts toward the field's
 * density at this share, so a clear sky still folds a little.
 */
export const VEIL_DENSITY = 0.5

/** How much cloud the field shows: the forecast's cover, or the thin cloud's share (VEIL_DENSITY). */
export function cloudAmount(cloudCover: number, veil: number): number {
  return Math.min(1, Math.max(cloudCover, veil * VEIL_DENSITY, 0))
}

/**
 * The field's density for a cloud cover, the scene's thin cloud and the
 * sun's elevation (degrees): how strongly it folds the gradient. Strong in
 * any day sky, more with more cloud, and calmer once the light goes (down to
 * a quarter of it from six degrees below the horizon).
 */
export function fieldDensity(cloudCover: number, veil: number, elevation: number): number {
  return (1.1 + cloudAmount(cloudCover, veil)) * (0.25 + 0.75 * smoothstep(-6, 0, elevation))
}

/** How much of an overcast lid the cover makes: it greys the cloud and drives the strong cloud-base mottle. */
export function deckAmount(cloudCover: number): number {
  return smoothstep(0.85, 1, cloudCover)
}

/**
 * How far, in screen heights, the field pushes a pixel's place in the
 * gradient at a field value `f` (0..1, 0.5 neutral) and a height `y` (0
 * bottom, 1 top): more with density, a little more higher up.
 */
export function fold(f: number, y: number, density: number): number {
  return (f - 0.5) * (0.18 + 0.6 * density) * (0.88 + 0.3 * y)
}

/** The field's flattening, as the shader applies it. */
export function flatten(f: number): number {
  return f + (0.5 - f) * FIELD_FLATTEN
}
