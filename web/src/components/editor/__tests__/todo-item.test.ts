// @vitest-environment jsdom
/** The editor's to-dos (../todo-item), on a real TipTap editor: the one checkbox's markup, its name, read-only, focus and undo. */
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TodoItem, TodoList } from '../todo-item'

let editor: Editor | null = null
afterEach(() => { editor?.destroy(); editor = null; document.body.innerHTML = '' })

const todo = (text: string, checked = false, inside: object[] = []) =>
  ({ type: 'taskItem', attrs: { checked }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }, ...inside] })
const list = (...items: object[]) => ({ type: 'taskList', content: items })

function mount(content: object, editable = true) {
  const element = document.body.appendChild(document.createElement('div'))
  editor = new Editor({ element, extensions: [StarterKit, TodoList, TodoItem], content: { type: 'doc', content: [content] }, editable })
  return editor
}
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('ul.ni-todos > li.ni-todo > label > input')]
const checked = (e: Editor) => e.getJSON().content![0].content!.map((n) => n.attrs!.checked)
const frames = async (n: number) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)) }

describe('to-dos in the editor', () => {
  it('names each box by its own words, and follows them', () => {
    const e = mount(list(todo('Price list', false, [list(todo('Inside', true))])))
    expect(boxes().map((b) => b.getAttribute('aria-label'))).toEqual(['Price list', 'Inside'])
    expect(boxes().map((b) => b.checked)).toEqual([false, true])
    e.commands.insertContentAt(3, 'New ')
    expect(boxes()[0].getAttribute('aria-label')).toBe('New Price list')
  })

  it('checks with a press, keeps the box, and undo takes it back', () => {
    const e = mount(list(todo('One'), todo('Two')))
    const before = boxes()[0]
    before.click()
    expect(checked(e)).toEqual([true, false])
    expect(boxes()[0]).toBe(before)
    e.commands.undo()
    expect(checked(e)).toEqual([false, false])
    expect(boxes()[0]).toBe(before)
    expect(before.checked).toBe(false)
  })

  it('keeps the focus on the box when it was checked with the keyboard', async () => {
    mount(list(todo('One')))
    boxes()[0].focus()
    boxes()[0].click() // Space on a focused box is a click.
    await frames(4)
    expect(document.activeElement).toBe(boxes()[0])
  })

  it('keeps its keys to itself: none edits the text, and undo still works', () => {
    const e = mount(list(todo('One'), todo('Two'), todo('Three')))
    e.commands.setTextSelection({ from: 10, to: 12 })
    const before = JSON.stringify(e.getJSON())
    const press = (key: string, more = {}) => boxes()[2].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
    for (const key of ['Tab', 'Enter', 'Backspace', 'Delete']) press(key)
    expect(JSON.stringify(e.getJSON())).toBe(before)
    boxes()[2].click()
    expect(checked(e)).toEqual([false, false, true])
    press('z', { ctrlKey: true, keyCode: 90 })
    expect(checked(e)).toEqual([false, false, false])
  })

  it('is disabled in a read-only editor, and follows it being locked and unlocked', () => {
    const e = mount(list(todo('One')), false)
    expect(boxes()[0].disabled).toBe(true)
    boxes()[0].click()
    expect(checked(e)).toEqual([false])
    e.setEditable(true)
    expect(boxes()[0].disabled).toBe(false)
    e.setEditable(false)
    expect(boxes()[0].disabled).toBe(true)
  })
})
