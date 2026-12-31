/**
 * Which replies fold, and into what (split-long-reply.ts): past 24 lines
 * between the first line and the closing question, or a piece with one title
 * over all of it and 12 lines or more under that. Made-up samples only.
 */
import { describe, expect, it } from 'vitest'
import { countReplyLines, FOLD_LINES, LINE_CHARS, replyDocumentSize, splitLongReply, TITLED_FOLD_LINES } from '../split-long-reply'
import { splitLongReplyFirstRule } from '../split-long-reply-first-rule'
import * as s from './long-reply-samples'

const OPEN = { lead: null, doc: null, tail: null }
const { paragraph, LEAD, QUESTION } = s
const bullets = (n: number) => Array.from({ length: n }, (_, i) => `- point ${i + 1}`).join('\n')

describe('every kind of reply', () => {
  it.each([
    ['a short list', s.FIVE_BULLETS],
    ['a few paragraphs', s.FEW_PARAGRAPHS],
    ['a short email in the reply', s.SHORT_EMAIL],
    ['short code and a note', s.SHORT_CODE],
    ['a short table', s.SHORT_TABLE],
  ])('%s stays open', (_, text) => {
    expect(splitLongReply(text)).toEqual(OPEN)
  })

  it.each([
    ['a long list', s.LONG_LIST, null, '14 items'],
    ['long plain text', s.LONG_TEXT, null, '2 min read'],
    ['a titled report', s.TITLED_REPORT, 'Northwind: where we stand', '1 min read'],
    ['a long email', s.LONG_EMAIL, 'A trial for Brightline Dental', '1 min read'],
    ['long code', s.LONG_CODE, null, '64 lines of code'],
    ['a long table', s.LONG_TABLE, null, '31 rows'],
  ])('%s folds between the first line and the question', (_, text, title, size) => {
    const { lead, doc, tail } = splitLongReply(text)
    expect(lead).toBe(LEAD)
    expect(tail).toBe(QUESTION)
    expect(doc?.title).toBe(title)
    expect(replyDocumentSize(doc!.body)).toBe(size)
    // Nothing is lost, and the title isn't said twice.
    expect(doc!.body).not.toContain(QUESTION)
    if (title) expect(doc!.body).not.toContain(title)
  })
})

describe('the two limits', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `- point ${i}`).join('\n')

  it('24 lines stay open and 25 fold, whatever they are; the first line and the question don’t count', () => {
    expect([FOLD_LINES, TITLED_FOLD_LINES, LINE_CHARS]).toEqual([24, 12, 75])
    expect(splitLongReply(`${LEAD}\n\n${lines(24)}\n\n${QUESTION}`)).toEqual(OPEN)
    expect(splitLongReply(`${LEAD}\n\n${lines(25)}\n\n${QUESTION}`).doc?.body).toBe(lines(25))
  })

  it('under a title, 11 lines stay open and 12 fold', () => {
    for (const title of ['## Plan', '**Plan**', 'Subject: Plan', '**Subject:** Plan']) {
      expect(splitLongReply(`${LEAD}\n\n${title}\n\n${lines(11)}`), title).toEqual(OPEN)
      expect(splitLongReply(`${LEAD}\n\n${title}\n\n${lines(12)}`).doc, title).toEqual({ title: 'Plan', body: lines(12) })
    }
  })

  it('a line is 75 characters as read: no blank lines, fences, rules, markers or link addresses', () => {
    expect(countReplyLines('a'.repeat(75))).toBe(1)
    expect(countReplyLines('a'.repeat(76))).toBe(2)
    expect(countReplyLines(`- **${'a'.repeat(75)}**`)).toBe(1)
    expect(countReplyLines(`[Open it](https://example.com/${'x'.repeat(200)})`)).toBe(1)
    expect(countReplyLines('One.\n\n---\n\nTwo.\n<!-- proposal:abc -->')).toBe(2)
    expect(countReplyLines('```\na\n\nb\n```')).toBe(3)
    expect(countReplyLines('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(2)
  })
})

describe('what counts as a title', () => {
  const body = paragraph(13)
  it('a section among others is not one: the reply folds only past 24 lines, its first section inside', () => {
    expect(splitLongReply(`${LEAD}\n\n## Delivery\n\n${paragraph(7)}\n\n## Price\n\n${paragraph(7)}`)).toEqual(OPEN)
    expect(splitLongReply(`${LEAD}\n\n**Delivery**\n${paragraph(7)}\n\n**Price**\n${paragraph(7)}`)).toEqual(OPEN)
    const { doc } = splitLongReply(`${LEAD}\n\n## Delivery\n\n${paragraph(13)}\n\n## Price\n\n${paragraph(13)}`)
    expect(doc?.title).toBeNull()
    expect(doc?.body.startsWith('## Delivery')).toBe(true)
  })

  it('it can open the reply, or sit right under the first line', () => {
    expect(splitLongReply(`**The keeper**\n\n${body}`)).toEqual({ lead: null, doc: { title: 'The keeper', body }, tail: null })
    expect(splitLongReply(`Here is the draft:\n**Subject:** The date\n\n${body}`)).toEqual({ lead: 'Here is the draft:', doc: { title: 'The date', body }, tail: null })
  })

  it('an email keeps its other header lines, and the rules round it go', () => {
    const { doc, tail } = splitLongReply(`${LEAD}\n\n---\n\n**To:** dana@example.com\n**Subject:** The date\n\n${body}\n\n---\n\n${QUESTION}`)
    expect(doc).toEqual({ title: 'The date', body: `**To:** dana@example.com\n\n${body}` })
    expect(tail).toBe(QUESTION)
  })

  it('a # inside code, bold words in a line and a whole bold paragraph are not', () => {
    expect(splitLongReply(`${LEAD}\n\n\`\`\`sh\n# Setup\n${'ls\n'.repeat(14)}\`\`\``)).toEqual(OPEN)
    expect(splitLongReply(`${LEAD}\n\n**Note:** ${body}`)).toEqual(OPEN)
    expect(splitLongReply(`${LEAD}\n\n**${body}**`)).toEqual(OPEN)
  })
})

describe('the talk stays in the chat', () => {
  const long = paragraph(26)
  it('a first line with its list right under it', () => {
    const list = Array.from({ length: 25 }, (_, i) => `- point ${i}`).join('\n')
    expect(splitLongReply(`Here is what is open:\n${list}\n${QUESTION}`)).toEqual({ lead: 'Here is what is open:', doc: { title: null, body: list }, tail: QUESTION })
  })

  it('the first sentence of a long opening paragraph, the question that ends a long closing one', () => {
    const { lead, doc, tail } = splitLongReply(`The date moved. ${long}\n\n${paragraph(6)} ${QUESTION}`)
    expect(lead).toBe('The date moved.')
    expect(doc?.body).toBe(`${long}\n\n${paragraph(6)}`)
    expect(tail).toBe(QUESTION)
  })

  it('a question in bold, or with an emoji after it', () => {
    expect(splitLongReply(`${LEAD}\n\n${long}\n\n**${QUESTION}**`).tail).toBe(`**${QUESTION}**`)
    expect(splitLongReply(`${LEAD}\n\n${long}\n\n${QUESTION} 🙂`).tail).toBe(`${QUESTION} 🙂`)
  })

  it('never splits a code block on its blank lines', () => {
    const code = '```ts\nconst a = 1\n\nconst b = 2\n```'
    expect(splitLongReply(`${LEAD}\n\n${code}\n\n${long}`).doc?.body.startsWith(code)).toBe(true)
  })
})

describe('how much is inside', () => {
  it('counts outer items only, and a mix by its reading time', () => {
    expect(replyDocumentSize('- a\n  - b\n  - c\n- d')).toBe('2 items')
    expect(replyDocumentSize(`${paragraph(10)}\n\n- a\n- b`)).toBe('1 min read')
  })
})

describe('while the reply is arriving', () => {
  it.each(Object.entries(s).filter((e): e is [string, string] => typeof e[1] === 'string'))('%s folds at most once, and never one that ends open', (_, text) => {
    const ends = !!splitLongReply(text).doc
    let folded = false
    for (let i = 1; i <= text.length; i += 7) {
      const now = !!splitLongReply(text.slice(0, i), { arriving: true }).doc
      if (folded) expect(now).toBe(true)
      folded = now
    }
    if (folded) expect(ends).toBe(true)
  })

  it('a section that may turn out to be one of several waits', () => {
    const text = `${LEAD}\n\n## Delivery\n\n${paragraph(14)}\n\nMore.`
    expect(splitLongReply(text, { arriving: true })).toEqual(OPEN)
    expect(splitLongReply(text).doc?.title).toBe('Delivery')
  })

  it.each([
    ['a section with parts of its own', `Two ways:\n\n${['A', 'B'].map((o) => `## Option ${o}\n\n### Pros\n\n${bullets(8)}\n\n### Cons\n\n${bullets(8)}`).join('\n\n')}`],
    ['two drafts', `Two drafts:\n\n${[1, 2].map((n) => `**Subject: Draft ${n}**\n\n${paragraph(13)}`).join('\n\n')}`],
    ['a question right under a list', `Here:\n\n${bullets(24)}\nWhich one?`],
    ['a title, a list and a question right under it', `Here:\n\n# Plan\n\n${bullets(11)}\nWhich one?`],
  ])('%s never folds and opens again', (_, text) => {
    let folded = false
    for (let i = 1; i <= text.length; i++) {
      const now = !!splitLongReply(text.slice(0, i), { arriving: true }).doc
      if (folded) expect(now, text.slice(0, i).slice(-40)).toBe(true)
      folded = now
    }
    if (folded) expect(splitLongReply(text).doc).not.toBeNull()
  })
})

describe('what is easy to misread', () => {
  it('a question in another script stays in the chat', () => {
    expect(splitLongReply(`你好。\n\n${bullets(30)}\n\n要继续吗？`).tail).toBe('要继续吗？')
  })

  it('a table without its outer pipes is a table, its last row not the question', () => {
    const rows = Array.from({ length: 30 }, (_, i) => `row ${i} | ok?`)
    const { doc, tail } = splitLongReply(['Here:', '', 'name | state', '--- | ---', ...rows].join('\n'))
    expect(tail).toBeNull()
    expect(replyDocumentSize(doc!.body)).toBe('30 rows')
    expect(doc!.body.startsWith('name | state')).toBe(true)
  })

  it('a reply stopped inside a code block: its last line is code, not the question', () => {
    const { doc, tail } = splitLongReply(`Here:\n\n\`\`\`\n${bullets(30)}\n\nwhy?`)
    expect(tail).toBeNull()
    expect(doc!.body.endsWith('why?')).toBe(true)
  })

  it('a long run of spaces or brackets takes no time', () => {
    const start = performance.now()
    for (const line of [`# a${' '.repeat(20_000)}x`, `Subject: a${' '.repeat(20_000)}x`, '['.repeat(50_000)]) {
      splitLongReply(`Here:\n\n${line}\n\n${bullets(30)}`)
      splitLongReplyFirstRule(`${line}\n\n${bullets(30)}`)
    }
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})
