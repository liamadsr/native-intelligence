import { describe, expect, it } from 'vitest'
import { indexScript, linesOf } from '../follow'
import { inlineTokens, markdownLines, plainOf } from '../script-markdown'

const SCRIPT = `# Launch plan
Hi, I'm Sam & today **we ship** the new *pipeline* view.
- Drag a deal between stages
- [ ] Show the filter
* [x] Show the \`stage\` filter
2) Open [the board](https://example.com)
> Questions? Ask away.

---
\`\`\`
npm run dev
\`\`\`
Plain line, nothing to draw.`

describe('a script pasted as markdown', () => {
  it('keeps one line per line, with how each looks and its words alone', () => {
    expect(markdownLines(SCRIPT)).toEqual([
      { text: 'Launch plan', kind: 'h1' },
      { text: "Hi, I'm Sam & today we ship the new pipeline view.", md: "Hi, I'm Sam & today **we ship** the new *pipeline* view." },
      { text: 'Drag a deal between stages', kind: 'bullet' },
      { text: 'Show the filter', kind: 'task' },
      { text: 'Show the stage filter', kind: 'done', md: 'Show the `stage` filter' },
      { text: 'Open the board', kind: 'number', n: 2, md: 'Open [the board](https://example.com)' },
      { text: 'Questions? Ask away.', kind: 'quote' },
      { text: '', kind: 'rule' },
      { text: 'npm run dev', kind: 'code' },
      { text: 'Plain line, nothing to draw.' },
    ])
  })

  it('leaves a plain script as it was: one { text } per line', () => {
    expect(linesOf('First line.\n\n  Second line, with 25% more.  \r\nThird')).toEqual([{ text: 'First line.' }, { text: 'Second line, with 25% more.' }, { text: 'Third' }])
  })

  it('reads headings of every depth, closing hashes and a code block left open', () => {
    expect(markdownLines('## Two ##\n### Three\n###### Six\n```js\nconst a = 1')).toEqual([
      { text: 'Two', kind: 'h2' }, { text: 'Three', kind: 'h3' }, { text: 'Six', kind: 'h3' }, { text: 'const a = 1', kind: 'code' },
    ])
  })

  it('gives following the words only, never the marks', () => {
    const index = indexScript(linesOf('**Every** column is a [stage](https://example.com)\n---\n- _Drag_ a deal'))
    expect(index.tokens.map((t) => t.word)).toEqual(['every', 'column', 'is', 'a', 'stage', 'drag', 'a', 'deal'])
    expect(index.lineStart).toEqual([0, 5, 5])
  })

  it('drops tags and keeps a picture’s words', () => {
    expect(plainOf(inlineTokens('Say <b>hello</b> to ![the team](t.png)'))).toBe('Say hello to the team')
  })
})
