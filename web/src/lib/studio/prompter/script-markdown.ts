// A pasted script, read as markdown: still one prompter line per line of text (a line is a thought, and following
// moves line by line), each line keeping what makes it a heading, a list item, a quote or code, and its inline
// formatting (bold, italics, code, links). `text` is the line's words alone, what following compares with what was
// heard; `md`, only when the line has inline formatting, is its inline markdown, which the panel draws. Plain text
// comes out as before: one `{ text }` per line.
// Pure: no DOM. The panel draws `md` from the same tokens (inlineTokens), never as HTML.
import { Lexer, type Token, type Tokens } from 'marked'

export type LineKind = 'p' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'task' | 'done' | 'quote' | 'code' | 'rule'
export const LINE_KINDS: readonly LineKind[] = ['p', 'h1', 'h2', 'h3', 'bullet', 'number', 'task', 'done', 'quote', 'code', 'rule']

export type MarkdownLine = { text: string; md?: string; kind?: LineKind; /** A numbered item's own number. */ n?: number }

/** A line's inline markdown as marked's tokens (bold, italics, code, links, …). */
export function inlineTokens(md: string): Token[] {
  try { return Lexer.lexInline(md) } catch { return [{ type: 'text', raw: md, text: md } as Tokens.Text] }
}

/** The words a line's inline tokens show: formatting marks dropped, a link's or a picture's text kept, tags dropped. */
export function plainOf(tokens: Token[]): string {
  let out = ''
  for (const t of tokens) {
    switch (t.type) {
      case 'html': break
      case 'br': out += ' '; break
      case 'image': out += (t as Tokens.Image).text; break
      case 'codespan': out += decodeEntities((t as Tokens.Codespan).text); break
      case 'escape': out += (t as Tokens.Escape).text; break
      default: {
        const inner = (t as { tokens?: Token[] }).tokens
        out += inner?.length ? plainOf(inner) : 'text' in t && typeof t.text === 'string' ? decodeEntities(t.text) : ''
      }
    }
  }
  return out
}

// marked may escape these in a token's `text` for HTML output: the words are wanted.
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
export const decodeEntities = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m)

/** Does this line's markdown say more than its words (anything to draw beyond plain text)? */
const formatted = (md: string, text: string) => md !== text

/** A script's lines, markdown read: one per non-blank line; a code block's fences dropped, its lines kept as code. */
export function markdownLines(script: string): MarkdownLine[] {
  const out: MarkdownLine[] = []
  let fence: string | null = null
  for (const raw of script.split(/\r?\n/)) {
    const line = raw.trim()
    const fenceMark = /^(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence !== null) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length && line === fenceMark) { fence = null; continue }
      if (line) out.push({ text: line, kind: 'code' })
      continue
    }
    if (fenceMark) { fence = fenceMark; continue }
    if (!line) continue
    if (/^([-*_])(\s*\1){2,}$/.test(line)) { out.push({ text: '', kind: 'rule' }); continue }
    out.push(blockLine(line))
  }
  return out
}

function blockLine(line: string): MarkdownLine {
  let kind: LineKind = 'p', rest = line, n: number | undefined
  let m: RegExpExecArray | null
  if ((m = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/.exec(line))) { kind = m[1]!.length === 1 ? 'h1' : m[1]!.length === 2 ? 'h2' : 'h3'; rest = m[2]! }
  else if ((m = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line))) { kind = m[1] === ' ' ? 'task' : 'done'; rest = m[2]! }
  else if ((m = /^[-*+]\s+(.*)$/.exec(line))) { kind = 'bullet'; rest = m[1]! }
  else if ((m = /^(\d{1,9})[.)]\s+(.*)$/.exec(line))) { kind = 'number'; n = Number(m[1]); rest = m[2]! }
  else if ((m = /^>\s?(.*)$/.exec(line))) { kind = 'quote'; rest = m[1]!.replace(/^>\s?/, '') }
  const text = plainOf(inlineTokens(rest)).replace(/\s+/g, ' ').trim()
  const result: MarkdownLine = { text }
  if (kind !== 'p') result.kind = kind
  if (n !== undefined) result.n = n
  if (formatted(rest, text)) result.md = rest
  return result
}
