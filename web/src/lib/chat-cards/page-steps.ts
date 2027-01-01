/**
 * A page opened from the wide layout's side menu, a step a frame. Its frame,
 * the place it takes in front, the chat's move to the right column and the
 * focus are each a layout of the whole window; together they held up the
 * list opening beside them (rail/open-section-page.ts) by three or four
 * frames. Apart, each fits between two. Every other way to open a page keeps
 * them in one, as before.
 *
 * Client-safe: no imports.
 */

/** How long after the press a page can still be on its way, ms. */
const STEPS_MS = 600
let since = -Infinity
let overChat = false

/** The menu is about to open a page: over the chat, or in place of the page in front. */
export function beginPageSteps(pageInFront: boolean): void {
  since = performance.now()
  overChat = !pageInFront
}

/** Whether a page the menu asked for is on its way. */
export const inPageSteps = (): boolean => performance.now() - since < STEPS_MS

/** The same, and it opens over the chat. In place of another page it takes the front at once: the chat never shows between the two. */
export const inPageStepsOverChat = (): boolean => overChat && inPageSteps()

/**
 * Run `fn` once `frames` more frames have painted; the returned function
 * cancels it. A window out of sight paints none, so each has a time of its own.
 */
export function afterPaint(fn: () => void, frames = 1): () => void {
  let frame = 0
  let soon: ReturnType<typeof setTimeout> | undefined
  let late: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    cancelAnimationFrame(frame)
    clearTimeout(soon)
    clearTimeout(late)
  }
  const wait = (left: number) => {
    const next = () => {
      cancel()
      if (left > 1) wait(left - 1)
      else fn()
    }
    frame = requestAnimationFrame(() => {
      soon = setTimeout(next, 0)
    })
    late = setTimeout(next, 100)
  }
  wait(frames)
  return cancel
}
