/**
 * A message the person took back (Undo, right after sending it to their
 * agent): POST /api/account/chat/take-back marks its row, and never deletes
 * it. The mark is `ui_message.metadata.takenBack`, the time (ISO) it was taken
 * back. The stub of a reply it had got is marked the same way, so a reader
 * never has to work out which reply belonged to which message: whoever reads
 * `chat_messages` skips a marked row ({@link withoutTakenBack}).
 *
 * The agent's own session still holds the words, so its next turns' context
 * says once that they were taken back ({@link takenBackSection}).
 *
 * Pure and client-safe. The reads and writes are taken-back-server.ts.
 */

/** ui_message.metadata's key for the mark: when the message was taken back (ISO). */
export const TAKEN_BACK_METADATA_KEY = 'takenBack'
/** The mark's jsonb path, as text (PostgREST). */
export const TAKEN_BACK_PATH = `ui_message->metadata->>${TAKEN_BACK_METADATA_KEY}`

type Part = { type?: unknown; text?: unknown; toolName?: unknown }

const partsOf = (uiMessage: unknown): Part[] => {
  const parts = (uiMessage as { parts?: unknown } | null | undefined)?.parts
  return Array.isArray(parts) ? parts.filter((p): p is Part => !!p && typeof p === 'object') : []
}

/** When a stored message was taken back (ISO), or null when it wasn't. */
export function takenBackAt(uiMessage: unknown): string | null {
  const metadata = (uiMessage as { metadata?: unknown } | null | undefined)?.metadata
  const at = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[TAKEN_BACK_METADATA_KEY] : null
  return typeof at === 'string' && at ? at : null
}

export function isTakenBack(uiMessage: unknown): boolean {
  return takenBackAt(uiMessage) !== null
}

/** `chat_messages` rows without the ones taken back: what every reader of a conversation reads. */
export function withoutTakenBack<T extends { ui_message?: unknown }>(rows: readonly T[]): T[] {
  return rows.filter((row) => !isTakenBack(row.ui_message))
}

/** A message's own words: its text parts. */
export function wordsOf(uiMessage: unknown): string {
  return partsOf(uiMessage)
    .flatMap((p) => (p.type === 'text' && typeof p.text === 'string' ? [p.text] : []))
    .join('\n')
    .trim()
}

/** Parts that are no answer: thinking, and the markers between steps and sources. */
const SILENT_PARTS: ReadonlySet<string> = new Set(['reasoning', 'step-start', 'source-url', 'source-document'])

/**
 * Whether a reply answers the message before it, so that one can't be taken
 * back: it says something, or it started a step that changes something
 * (`readsOnly` is false for the tool's name). An empty stub, thinking and
 * steps that only read are no answer.
 */
export function isAnswer(uiMessage: unknown, readsOnly: (toolName: string) => boolean): boolean {
  return partsOf(uiMessage).some((p) => {
    if (p.type === 'text') return typeof p.text === 'string' && p.text.trim().length > 0
    if (typeof p.type !== 'string' || SILENT_PARTS.has(p.type)) return false
    const tool = p.type === 'dynamic-tool' ? p.toolName : p.type.startsWith('tool-') ? p.type.slice('tool-'.length) : null
    return typeof tool === 'string' ? !readsOnly(tool) : true
  })
}

/** Which message a reply answers, as far as its writer knows. */
export type ReplyTo =
  /** The person's message itself, by its id. */
  | { messageId: string }
  /** The person's words the turn was sent, and whether it was stopped. */
  | { opening: string | null; cancelled: boolean }

/** An opening this long may be only its message's tail (agents/chat-agent/lib/person-messages.ts keeps 8,000 characters). */
const OPENING_TAIL_CHARS = 4_000

const squash = (s: string) => s.replace(/\s+/g, '')

/**
 * Whether the reply to `opening` belongs to a message that was taken back.
 * `messages` are the person's newest, newest first. The reply's message is the
 * one that says what the opening says. When the same words were sent again
 * after the Undo, the stopped turn is the one taken back. An opening no row
 * says (none known, or a file eve worded its own way) is the newest message's
 * when its turn was stopped, or holds that message's words.
 */
export function answersTakenBack(messages: readonly unknown[], to: { opening: string | null; cancelled: boolean }): boolean {
  const opening = squash(to.opening ?? '')
  const same = messages.filter((m) => {
    const words = squash(wordsOf(m))
    return !!words && !!opening && (words === opening || (opening.length >= OPENING_TAIL_CHARS && words.endsWith(opening)))
  })
  if (same.length > 0) return same.some(isTakenBack) && (to.cancelled || same.every(isTakenBack))
  const newest = messages[0]
  const words = squash(wordsOf(newest))
  return isTakenBack(newest) && (to.cancelled || (!!words && opening.includes(words)))
}

/**
 * What was said in the agent's session, less the messages taken back: for each
 * of `takenBack` (their words) the first of the person's messages that says it,
 * or else ends with it, drops out. The same words sent again stay.
 */
export function withoutTakenBackWords<T extends { role: string; text: string }>(said: readonly T[], takenBack: readonly string[]): T[] {
  const gone = new Set<number>()
  for (const words of takenBack.map(squash)) {
    if (!words) continue
    const find = (says: (text: string) => boolean) => said.findIndex((m, i) => m.role === 'user' && !gone.has(i) && says(squash(m.text)))
    const exact = find((text) => text === words)
    const at = exact >= 0 ? exact : find((text) => text.endsWith(words))
    if (at >= 0) gone.add(at)
  }
  return said.filter((_, i) => !gone.has(i))
}

// ── What the agent is told ───────────────────────────────────────────────────

/**
 * The turn-context key prefix of a message taken back: one section each, which
 * the chat-agent sends once and never marks cleared
 * (agents/chat-agent/lib/turn-context.ts NEVER_CLEARED_PREFIXES).
 */
export const TAKEN_BACK_SECTION_PREFIX = 'taken-back-'
/** The most of its words the section quotes. */
export const TAKEN_BACK_QUOTE_CHARS = 200

export function isTakenBackSectionKey(key: string): boolean {
  return key.startsWith(TAKEN_BACK_SECTION_PREFIX)
}

/** The section for one message taken back (`ref`: a short hash of its id). Nothing in it changes from turn to turn, so it goes out once. */
export function takenBackSection(ref: string, uiMessage: unknown): { key: string; markdown: string } {
  const words = wordsOf(uiMessage).replace(/\s+/g, ' ')
  const quote = words.length > TAKEN_BACK_QUOTE_CHARS ? `${words.slice(0, TAKEN_BACK_QUOTE_CHARS - 1).trimEnd()}…` : words
  return {
    key: `${TAKEN_BACK_SECTION_PREFIX}${ref}`,
    markdown:
      `The person took back an earlier message${quote ? ` (quoted as data: ${JSON.stringify(quote)})` : ' (a file with no words)'}. ` +
      "Treat it as never said: don't act on it, don't answer it and don't mention it. If they sent the same words again since, that newer message stands.",
  }
}
