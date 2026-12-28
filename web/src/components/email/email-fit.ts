/**
 * An email wider than its pane (a 600 to 800px newsletter layout): drawn
 * smaller until it fits, as mail apps do, and once that would make it too
 * small to read, scrolled sideways for the rest. The host clips what goes past
 * it (`contain: content`, email-sanitize.ts), so without this the right side
 * of such an email was lost.
 *
 * Two boxes around the email inside its shadow root: the outer one scrolls,
 * the inner one carries the zoom. Their styles are inline and `!important`,
 * so a sender's own `div { … }` can't restyle them.
 */

/** The smallest an email is drawn: a 600px layout still fits a phone, and 15px text stays legible. */
export const MIN_EMAIL_ZOOM = 0.5

const BOX = 'display:block;position:static;float:none;width:auto;min-width:0;max-width:none;height:auto;margin:0;padding:0;border:0;background:none'
const important = (css: string) => css.split(';').map((rule) => `${rule} !important`).join(';')
const SCROLL_STYLE = important(`${BOX};overflow-x:auto;overflow-y:hidden`)
const FIT_STYLE = important(BOX)

/** `html` (prepareEmailForDisplay's) in the two boxes fitEmail works on. */
export function wrapEmail(html: string): string {
  return `<div data-email-scroll style="${SCROLL_STYLE}"><div data-email-fit style="${FIT_STYLE}">${html}</div></div>`
}

/** Fit the email in `root` to the width it has now. Returns the zoom it is drawn at. */
export function fitEmail(root: ShadowRoot): number {
  const scroller = root.querySelector<HTMLElement>('[data-email-scroll]')
  const content = root.querySelector<HTMLElement>('[data-email-fit]')
  if (!scroller || !content) return 1
  content.style.removeProperty('zoom')
  const available = scroller.clientWidth
  let zoom = 1
  // Drawn smaller, the email has more room and can lay out wider, so it is
  // measured again: a few rounds settle it, and what is left over scrolls.
  for (let round = 0; round < 4; round++) {
    const wanted = scroller.scrollWidth
    if (!available || wanted <= available + 1 || zoom <= MIN_EMAIL_ZOOM) break
    zoom = Math.max(MIN_EMAIL_ZOOM, (zoom * available) / wanted)
    content.style.setProperty('zoom', String(zoom), 'important')
  }
  return zoom
}
