/**
 * A page hands the person to the chat to say something in their own words
 * ("Change the words" on the Website page): the home thread comes up with the
 * caret in its field and `hint` as its placeholder. Nothing is sent and
 * nothing is written for them. Listened for in main-chat-host.tsx.
 */
export const ASK_IN_CHAT_EVENT = 'ni:ask-in-chat'

export function askInChat(hint: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<{ hint: string }>(ASK_IN_CHAT_EVENT, { detail: { hint } }))
}
export function parseAskInChat(detail: unknown): string | null {
  const hint = (detail as { hint?: unknown } | null)?.hint
  return typeof hint === 'string' && hint.trim() ? hint.trim().slice(0, 120) : null
}
