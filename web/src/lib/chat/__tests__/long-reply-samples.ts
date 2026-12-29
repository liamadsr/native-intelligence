/** Made-up replies, one of each kind the fold rule meets (split-long-reply.ts). */

/** A paragraph of about `lines` lines of 75 characters. */
export const paragraph = (lines: number, start = 'The') => `${start} ${'studio order moved again this week '.repeat(Math.ceil((lines * 75) / 35))}`.slice(0, lines * 75 - 4).trimEnd() + '.'

export const LEAD = 'Here is where the spring order stands.'
export const QUESTION = 'Want me to write to Lena?'

const between = (...blocks: string[]) => [LEAD, ...blocks, QUESTION].join('\n\n')
const items = (n: number, lines: number) => Array.from({ length: n }, (_, i) => `${i + 1}. **Item ${i + 1}:** ${paragraph(lines, 'a').slice(0, lines * 75 - 20)}`).join('\n')
const code = (n: number) => ['```ts', ...Array.from({ length: n }, (_, i) => (i === 5 ? '' : `const step${i} = ${i}`)), '```'].join('\n')
const table = (rows: number) => ['| Order | Customer | Total |', '| --- | --- | --- |', ...Array.from({ length: rows }, (_, i) => `| ${1000 + i} | Customer ${i} | $84 |`)].join('\n')

/** Folded under the first rule (its text passed 500 characters); one bubble now. */
export const FIVE_BULLETS = between(items(5, 2).replace(/^\d+\./gm, '-'))
export const LONG_LIST = between(items(14, 2))
export const FEW_PARAGRAPHS = between(paragraph(6), paragraph(6), paragraph(6))
export const LONG_TEXT = between(...Array.from({ length: 6 }, () => paragraph(6)))
export const TITLED_REPORT = between('# Northwind: where we stand', '## The delivery', paragraph(5), '## The price', paragraph(5), '## Next', paragraph(5))
export const SHORT_EMAIL = between('**Subject: The new date**', 'Hi Dana,', paragraph(3), 'Best,\nAlex')
export const LONG_EMAIL = between('**Subject: A trial for Brightline Dental**', 'Hi Dana,', paragraph(6), paragraph(6), paragraph(3), 'Best,\nAlex')
export const SHORT_CODE = between(code(13), 'It runs once a day.')
export const LONG_CODE = between(code(64))
export const SHORT_TABLE = between(table(7))
export const LONG_TABLE = between(table(31))
