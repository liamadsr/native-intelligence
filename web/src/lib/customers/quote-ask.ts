/**
 * How the owner is asked by text whether a quote may go (the master design
 * file, page "Launch video: by text"):
 *
 *   Morning! Harbor Hotel wants flowers every week. I wrote up a quote. OK to send?
 *
 *   This goes to +1 312-555-0142:
 *   "Fernhill Flowers: here is your quote for flowers every week: $240. …"
 *
 *   Reply STOP to opt out.
 *
 * The exact words are there because a yes sends exactly them
 * (./quote-reply.ts): the price can come from a website's form, so nobody
 * says yes to one they haven't read. Client-safe and pure.
 */

/** What a waiting quote's approval carries for its text (approved-call.ts QuoteReplyApprovalContext.ask). */
export interface QuoteAsk {
  /** The customer's name, or null when they gave none. */
  who: string | null
  /** What they asked for, in their words ("flowers every week"), or null. */
  wants: string | null
  /** Where it goes, as shown to a person: a number or an address. */
  to: string
  /** Every word that goes. */
  words: string
}

const line = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')

/** Customer's words made to sit inside a sentence: no end mark, no capital a sentence's start gave them. Pure. */
function inSentence(value: string | null): string | null {
  const text = line(value).replace(/[.!?,;:\s]+$/, '')
  if (!text) return null
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text
}

/** Pure. */
export function quoteAskFor(input: QuoteAsk): QuoteAsk {
  return { who: line(input.who) || null, wants: inSentence(input.wants), to: line(input.to), words: line(input.words) }
}

/** The ask on an approval's context; undefined for any other approval, or one held before asks were kept. Pure. */
export function quoteAskOf(context: unknown): QuoteAsk | undefined {
  const reply = context && typeof context === 'object' ? (context as { quoteReply?: { kind?: unknown; ask?: Partial<QuoteAsk> | null } }).quoteReply : undefined
  const ask = reply?.kind === 'send' ? reply.ask : undefined
  const to = line(ask?.to)
  const words = line(ask?.words)
  // Without the words there is nothing to say yes to: the whole card is shown instead.
  return ask && to && words ? { who: line(ask.who) || null, wants: line(ask.wants) || null, to, words } : undefined
}

/** The text. `morning`: it is the first thing said to them this morning. Pure. */
export function quoteAskText(ask: QuoteAsk, opts: { morning?: boolean } = {}): string {
  const who = ask.who ?? 'A customer'
  const asked = ask.wants ? `${who} wants ${ask.wants}. I wrote up a quote.` : `${who} asked for a quote. I wrote it up.`
  return `${opts.morning ? 'Morning! ' : ''}${asked} OK to send?\n\nThis goes to ${ask.to}:\n“${ask.words}”\n\nReply STOP to opt out.`
}

/** Whether it is morning where they are (5:00 to 11:59). Pure. */
export function isMorning(nowMs: number, timeZone: string): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(nowMs)))
  return hour >= 5 && hour < 12
}
