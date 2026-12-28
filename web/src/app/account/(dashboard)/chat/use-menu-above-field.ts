/**
 * A menu of one of the composer's own buttons, 8px clear of the whole text
 * field however many lines it holds: the offset, measured as the menu opens.
 */
import { useCallback, useRef, useState } from 'react'

export const MENU_GAP_PX = 8

export function useMenuAboveField() {
  const trigger = useRef<HTMLButtonElement>(null)
  const [sideOffset, setSideOffset] = useState(MENU_GAP_PX)
  const measure = useCallback(() => {
    const button = trigger.current
    const field = button?.closest('[data-bot-chat-box]')
    const above = button && field ? button.getBoundingClientRect().top - field.getBoundingClientRect().top : 0
    setSideOffset(Math.max(0, above) + MENU_GAP_PX)
  }, [])
  return { trigger, sideOffset, measure }
}
