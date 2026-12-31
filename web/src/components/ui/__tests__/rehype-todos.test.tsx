// @vitest-environment jsdom
/** To-dos in rendered markdown get the markup of the app's one checkbox (styles/todo-checkbox.css), read-only. */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../markdown'

function render(md: string) {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<Markdown>{md}</Markdown>)
  return host
}
const words = (li: Element) => li.querySelector(':scope > div > p')
const box = (li: Element) => li.querySelector<HTMLInputElement>(':scope > label > input + span')!.previousElementSibling as HTMLInputElement

describe('to-dos in markdown', () => {
  it('draws each as a read-only box, checked or not, named by its words', () => {
    const items = [...render('- [ ] Price list\n- [x] Photos').querySelectorAll('ul.ni-todos > li.ni-todo')]
    expect(items.map((li) => words(li)?.textContent)).toEqual(['Price list', 'Photos'])
    expect(items.map((li) => box(li).checked)).toEqual([false, true])
    expect(items.every((li) => box(li).disabled)).toBe(true)
    expect(items.map((li) => box(li).getAttribute('aria-label'))).toEqual(['Price list', 'Photos'])
  })

  it('keeps links, bold and code in the words, in one piece', () => {
    const li = render('- [ ] Ask **Lena** about [the form](https://example.com) and `npm test` today').querySelector('li')!
    expect(li.querySelectorAll(':scope > div > p')).toHaveLength(1)
    expect(words(li)!.textContent).toBe('Ask Lena about the form and npm test today')
    expect(words(li)!.querySelector('strong')).not.toBeNull()
    expect(words(li)!.querySelector('a')).not.toBeNull()
  })

  it('puts a list inside an item under its words, three deep', () => {
    const host = render('- [x] One\n  - [ ] Two\n    - [x] Three')
    const deep = host.querySelector('.ni-todo > div > .ni-todos > .ni-todo > div > .ni-todos > .ni-todo')!
    expect(words(deep)?.textContent).toBe('Three')
    expect(box(host.querySelector('.ni-todo')!).getAttribute('aria-label')).toBe('One')
  })

  it('draws a loose list the same, its later paragraphs under the words', () => {
    const host = render('- [ ] One\n\n  More about it.\n\n- [x] Two')
    const [one, two] = host.querySelectorAll('.ni-todo')
    expect([...one.querySelectorAll(':scope > div > p')].map((p) => p.textContent)).toEqual(['One', 'More about it.'])
    expect(box(two).checked).toBe(true)
  })

  it('leaves plain and numbered lists alone, and takes to-dos inside them', () => {
    const host = render('1. First\n   - [ ] Inside\n2. Second\n\n- Plain')
    expect(host.querySelectorAll('.ni-todo')).toHaveLength(1)
    expect(host.querySelector('ol')!.className).not.toContain('ni-todos')
    expect(host.querySelector('ol > li > .ni-todos > .ni-todo')).not.toBeNull()
  })
})
