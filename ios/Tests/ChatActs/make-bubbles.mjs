// Makes bubbles.json: made-up answers, each with the bubbles the WEBSITE's own code draws for it
// (web/src/lib/chat/message-bubbles.ts). The phone's copy of that rule is tested against them.
// Run it again when the website's rule changes:  node Tests/ChatActs/make-bubbles.mjs   (Node 24)
import { registerHooks } from 'node:module'
import { existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('.') && context.parentURL) {
      const url = new URL(name + '.ts', context.parentURL)
      if (existsSync(fileURLToPath(url))) return { url: url.href, format: 'module-typescript', shortCircuit: true }
    }
    return next(name, context)
  },
})
const { messageBubbles, REPLY_FOLD_RULE } = await import(new URL('../../../web/src/lib/chat/message-bubbles.ts', import.meta.url))

let seed = 7
const roll = (n) => (seed = (seed * 48271) % 2147483647) % n
const pick = (list) => list[roll(list.length)]
const sentence = ['The tulips went first.', 'Harbor Road is out of peonies, so the van goes there on Friday.', '“Send it Friday,” she wrote.', 'It costs $4.10 a stem, e.g. 60 cents more than last week!', 'Nora said **yes** and `sku-14` is the one.', 'Ça va être prêt à temps.', 'See [the price list](https://fernhill.example/prices "Prices") first.']
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const para = () => many(1 + roll(9), () => pick(sentence)).join(' ')
const block = [
  para,
  () => many(2 + roll(14), (i) => `${pick(['-', '*', `${i + 1}.`])} ${pick(sentence)}`).join('\n'),
  () => ['| Flower | Price |', '|---|--:|', ...many(2 + roll(10), (i) => `| Rose ${i} | $${i} |`)].join('\n'),
  () => ['Flower | Price', '--- | ---', ...many(2 + roll(10), (i) => `Rose ${i} | $${i}`)].join('\n'),
  () => ['```js', ...many(2 + roll(16), (i) => (i % 5 === 3 ? '' : `const a${i} = ${i}`)), '```'].join('\n'),
  () => `${pick(['#', '##', '###'])} ${pick(['Plan for the week', 'Prices ##', '**Shops**:'])}`,
  () => pick(['**Plan for Friday**', '__Prices:__', '**Shops** :']),
  () => '---',
  () => `> ${para()}`,
  () => `Subject: Tables for Friday\nTo: victor@hale.example\n\n${para()}`,
  () => `${para()}\n- one\n- two\nShould I send it?`,
  () => `Three things are open:\n- ${pick(sentence)}\n- ${pick(sentence)}`,
  () => `<!-- card:4 -->\n${para()}`,
]
const ends = ['Should I ask Hollis Farm for a price?', 'Want me to book it? 🙂', '**Shall I?**', `${para()} Is that right?`, 'Done.', '']
const answers = ['', '  \n ', 'Yes.', 'Should I ask Hollis Farm?', '```\nopen code', '# Only a title', '---', 'One\r\n\r\nTwo?']
for (let i = 0; i < 260; i++) answers.push([...many(1 + roll(9), () => pick(block)()), pick(ends)].filter(Boolean).join('\n\n'))

const cases = answers.map((text) => ({ text, bubbles: messageBubbles({ role: 'assistant', parts: [{ type: 'text', text }] }) }))
const folded = cases.filter((c) => c.bubbles[0] !== c.text).length
writeFileSync(new URL('./bubbles.json', import.meta.url), JSON.stringify({ rule: REPLY_FOLD_RULE, cases }, null, 0) + '\n')
console.log(`${cases.length} answers, ${folded} of them folded, rule ${REPLY_FOLD_RULE}`)
