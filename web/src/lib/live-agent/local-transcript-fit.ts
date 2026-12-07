/**
 * Whether a meeting's after-meeting pass (the live agent's batch, what
 * Reprocess runs) fits the model on the person's computer, and if not, how to
 * read it in parts first. Pure: no reads, no model calls.
 *
 * Why (2026-12-07): the pass puts the WHOLE transcript into its first prompt.
 * A one-hour meeting on a computer's model with a 32K window reported exactly
 * 32,756 input tokens on its first call: the local server cut the prompt to its
 * window without a word, and the notes came out wrong. The pass's own overhead
 * (system prompt and tool definitions, no transcript) measured about 15–16K
 * tokens, so a 32K window holds only about 10K tokens of transcript.
 *
 * The rule, for a computer whose window is W tokens:
 *   - the pass can read `transcriptBudget(W)` = W − 18,000 (overhead, with a
 *     margin) − 4,000 (its output) tokens of notes, transcript and the rest of
 *     its message; at least MIN_TRANSCRIPT_BUDGET_TOKENS;
 *   - it fits when the person's own notes, the transcript, the rest of the
 *     message (`contextTokens`) and the block's wording are within that;
 *   - else the transcript is split on line boundaries into parts of at most
 *     half the condensing call's window (min(W, 32K) / 2: the call has no
 *     tools, and the rest holds its instructions and its answer), as even as
 *     possible, and each part is condensed to `perPartTokens`, so that all the
 *     notes together fit what the budget leaves after the person's notes;
 *   - more than MAX_PARTS parts, or a share under MIN_PART_OUTPUT_TOKENS: too
 *     long to read well on that computer (`tooLong`): the route runs the pass on
 *     our model with the whole transcript.
 * The person's own notes always go in whole. When they alone leave less than
 * one part's minimum share, the meeting is `tooLong` too (never cut notes the
 * person wrote: our model reads them, and the whole transcript, whole).
 *
 * Tokens are estimated at 3 characters each (estimateTokens), more than the
 * 4 the chat-card and memory estimates use: here an underestimate is a prompt
 * the computer cuts without saying so.
 */

/** Characters per token, conservatively (an overestimate of tokens is safe here). */
export const CHARS_PER_TOKEN = 3

/** A conservative token count for text (CHARS_PER_TOKEN). Pure. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** The pass's own prompt without the transcript (system prompt, tools): ~16K measured, plus margin. */
export const LOCAL_BATCH_OVERHEAD_TOKENS = 18_000
/** What the pass's answer needs room for. */
export const LOCAL_BATCH_OUTPUT_RESERVE_TOKENS = 4_000
/** The least transcript budget a window is given (a window never reported under 32K gets 10K). */
export const MIN_TRANSCRIPT_BUDGET_TOKENS = 2_000
/** The most parts a meeting is condensed in. */
export const MAX_PARTS = 8
/** The least a part's notes may be: below it, the notes lose too much. */
export const MIN_PART_OUTPUT_TOKENS = 600
/** The most a part's notes are asked to be (meeting_condense's output cap is above it). */
export const PART_OUTPUT_CAP_TOKENS = 4_000
/**
 * The window the condensing call is bounded to: the utility agent keeps a
 * computer's one-shot to its assumed 32K (spec.ts LOCAL_WINDOW_TOKENS, held
 * equal by the tests), whatever larger window the computer reports.
 */
export const CONDENSE_WINDOW_CAP_TOKENS = 32_000
/** The transcript block's own wording around the notes and the transcript. */
export const BLOCK_WORDING_TOKENS = 200
/** A part's heading in the condensed block ("Part 3 of 5"). */
export const PART_HEADING_TOKENS = 20

/** The tokens of transcript (and the rest of the message) the pass can read on a window. Pure. */
export function transcriptBudget(window: number): number {
  return Math.max(MIN_TRANSCRIPT_BUDGET_TOKENS, Math.floor(window) - LOCAL_BATCH_OVERHEAD_TOKENS - LOCAL_BATCH_OUTPUT_RESERVE_TOKENS)
}

/** Whether a whole first prompt clearly can't fit a window (its estimate alone is larger). Pure. */
export function promptClearlyExceeds(message: string, window: number): boolean {
  return estimateTokens(message) > window
}

/** Whether the batch's composed message fits the window, with the pass's overhead and output reserve. Pure. */
export function batchMessageFits(message: string, window: number): boolean {
  return estimateTokens(message) + LOCAL_BATCH_OVERHEAD_TOKENS + LOCAL_BATCH_OUTPUT_RESERVE_TOKENS <= window
}

/**
 * Split a transcript into parts of at most `partTokens` (estimated), in order,
 * on line boundaries, as even as possible. A line longer than an eighth of a
 * part is cut into pieces of that size first (the one place a line is cut), so
 * an even cut never overshoots a part by more than one such piece; the part
 * count leaves room for that. Empty input: no parts. Pure.
 */
export function splitTranscript(transcript: string, partTokens: number): string[] {
  const text = transcript.trim()
  if (!text) return []
  const partChars = Math.max(CHARS_PER_TOKEN * 8, Math.floor(partTokens) * CHARS_PER_TOKEN)
  const pieceChars = Math.max(1, Math.floor(partChars / 8))
  const pieces: string[] = []
  for (const line of text.split('\n')) {
    if (line.length <= pieceChars) {
      pieces.push(line)
      continue
    }
    for (let i = 0; i < line.length; i += pieceChars) pieces.push(line.slice(i, i + pieceChars))
  }
  // Each piece costs its characters plus the newline that joins it.
  const total = pieces.reduce((sum, p) => sum + p.length + 1, 0)
  if (total <= partChars) return [text]
  // Parts of at most 7/8 of a part on average: the cut below overshoots its
  // even share by less than one piece (an eighth), so no part passes partChars.
  const count = Math.ceil(total / ((partChars * 7) / 8))
  const parts: string[] = []
  let current: string[] = []
  let used = 0
  for (const piece of pieces) {
    current.push(piece)
    used += piece.length + 1
    // Cut once this part reaches its even share of everything so far.
    if (parts.length < count - 1 && used >= ((parts.length + 1) * total) / count) {
      parts.push(current.join('\n'))
      current = []
    }
  }
  if (current.length) parts.push(current.join('\n'))
  return parts.filter((p) => p.trim() !== '')
}

export type LocalBatchPlan =
  | { fits: true }
  | { fits: false; tooLong: true }
  | { fits: false; tooLong?: false; parts: string[]; perPartTokens: number }

/**
 * Whether the batch fits the computer's window, else its parts and each part's
 * share (see the module doc for the numbers). `contextTokens`: the rest of the
 * pass's message (its context block), estimated by the caller. Pure.
 */
export function planLocalBatchFit(input: {
  transcript: string
  userNotes: string
  window: number
  contextTokens?: number
}): LocalBatchPlan {
  const budget = transcriptBudget(input.window)
  const fixed = estimateTokens(input.userNotes) + (input.contextTokens ?? 0) + BLOCK_WORDING_TOKENS
  if (fixed + estimateTokens(input.transcript) <= budget) return { fits: true }
  const room = budget - fixed
  if (room < MIN_PART_OUTPUT_TOKENS + PART_HEADING_TOKENS) return { fits: false, tooLong: true }
  const partInput = Math.floor(Math.min(input.window, CONDENSE_WINDOW_CAP_TOKENS) / 2)
  const parts = splitTranscript(input.transcript, partInput)
  if (parts.length === 0) return { fits: true }
  if (parts.length > MAX_PARTS) return { fits: false, tooLong: true }
  const perPartTokens = Math.min(PART_OUTPUT_CAP_TOKENS, Math.floor((room - parts.length * PART_HEADING_TOKENS) / parts.length))
  if (perPartTokens < MIN_PART_OUTPUT_TOKENS) return { fits: false, tooLong: true }
  return { fits: false, parts, perPartTokens }
}

/**
 * The words a part's notes are asked to keep to, so that their estimate stays
 * within its share: an English word and its space run ~6 characters, 2
 * estimated tokens; a little under half the share leaves room. Pure.
 */
export function partWordLimit(perPartTokens: number): number {
  return Math.max(1, Math.floor(perPartTokens * 0.45))
}

/** The message one condensing call sends: which part it is, then the part. Pure. */
export function condensePartMessage(part: string, index: number, count: number): string {
  return `Part ${index + 1} of ${count} of the meeting transcript:\n\n${part}`
}
