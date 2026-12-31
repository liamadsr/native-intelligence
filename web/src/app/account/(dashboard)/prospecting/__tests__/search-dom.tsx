/** Mounting and pressing things, for the tests of the first page. */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

let root: Root | null = null
export let container: HTMLDivElement

export async function mount(node: ReactNode) {
  if (!root) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  }
  await act(async () => root!.render(node))
}

export function unmount() {
  act(() => root?.unmount())
  root = null
  container?.remove()
}

/** Everything on the page, sheets and dialogs too. */
export const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

export const button = (label: string, scope: ParentNode = document.body) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((b) => (b.textContent ?? '').trim() === label)

export async function click(el: Element | null | undefined) {
  if (!el) throw new Error('nothing to click')
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await act(async () => {})
}

export async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

export async function key(el: Element, name: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }))
  })
}
