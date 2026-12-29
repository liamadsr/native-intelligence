/**
 * The bubbles a chat message draws, in order (chat-message.tsx renderTextPart).
 * One agent turn is one message, but it can say several things around its
 * tool steps, each its own bubble, and a long reply folds its middle into a
 * document between its lead and its question. Reply and React act on one
 * bubble (Liam, 2026-10-20: "I should be able to do it on a specific
 * message, not just a full response"), so a bubble is named by its place
 * here: the n-th bubble the message draws, 0 first. The thread and this
 * count the same way because the thread draws from textPartPieces.
 *
 * Pure and client-safe: the thread, the panel and the reactions share it.
 */
import { splitLongReply, type LongReplyParts } from './split-long-reply'
import { splitLongReplyFirstRule } from './split-long-reply-first-rule'

/** What one text part draws: bubbles, and a long reply's folded document between them. */
export type TextPartPiece = { kind: 'bubble'; text: string } | { kind: 'doc'; title: string | null; body: string }

/** The most bubbles of one message a reaction can name. */
export const MAX_MESSAGE_BUBBLES = 50

/**
 * The rule a reply folds by now, saved with each reaction: a bubble's place
 * only means something under the rule that drew it. One saved without a number
 * was made under the first rule (split-long-reply-first-rule.ts); currentBubble
 * says where its words are today. A change to where splitLongReply splits needs
 * the next number, and the old rule kept to read this one by.
 */
export const REPLY_FOLD_RULE = 2

/**
 * The pieces a text part draws: nothing for whitespace alone (a model's stray
 * newline between tool calls), an agent's long reply as its lead, its
 * document and its question (splitLongReply), anything else one bubble. `arriving`: the part is still being written.
 */
export function textPartPieces(text: string, assistant: boolean, arriving = false): TextPartPiece[] {
  return piecesBy((t) => splitLongReply(t, { arriving }), text, assistant)
}

function piecesBy(split: (text: string) => LongReplyParts, text: string, assistant: boolean): TextPartPiece[] {
  if (!text.trim()) return []
  if (assistant) {
    const { lead, doc, tail } = split(text)
    if (doc) {
      return [
        ...(lead ? [{ kind: 'bubble' as const, text: lead }] : []),
        { kind: 'doc' as const, title: doc.title, body: doc.body },
        ...(tail ? [{ kind: 'bubble' as const, text: tail }] : []),
      ]
    }
  }
  return [{ kind: 'bubble', text }]
}

type MessageLike = { role: string; parts: ReadonlyArray<{ type: string; text?: string; state?: string }> }

const bubbleTexts = (pieces: readonly TextPartPiece[]) => pieces.flatMap((p) => (p.kind === 'bubble' ? [p.text] : []))

/** Whether part `i` of a message whose turn is `streaming` is still being written: its last one, not ended yet. */
export function isPartArriving(message: MessageLike, i: number, streaming: boolean): boolean {
  return streaming && i === message.parts.length - 1 && message.parts[i].state !== 'done'
}

/** Every bubble `message` draws, its words as written, in order. `streaming`: its turn hasn't settled. */
export function messageBubbles(message: MessageLike, streaming = false): string[] {
  const assistant = message.role === 'assistant'
  const out: string[] = []
  message.parts.forEach((part, i) => {
    if (part.type === 'text' && typeof part.text === 'string') out.push(...bubbleTexts(textPartPieces(part.text, assistant, isPartArriving(message, i, streaming))))
  })
  return out
}

interface FirstRuleBubble {
  /** Its words, as it was drawn then. */
  text: string
  /** The bubble that holds them now, or null when they are in a folded document. */
  now: number | null
}

// A settled message keeps its object for good, so this is worked out once.
const firstRuleCache = new WeakMap<object, FirstRuleBubble[]>()

/** The bubbles `message` drew under the first rule, in order, each with the bubble that holds its words now. */
export function firstRuleBubbles(message: MessageLike): FirstRuleBubble[] {
  const cached = firstRuleCache.get(message)
  if (cached) return cached
  const assistant = message.role === 'assistant'
  const out: FirstRuleBubble[] = []
  let before = 0
  for (const part of message.parts) {
    if (part.type !== 'text' || typeof part.text !== 'string') continue
    const now = bubbleTexts(textPartPieces(part.text, assistant))
    for (const text of bubbleTexts(piecesBy(splitLongReplyFirstRule, part.text, assistant))) {
      // The same words, a bubble that took them in (a reply that no longer
      // folds), or the opening of a bubble that folds now.
      const at = [(t: string) => t === text, (t: string) => t.includes(text), (t: string) => text.includes(t)].map((is) => now.findIndex(is)).find((i) => i >= 0)
      out.push({ text, now: at === undefined ? null : before + at })
    }
    before += now.length
  }
  firstRuleCache.set(message, out)
  return out
}

/** The bubble that holds today what the bubble at `place` held under `rule` (absent: the first). Null: none does. */
export function currentBubble(message: MessageLike, place: number, rule: number | undefined): number | null {
  return rule === undefined || rule < REPLY_FOLD_RULE ? (firstRuleBubbles(message)[place]?.now ?? null) : place
}

/** A bubble's place, checked (client-sent): a whole number under MAX_MESSAGE_BUBBLES, or null. */
export function parseBubbleIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_MESSAGE_BUBBLES ? value : null
}
