// @vitest-environment jsdom
/** The wide layout's "+" (../composer-plus-menu): files, a folder on the Mac, and Start capture while nothing records. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const h = vi.hoisted(() => ({ desktop: false }))
vi.mock('@/components/desktop-titlebar', () => ({ useIsDesktop: () => h.desktop }))
vi.mock('@/lib/hotkeys', () => ({ useModKeyLabel: (key: string) => `⌘${key}` }))

import type { ComposerRecording } from '../composer-capture-button'
import { ComposerPlusMenu, type ComposerPlusMenuProps } from '../composer-plus-menu'

let root: Root
let host: HTMLElement
const start = vi.fn()
const files = vi.fn()
const pickFolder = vi.fn()
const folder = { picking: false, pick: pickFolder }

function Host(props: Omit<ComposerPlusMenuProps, 'open' | 'onOpenChange'>) {
  const [open, setOpen] = useState(false)
  return <ComposerPlusMenu {...props} open={open} onOpenChange={setOpen} />
}
const render = (rec: object = {}, over: Partial<ComposerPlusMenuProps> = {}) =>
  act(async () => root.render(<Host recording={{ isRecording: false, isStarting: false, startRecording: start, ...rec } as unknown as ComposerRecording} onPickFiles={files} folder={null} {...over} />))
const plus = () => host.querySelector('button')!
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
const labels = () => items().map((i) => i.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  h.desktop = false
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('the wide layout’s "+"', () => {
  it('uploads a file or starts a capture, from the keyboard, and hands the focus back', async () => {
    await render()
    await key(plus(), 'Enter')
    expect(labels()).toEqual(['Upload file', 'Start captureMic only'])
    await key(document.activeElement!, 'Escape')
    expect(items()).toHaveLength(0)
    await vi.waitFor(() => expect(document.activeElement).toBe(plus()))
    await key(plus(), 'Enter')
    await act(async () => items()[0]!.click())
    expect(files).toHaveBeenCalledTimes(1)
    await key(plus(), 'Enter')
    await act(async () => items()[1]!.click())
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('on the desktop: the folder too, and the capture shortcut', async () => {
    h.desktop = true
    await render({}, { folder })
    await key(plus(), 'Enter')
    expect(labels()).toEqual(['Upload file', 'Select folder…', 'Start capture⌘N'])
    await act(async () => items()[1]!.click())
    expect(pickFolder).toHaveBeenCalledTimes(1)
  })

  it('while one starts: "Starting…", disabled', async () => {
    await render({ isStarting: true })
    await key(plus(), 'Enter')
    expect(labels()).toEqual(['Upload file', 'Starting…'])
    expect(items()[1]!.hasAttribute('data-disabled')).toBe(true)
  })

  it('recording: opens the file picker itself, the same button, keeping the focus', async () => {
    await render()
    const before = plus()
    before.focus()
    await render({ isRecording: true })
    expect(plus()).toBe(before)
    expect(document.activeElement).toBe(before)
    expect(before.getAttribute('aria-label')).toBe('Upload file')
    expect(before.hasAttribute('aria-haspopup')).toBe(false)
    await act(async () => before.click())
    await key(before, 'Enter')
    expect(files).toHaveBeenCalledTimes(2)
    expect(items()).toHaveLength(0)
  })

  it('recording on the desktop: a menu still, with no Start capture', async () => {
    await render({ isRecording: true }, { folder })
    await key(plus(), 'Enter')
    expect(labels()).toEqual(['Upload file', 'Select folder…'])
  })

  it('Code: Start capture alone, and nothing while recording', async () => {
    await render({}, { onPickFiles: null })
    await key(plus(), 'Enter')
    expect(labels()).toEqual(['Start captureMic only'])
    await render({ isRecording: true }, { onPickFiles: null })
    expect(host.querySelector('button')).toBeNull()
    await render({}, { onPickFiles: null })
    expect(items()).toHaveLength(0)
  })
})
