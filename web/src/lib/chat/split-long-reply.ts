/**
 * A long reply, read as the person meets it in the chat: a line or two of talk,
 * then the long part, then maybe a question back. The first line and the
 * question always stay in the chat; only what is between them can fold into a
 * document they open to read (reply-document.tsx).
 *
 * It folds when it is past one screen (more than FOLD_LINES lines), or when it
 * is a piece of its own: one title over all of it (a heading, a first line all
 * in bold, an email's subject) and TITLED_FOLD_LINES lines or more under that.
 * Anything else stays open. A line is LINE_CHARS characters on every device, so
 * a reply folds the same on a phone and a Mac; a list, a table and code count
 * the same way as text.
 *
 * Pure text in, parts out: no model is asked, so old replies follow the same
 * rule. A change to where a reply splits moves its bubbles, which reactions are
 * saved by: it needs a new REPLY_FOLD_RULE (message-bubbles.ts).
 */
import { stripHtmlComments } from './strip-comments'

export interface LongReplyParts {
  /** The talk before the document, or null. */
  lead: string | null
  /** The folded part. Null: nothing folds, one bubble. */
  doc: { title: string | null; body: string } | null
  /** The question after the document, kept out of the fold. */
  tail: string | null
}

/** A line of the chat's column, in characters, on every device. */
export const LINE_CHARS = 75
/** More lines than this fold: about one laptop screen. */
export const FOLD_LINES = 24
/** A piece with its own title folds from this many lines under it. */
export const TITLED_FOLD_LINES = 12

/** An opening or closing paragraph up to this long is talk as a whole; past it, only its first or last sentence is. */
const LEAD_MAX_CHARS = 400
const TAIL_MAX_CHARS = 300
/** A bold line longer than this is a paragraph in bold, not a title. */
const BOLD_TITLE_MAX_CHARS = 120

const FENCE = /^\s*(`{3,}|~{3,})/
const RULE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+/
const TABLE_ROW = /^\s*\|/
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
const HEADING = /^\s{0,3}(#{1,6})\s+(\S[^\n]*)$/
const BOLD_LINE = /^\s*(?:\*\*(?!\s)((?:[^*]|\*(?!\*))+)\*\*|__(?!\s)((?:[^_]|_(?!_))+)__)\s*:?\s*$/
/** An email's header line, its name in bold or not. */
const MAIL_HEADER = /^\s*(?:\*\*|__)?(subject|to|from|cc|bcc|date)\s*:\s*(?:(?:\*\*|__)\s*)?(\S[^\n]*)$/i
/** Ends by asking: the question mark, then only closing marks or emoji. */
const ASKS = /[?？؟][*_~)"'”’\]\s\p{Extended_Pictographic}\u{FE0F}\u{200D}]*$/u
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=["“A-Z])/

/** A heading's words, without the hashes some close it with. */
function headingWords(text: string): string {
  const words = text.trimEnd()
  let end = words.length
  while (end > 1 && words[end - 1] === '#') end--
  return words.slice(0, end).trimEnd()
}

/** Follows fences line by line: whether `line` is part of a code block (its fences too). */
function fenceTracker(): (line: string) => 'fence' | 'code' | null {
  let open: string | null = null
  return (line) => {
    const mark = FENCE.exec(line)?.[1]
    if (open === null) {
      if (!mark) return null
      open = mark
      return 'fence'
    }
    if (mark && mark[0] === open[0] && mark.length >= open.length && line.trim() === mark) {
      open = null
      return 'fence'
    }
    return 'code'
  }
}

/** Blocks separated by blank lines, never splitting a fenced code block. */
function blocksOf(text: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  const inCode = fenceTracker()
  for (const line of text.split('\n')) {
    if (!inCode(line) && line.trim() === '') {
      if (current.length) blocks.push(current.join('\n'))
      current = []
      continue
    }
    current.push(line)
  }
  if (current.length) blocks.push(current.join('\n'))
  return blocks
}

/** The lines of `text`, each table row opening with its pipe: Markdown lets a table leave the outer ones out. */
function linesOf(text: string): string[] {
  const code = fenceTracker()
  const lines = text.split('\n')
  const prose = lines.map((line) => !code(line))
  let inTable = false
  return lines.map((line, i) => {
    const dividerAt = (n: number) => !!prose[n] && lines[n].includes('|') && TABLE_DIVIDER.test(lines[n])
    if (!prose[i] || !line.includes('|')) inTable = false
    else if (dividerAt(i + 1)) inTable = true
    return inTable && !TABLE_ROW.test(line) ? `| ${line}` : line
  })
}

/** A line that is a heading, list, quote, table, code or rule, not talk. */
function isStructureLine(line: string): boolean {
  return HEADING.test(line) || LIST_ITEM.test(line) || TABLE_ROW.test(line) || FENCE.test(line) || RULE.test(line) || /^\s*>/.test(line)
}
const isTalk = (block: string) => !linesOf(block).some(isStructureLine)

/** A line's words as they are read: markers, emphasis and link addresses gone. */
function readText(line: string): string {
  return line
    .replace(/!?\[([^[\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/^\s*(?:>\s?)+/, '')
    .replace(HEADING, (_, _marks, words: string) => headingWords(words))
    .replace(LIST_ITEM, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
}

const wrapped = (chars: number) => Math.max(1, Math.ceil(chars / LINE_CHARS))

type LineKind = 'text' | 'list' | 'table' | 'code'
interface MeasuredLine {
  kind: LineKind
  lines: number
  /** A list item's indent, on its first line only. */
  indent?: number
  words: number
}

/** The lines `markdown` takes in the chat, by what they are. Blank lines, fences and rules take none; a blank line of code takes one. */
function measure(markdown: string): MeasuredLine[] {
  const out: MeasuredLine[] = []
  const code = fenceTracker()
  let inList = false
  for (const line of linesOf(stripHtmlComments(markdown))) {
    const fence = code(line)
    if (fence === 'fence') continue
    if (fence === 'code') {
      out.push({ kind: 'code', lines: wrapped(line.length), words: 0 })
      continue
    }
    if (line.trim() === '' || RULE.test(line)) continue
    const isTable = TABLE_ROW.test(line)
    if (isTable && TABLE_DIVIDER.test(line)) continue
    const item = LIST_ITEM.exec(line)
    inList = !!item || (inList && /^\s{2,}/.test(line))
    const text = isTable ? line.split('|').map((c) => readText(c)).filter(Boolean).join('  ') : readText(line)
    out.push({
      kind: isTable ? 'table' : inList ? 'list' : 'text',
      lines: wrapped(text.length),
      words: text ? text.split(/\s+/).length : 0,
      ...(item ? { indent: item[1].length } : {}),
    })
  }
  return out
}

const sum = (lines: readonly MeasuredLine[], of: (l: MeasuredLine) => number) => lines.reduce((n, l) => n + of(l), 0)

/** How many lines `markdown` takes in the chat, at LINE_CHARS a line. */
export function countReplyLines(markdown: string): number {
  return sum(measure(markdown), (l) => l.lines)
}

/** This much of a document is one kind of thing before its foot counts those things. */
const MOSTLY = 0.75
const WORDS_PER_MINUTE = 225

/** How much a folded document holds, for its foot: "14 items", "31 rows", "64 lines of code", else its reading time. */
export function replyDocumentSize(body: string): string {
  const lines = measure(body)
  const total = sum(lines, (l) => l.lines)
  const mostly = (kind: LineKind) => sum(lines, (l) => (l.kind === kind ? l.lines : 0)) >= total * MOSTLY
  if (total > 0) {
    if (mostly('code')) {
      const n = lines.filter((l) => l.kind === 'code').length
      if (n > 1) return `${n} lines of code`
    }
    if (mostly('table')) {
      // A table's first row is its header; each table has one, over its divider.
      const n = lines.filter((l) => l.kind === 'table').length - tableCount(body)
      if (n > 1) return `${n} rows`
    }
    if (mostly('list')) {
      const indents = lines.flatMap((l) => (l.indent === undefined ? [] : [l.indent]))
      const outer = Math.min(...indents)
      const n = indents.filter((i) => i === outer).length
      if (n > 1) return `${n} items`
    }
  }
  return `${Math.max(1, Math.round(sum(lines, (l) => l.words) / WORDS_PER_MINUTE))} min read`
}

function tableCount(body: string): number {
  const code = fenceTracker()
  return linesOf(body).filter((line) => !code(line) && TABLE_ROW.test(line) && TABLE_DIVIDER.test(line)).length
}

/** `sentence` cut from a paragraph leaves no bold or code span open. */
const isWhole = (s: string) => (s.match(/\*\*/g)?.length ?? 0) % 2 === 0 && (s.match(/`/g)?.length ?? 0) % 2 === 0

/** The talk a reply opens with, out of its first block, and what is left of that block. */
function takeLead(block: string): { lead: string | null; rest: string | null } {
  const lines = block.split('\n')
  if (isStructureLine(lines[0]) || boldLineOf(lines[0]) || subjectOf(block)) return { lead: null, rest: block }
  // "Three things are open:" with its list, or "Here's the draft:" with its subject, right under it.
  const structure = linesOf(block).findIndex((line, i) => isStructureLine(line) || boldLineOf(line) || subjectOf(lines.slice(i).join('\n')))
  const talk = (structure < 0 ? lines : lines.slice(0, structure)).join('\n')
  const under = structure < 0 ? [] : [lines.slice(structure).join('\n')]
  const after = (rest: string) => [...(rest ? [rest] : []), ...under].join('\n\n') || null
  if (talk.length <= LEAD_MAX_CHARS) return { lead: talk, rest: after('') }
  // A long opening paragraph: its first line, or its first sentence, stays.
  const nl = talk.indexOf('\n')
  if (nl > 0 && nl <= LEAD_MAX_CHARS) return { lead: talk.slice(0, nl), rest: after(talk.slice(nl + 1)) }
  const first = talk.split(SENTENCE_BREAK)[0]
  if (first.length < talk.length && first.length <= LEAD_MAX_CHARS && isWhole(first)) return { lead: first, rest: after(talk.slice(first.length).trimStart()) }
  return { lead: talk, rest: after('') }
}

/** Whether `block`'s last line is code (a reply stopped inside a code block has no closing fence). */
function endsInCode(block: string): boolean {
  const code = fenceTracker()
  return block.split('\n').map((line) => code(line)).at(-1) !== null
}

/** Whether the last line of a list, a table or code is talk right under it. */
function endsInTalkLine(block: string): boolean {
  const last = linesOf(block).at(-1)!
  return !endsInCode(block) && !isStructureLine(last) && !/^\s/.test(last)
}

/** The question a reply ends with, out of its last block, and what is left of that block. */
function takeTail(block: string): { tail: string | null; rest: string | null } {
  const none = { tail: null, rest: block }
  if (!ASKS.test(block) || endsInCode(block)) return none
  if (!isTalk(block)) {
    // Right under a list or a table, on a line of its own.
    const lines = block.split('\n')
    return endsInTalkLine(block) ? { tail: lines[lines.length - 1], rest: lines.slice(0, -1).join('\n') } : none
  }
  if (block.length <= TAIL_MAX_CHARS) return { tail: block, rest: null }
  const question = block.split(SENTENCE_BREAK).at(-1)!
  if (question.length < block.length && isWhole(question)) return { tail: question, rest: block.slice(0, -question.length).trimEnd() }
  return { tail: block, rest: null }
}

function boldLineOf(line: string): string | null {
  const m = BOLD_LINE.exec(line)
  const text = m && (m[1] ?? m[2])
  return text && text.length <= BOLD_TITLE_MAX_CHARS ? text : null
}

/** An email's subject, when `block` opens with its header lines, and the block without that line. */
function subjectOf(block: string): { subject: string; rest: string } | null {
  const lines = block.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = MAIL_HEADER.exec(lines[i])
    if (!m) return null
    if (m[1].toLowerCase() === 'subject') return { subject: m[2].trimEnd().replace(/(?:\*\*|__)$/, '').trimEnd(), rest: lines.filter((_, j) => j !== i).join('\n') }
  }
  return null
}

/** A title's words, without the colon some end with. No pattern for the space before it: that took a while on a long run of spaces. */
function cleanTitle(text: string): string | null {
  const words = readText(text).replace(/[*_]/g, '')
  return (words.endsWith(':') ? words.slice(0, -1) : words).trim() || null
}

/** Every line of `blocks` outside code. */
function proseLines(blocks: readonly string[]): string[] {
  const code = fenceTracker()
  return blocks.flatMap((b) => b.split('\n')).filter((line) => !code(line))
}

/**
 * The one title over all of `blocks`, and the blocks under it. A heading with
 * another of its rank below it (or a bold line with another) is the first of
 * several sections, not a title. `sure`: a first-rank heading, which nothing
 * still to arrive is likely to make one of several.
 */
function takeTitle(blocks: readonly string[]): { title: string; under: string[]; sure: boolean } | null {
  if (!blocks.length) return null
  const [first, ...others] = blocks
  const nl = first.indexOf('\n')
  const line = nl < 0 ? first : first.slice(0, nl)
  const under = nl < 0 ? others : [first.slice(nl + 1), ...others]

  const heading = HEADING.exec(line)
  if (heading) {
    const rank = heading[1].length
    const below = proseLines(under).flatMap((l) => HEADING.exec(l)?.[1].length ?? [])
    const title = cleanTitle(headingWords(heading[2]))
    return title && !below.some((r) => r <= rank) ? { title, under, sure: rank === 1 } : null
  }
  const mail = subjectOf(first)
  if (mail) {
    const title = cleanTitle(mail.subject)
    const rest = mail.rest ? [mail.rest, ...others] : others
    return title && !rest.some((b) => subjectOf(b)) ? { title, under: rest, sure: false } : null
  }
  const bold = boldLineOf(line)
  if (bold) {
    const title = cleanTitle(bold)
    return title && !proseLines(under).some((l) => boldLineOf(l)) ? { title, under, sure: false } : null
  }
  return null
}

/** `blocks` without the rules (---) at their ends: they set the piece apart from the talk, and the fold does that. */
function withoutEdgeRules(blocks: readonly string[]): string[] {
  let start = 0
  let end = blocks.length
  while (start < end && RULE.test(blocks[start])) start++
  while (end > start && RULE.test(blocks[end - 1])) end--
  return blocks.slice(start, end)
}

/** `blocks` without the talk they end with, for now: a paragraph, or a line right under a list. */
function withoutLastTalk(blocks: readonly string[]): string[] {
  const last = blocks.at(-1)
  if (last === undefined) return []
  if (isTalk(last)) return blocks.slice(0, -1)
  return endsInTalkLine(last) ? [...blocks.slice(0, -1), last.slice(0, last.lastIndexOf('\n'))] : [...blocks]
}

/**
 * `arriving`: the reply is still being written. It folds once and stays
 * folded: its last paragraph, or the last line under a list, isn't counted (it
 * may turn out to be the question, which leaves the fold when the reply ends),
 * nor is a title that a second section, or a second draft, would undo.
 */
export function splitLongReply(text: string, { arriving = false }: { arriving?: boolean } = {}): LongReplyParts {
  const plain: LongReplyParts = { lead: null, doc: null, tail: null }
  const blocks = blocksOf(text.trim())
  if (!blocks.length) return plain

  const { lead, rest } = takeLead(blocks[0])
  let middle = [...(rest ? [rest] : []), ...blocks.slice(1)]
  if (!middle.length) return plain

  let tail: string | null = null
  if (!arriving) {
    const end = takeTail(middle[middle.length - 1])
    tail = end.tail
    if (tail) middle = [...middle.slice(0, -1), ...(end.rest ? [end.rest] : [])]
  }
  middle = withoutEdgeRules(middle)

  const settled = arriving ? withoutLastTalk(middle) : middle
  const titled = takeTitle(middle)
  const long = countReplyLines(settled.join('\n\n')) > FOLD_LINES
  const settledTitle = arriving ? takeTitle(settled) : titled
  const ownPiece = !!titled && !!settledTitle && (!arriving || settledTitle.sure) && countReplyLines(settledTitle.under.join('\n\n')) >= TITLED_FOLD_LINES
  if (!long && !ownPiece) return plain

  return { lead, doc: { title: titled?.title ?? null, body: (titled ? withoutEdgeRules(titled.under) : middle).join('\n\n') }, tail }
}
