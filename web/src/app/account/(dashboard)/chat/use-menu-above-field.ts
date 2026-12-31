/**
 * A menu of one of the composer's own buttons, 8px clear of the whole text
 * field however many lines it holds: the offset, measured as the menu opens.
 * `button`: the button's own ref, where its host holds one already.
 */
import { useCallback, useRef, useState, type RefObject } from 'react'

export const MENU_GAP_PX = 8

export function useMenuAboveField(button?: RefObject<HTMLButtonElement | null>) {
  const own = useRef<HTMLButtonElement>(null)
  const trigger = button ?? own
  const [sideOffset, setSideOffset] = useState(MENU_GAP_PX)
  const measure = useCallback(() => {
    const el = trigger.current
    const field = el?.closest('[data-bot-chat-box]')
    const above = el && field ? el.getBoundingClientRect().top - field.getBoundingClientRect().top : 0
    setSideOffset(Math.max(0, above) + MENU_GAP_PX)
  }, [trigger])
  return { trigger, sideOffset, measure }
}
