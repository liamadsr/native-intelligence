/** New words in a fix's own lines, and nowhere else (patch.ts), and what a small fix may not bring in (branch.ts). */
import { describe, expect, it } from 'vitest'
import { addsMore, type ChangeCommit } from '../branch'
import { applyPatch, rewordPatch, swapWords } from '../patch'

const NAV = '<nav><a href="/">Home</a> <a href="/shop">Shop</a> <a href="/shop/roses">Roses</a> <a href="/shopping-tips">Tips</a></nav>'

describe('new words', () => {
  it('an address is swapped whole: not in a longer one, and not in a closing tag', () => {
    expect(swapWords(NAV, '/', '/contact')).toBe(NAV.replace('href="/"', 'href="/contact"'))
    expect(swapWords(NAV, '/shop', '/menu')).toBe(NAV.replace('href="/shop"', 'href="/menu"'))
  })

  it('words are swapped whole, in each way the code spells them', () => {
    expect(swapWords('<p>Flowers and Wildflowers</p>', 'flowers', 'x')).toBeNull()
    expect(swapWords('<title>Cut &amp; Tied</title>\n<meta content="Cut &amp; Tied">', 'Cut & Tied', 'Tied "by hand"')).toBe('<title>Tied "by hand"</title>\n<meta content="Tied &quot;by hand&quot;">')
  })

  it('only the lines the fix added change; the same words in the page stay', () => {
    const before = '<head>\n</head>\n<h1>Wedding Flowers</h1>\n<a href="/weddings">Wedding Flowers</a>'
    const patch = '@@ -1,3 +1,4 @@\n <head>\n+<title>Wedding Flowers</title>\n </head>\n <h1>Wedding Flowers</h1>'
    expect(applyPatch(before, rewordPatch(patch, 'Wedding Flowers', 'Weddings by Jane')!)).toBe(before.replace('<head>', '<head>\n<title>Weddings by Jane</title>'))
  })

  it('refuses when it can’t tell which one is the fix’s', () => {
    const patch = (old: string, now: string) => `@@ -1 +1 @@\n-${old}\n+${now}`
    expect(rewordPatch(patch('<a href="/">Home</a> <a href="/gone">Order</a>', '<a href="/">Home</a> <a href="/">Order</a>'), '/', '/shop')).toBeNull()
    // Two links that both went to the gone page are both the fix's.
    expect(rewordPatch(patch('<a href="/gone">A</a> <a href="/gone">B</a>', '<a href="/new">A</a> <a href="/new">B</a>'), '/new', '/shop')).toContain('+<a href="/shop">A</a> <a href="/shop">B</a>')
  })
})

describe('what a small fix may not bring in', () => {
  const commit = (path: string, patch: string | null): ChangeCommit => ({ sha: 'a'.repeat(40), message: '[fix:1.1]', parents: 1, fix: 1, place: 1, files: [{ path, from: null, status: 'modified', blob: null, patch }] })
  const known = new Set(['www.fernhillflowers.example'])
  it.each([
    ['a script', 'index.html', '@@ -1 +1,2 @@\n a\n+<script src="/x.js"></script>'],
    ['an address outside the site', 'index.html', '@@ -1 +1,2 @@\n a\n+<a href="https://elsewhere.example/">x</a>'],
    ['a build file', 'web/package.json', '@@ -1 +1 @@\n-a\n+b'],
    ['a workflow', '.github/workflows/x.yml', '@@ -1 +1 @@\n-a\n+b'],
    ['lines nobody can see', 'index.html', null],
  ])('%s', (_, path, patch) => expect(addsMore([commit(path, patch)], known)).toBe(true))
  it('words, the site’s own address, and a script that was there already are fine', () => {
    expect(addsMore([commit('index.html', '@@ -1 +1 @@\n-<script>a</script><title>a</title>\n+<script>a</script><title>https://www.fernhillflowers.example</title>')], known)).toBe(false)
  })
})
