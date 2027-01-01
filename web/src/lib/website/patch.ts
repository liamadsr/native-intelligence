/**
 * One file's change, put on another version of the file: the unified diff
 * GitHub gives for a commit's file ("@@ -1,4 +1,5 @@" hunks), applied line by
 * line. A hunk goes where its lines say, or at the nearest place the same
 * lines are found; a hunk whose lines aren't there any more is a refusal
 * (null), never a guess. Pure.
 */

interface Hunk {
  /** Where it starts in the old file, from 0. */
  at: number
  from: string[]
  to: string[]
}

const HEAD = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/

export function parseHunks(patch: string): Hunk[] | null {
  const hunks: Hunk[] = []
  let current: Hunk | null = null
  for (const line of patch.split('\n')) {
    const head = HEAD.exec(line)
    if (head) {
      const count = head[2] === undefined ? 1 : Number(head[2])
      // "-0,0" is an empty file; otherwise lines count from 1.
      current = { at: count === 0 ? Number(head[1]) : Number(head[1]) - 1, from: [], to: [] }
      hunks.push(current)
      continue
    }
    if (!current) {
      if (line === '') continue
      return null
    }
    if (line.startsWith('\\')) continue // "\ No newline at end of file"
    const text = line.slice(1)
    if (line.startsWith('+')) current.to.push(text)
    else if (line.startsWith('-')) current.from.push(text)
    else if (line.startsWith(' ')) {
      current.from.push(text)
      current.to.push(text)
    } else if (line !== '') return null
  }
  return hunks
}

function fits(lines: readonly string[], from: readonly string[], at: number): boolean {
  return at >= 0 && at + from.length <= lines.length && from.every((l, i) => lines[at + i] === l)
}

/** `text` with the patch applied, or null when any part of it has nowhere to go. */
export function applyPatch(text: string, patch: string): string | null {
  const hunks = parseHunks(patch)
  if (!hunks) return null
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text === '' ? [] : text.split(/\r?\n/)
  const clean = (l: string) => l.replace(/\r$/, '')
  // Lines already taken out or put in move the ones below them.
  let shift = 0
  let floor = 0
  for (const hunk of hunks) {
    const from = hunk.from.map(clean)
    const to = hunk.to.map(clean)
    const want = hunk.at + shift
    let found = -1
    if (!from.length) found = Math.min(Math.max(want, floor), lines.length)
    for (let d = 0; found < 0 && d <= lines.length; d++) {
      if (want - d >= floor && fits(lines, from, want - d)) found = want - d
      else if (want + d >= floor && fits(lines, from, want + d)) found = want + d
    }
    if (found < 0) return null
    lines.splice(found, from.length, ...to)
    shift = found - hunk.at + to.length - from.length
    floor = found + to.length
  }
  return lines.join(eol)
}

// ── Words in code ────────────────────────────────────────────────────────────

/** The ways one piece of text is written in a website's code. */
function spellings(text: string): string[] {
  const html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return [
    ...new Set([
      text,
      text.replace(/\\/g, '\\\\').replace(/'/g, "\\'"),
      text.replace(/\\/g, '\\\\').replace(/"/g, '\\"'),
      html,
      html.replace(/"/g, '&quot;'),
      html.replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
      html.replace(/'/g, '&apos;'),
      html.replace(/’/g, '&rsquo;').replace(/'/g, '&apos;').replace(/"/g, '&quot;'),
    ]),
  ]
}

/** Whether code holds these words, however they are written in it. */
export function codeHolds(code: string, words: string): boolean {
  return spellings(words.trim()).some((s) => s.length > 0 && code.includes(s))
}

/**
 * `words` written so they are only words where they go: inside the quotes
 * (or the tag) around `at`. Null where that can't be told safely.
 */
function written(code: string, at: number, end: number, words: string): string | null {
  const before = code[at - 1] ?? ''
  const after = code[end] ?? ''
  const html = words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  if (/[\r\n]/.test(words)) return null
  if ((before === '"' || before === "'") && after === before) {
    // content="…" in markup: no backslashes there.
    if (code[at - 2] === '=') return before === '"' ? html.replace(/"/g, '&quot;') : html.replace(/'/g, '&#39;')
    const slashed = words.replace(/\\/g, '\\\\')
    return before === '"' ? slashed.replace(/"/g, '\\"') : slashed.replace(/'/g, "\\'")
  }
  if (before === '`' && after === '`') return words.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
  if (before === '>' || after === '<') return html.replace(/\{/g, '&#123;').replace(/\}/g, '&#125;')
  // Bare text (front matter, Markdown): only words that can't mean anything else there.
  return /[:#"'`\\{}<>&|[\]]/.test(words) ? null : words
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Where these words stand in code, whole: never inside a longer word, and an
 * address ("/shop") only as all of what its quotes or brackets hold, so
 * "/shop/roses" and "</a>" are not it.
 */
function finder(words: string): RegExp | null {
  const text = words.trim()
  const ways = spellings(text).filter(Boolean).sort((a, b) => b.length - a.length).map(escaped).join('|')
  if (!ways) return null
  return text.startsWith('/') ? new RegExp(`(?<=["'\`(])(?:${ways})(?=["'\`)])`, 'g') : new RegExp(`(?<![\\p{L}\\p{N}])(?:${ways})(?![\\p{L}\\p{N}])`, 'gu')
}

/** `code` with every place the old words stand now holding the new ones, or null when they aren't there or can't be swapped safely. */
export function swapWords(code: string, from: string, to: string): string | null {
  const find = finder(from)
  if (!find) return null
  let out = ''
  let last = 0
  for (const m of code.matchAll(find)) {
    const next = written(code, m.index, m.index + m[0].length, to.trim())
    if (next === null) return null
    out += code.slice(last, m.index) + next
    last = m.index + m[0].length
  }
  return last ? out + code.slice(last) : null
}

/**
 * A commit's patch with new words in the lines it adds, and in no other line.
 * Null when they aren't there, can't be written safely, or when it can't be
 * told which of several places are the patch's own work: the lines it takes
 * out held the same words already.
 */
export function rewordPatch(patch: string, from: string, to: string): string | null {
  const find = finder(from)
  if (!find) return null
  const lines = patch.split('\n')
  const count = (sign: string) => lines.reduce((n, l) => n + (l.startsWith(sign) ? [...l.slice(1).matchAll(find)].length : 0), 0)
  const added = count('+')
  if (!added || (added > 1 && count('-') > 0)) return null
  let safe = true
  const out = lines.map((l) => {
    if (!l.startsWith('+') || ![...l.slice(1).matchAll(find)].length) return l
    const next = swapWords(l.slice(1), from, to)
    safe &&= next !== null
    return `+${next}`
  })
  return safe ? out.join('\n') : null
}
