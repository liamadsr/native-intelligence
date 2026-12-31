/**
 * A page hands the person to the chat to say something in their own words
 * ("Change the words" on the Website page): the home thread comes up with the
 * caret in its field and `hint` as its placeholder, or with `draft` written in
 * it when the page knows the whole message. Nothing is sent for them. Listened
 * for in main-chat-host.tsx.
 */
export const ASK_IN_CHAT_EVENT = 'ni:ask-in-chat'
export type AskInChat = { hint: string } | { draft: string }

const say = (detail: AskInChat) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<AskInChat>(ASK_IN_CHAT_EVENT, { detail }))
}
export const askInChat = (hint: string): void => say({ hint })
/** Their message, ready to send or change. Never put somebody else's words in it: what is sent counts as theirs. */
export const writeInChat = (draft: string): void => say({ draft })

export function parseAskInChat(detail: unknown): AskInChat | null {
  const { hint, draft } = (detail ?? {}) as { hint?: unknown; draft?: unknown }
  if (typeof draft === 'string' && draft.trim()) return { draft: draft.trim().slice(0, 4000) }
  return typeof hint === 'string' && hint.trim() ? { hint: hint.trim().slice(0, 120) } : null
}
