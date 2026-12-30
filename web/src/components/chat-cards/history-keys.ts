/**
 * ⌘/Ctrl+[ and ⌘/Ctrl+], behind ONE window listener rather than one per card
 * in the chat. Each card is asked in turn, as their own listeners were, until
 * one takes the key (defaultPrevented): an inline card or the bot's bubble with
 * the focus in it walks its own history. Whatever no card takes is the
 * window's trail's (lib/navigation/app-trail.ts).
 */
import { isHistoryKey } from './card-history'

type Handler = (e: KeyboardEvent) => void

const handlers = new Set<Handler>()
let rest: Handler | null = null
let listening = false

function onKey(e: KeyboardEvent): void {
  if (isHistoryKey(e) === null) return
  for (const handle of [...handlers]) {
    if (e.defaultPrevented) return
    handle(e)
  }
  if (!e.defaultPrevented) rest?.(e)
}

function listen(): void {
  const wanted = handlers.size > 0 || rest !== null
  if (wanted === listening) return
  listening = wanted
  if (wanted) window.addEventListener('keydown', onKey)
  else window.removeEventListener('keydown', onKey)
}

/** One card's handler. Returns its release. */
export function addHistoryKeyHandler(handle: Handler): () => void {
  handlers.add(handle)
  listen()
  return () => {
    handlers.delete(handle)
    listen()
  }
}

/** What no card took. Returns its release. */
export function takeOtherHistoryKeys(handle: Handler): () => void {
  rest = handle
  listen()
  return () => {
    if (rest === handle) rest = null
    listen()
  }
}
