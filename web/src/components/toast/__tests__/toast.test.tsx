// @vitest-environment jsdom
import { act } from 'react'
import { Bell } from 'lucide-react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast, toastDuration } from '@/lib/toast'
import { AppToaster } from '../app-toaster'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
/** In steps: React holds what a timer changed until act() returns, and leaving takes a few of them. */
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) await act(() => vi.advanceTimersByTimeAsync(Math.min(100, ms - t)))
}
const card = (text: string) => all('.ni-toast').find((c) => c.querySelector('.ni-toast-words > div')?.textContent === text) ?? null
const button = (name: string) => all('.ni-toast button').find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!
const close = (text: string) => card(text)!.querySelector<HTMLElement>('[aria-label="Close"]')!
const click = (el: HTMLElement) => act(() => el.click())
/** React hears enter and leave through over and out. */
const point = (el: HTMLElement, on: boolean) => act(() => void el.dispatchEvent(new MouseEvent(on ? 'pointerover' : 'pointerout', { bubbles: true })))
/** Shown, and past its arrival. */
const show = async (fn: () => void) => {
  act(fn)
  await wait(20)
}

beforeEach(() => {
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<AppToaster />))
})
afterEach(async () => {
  act(() => void toast.dismiss())
  await wait(1000)
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('how long a message stays', () => {
  const action = { label: 'Try again', onClick: () => {} }
  it('goes by kind; a fix waits; a call’s own time wins, but for working', () => {
    expect(toastDuration('done', { action })).toBe(6_000)
    expect(toastDuration('note')).toBe(6_000)
    expect(toastDuration('error')).toBe(10_000)
    expect(toastDuration('warning')).toBe(10_000)
    expect(toastDuration('news')).toBe(10_000)
    expect(toastDuration('error', { action })).toBe(Infinity)
    expect(toastDuration('error', { duration: 3_000 })).toBe(3_000)
    expect(toastDuration('working', { duration: 3_000 })).toBe(Infinity)
  })

  it('leaves when its time is up, and says so only as that', async () => {
    const onDismiss = vi.fn()
    const onAutoClose = vi.fn()
    await show(() => toast.success('Saved', { onDismiss, onAutoClose }))
    await wait(5_800)
    expect(card('Saved')).not.toBeNull()
    await wait(1_000)
    expect(card('Saved')).toBeNull()
    expect(onAutoClose).toHaveBeenCalledOnce()
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('stands still under the pointer for the whole list, then runs what was left', async () => {
    await show(() => toast('First'))
    await show(() => toast('Second'))
    await wait(3_000)
    point(card('Second')!, true)
    await wait(20_000)
    expect(card('First')).not.toBeNull()
    point(card('Second')!, false)
    await wait(2_000)
    expect(card('First')).not.toBeNull()
    await wait(2_000)
    expect(card('First')).toBeNull()
  })

  it('an exact one runs even then', async () => {
    await show(() => toast('Sending…', { duration: 5_000, exact: true }))
    point(card('Sending…')!, true)
    await wait(5_500)
    expect(card('Sending…')).toBeNull()
  })

  it('closing the message under the pointer lets the others go on', async () => {
    await show(() => toast('First'))
    await show(() => toast('Second'))
    point(card('Second')!, true)
    click(close('Second'))
    await wait(8_000)
    expect(card('First')).toBeNull()
  })

  it('a fourth holds the oldest back, with its time, until there is room', async () => {
    await show(() => toast('One'))
    for (const t of ['Two', 'Three', 'Four']) await show(() => toast.error(t, { action }))
    await wait(30_000)
    expect(card('One')).not.toBeNull()
    click(close('Four'))
    await wait(6_500)
    expect(card('One')).toBeNull()
  })

  it('a result takes the place of its “working”, and leaves in its own time', async () => {
    await show(() => toast.loading('Exporting', { id: 'export' }))
    await wait(60_000)
    expect(card('Exporting')).not.toBeNull()
    await show(() => toast.success('Exported', { id: 'export' }))
    expect(card('Exporting')).toBeNull()
    await wait(6_500)
    expect(card('Exported')).toBeNull()
  })
})

describe('closing', () => {
  it('the X counts as closing; the button doesn’t, and can keep it open', async () => {
    const onDismiss = vi.fn()
    let keep = true
    await show(() => toast.error('Failed', { onDismiss, action: { label: 'Try again', onClick: (e) => keep && e.preventDefault() } }))
    click(button('Try again'))
    await wait(1_000)
    expect(card('Failed')).not.toBeNull()
    keep = false
    click(button('Try again'))
    await wait(1_000)
    expect(card('Failed')).toBeNull()
    expect(onDismiss).not.toHaveBeenCalled()

    await show(() => toast('Note', { onDismiss }))
    click(button('Close'))
    await wait(1_000)
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('news: closed only by the person', async () => {
    const onOpen = vi.fn()
    const onClose = vi.fn()
    const news = (id: string) => toast.news({ id, title: id, icon: Bell, onOpen, onClose })
    await show(() => news('by-time'))
    await wait(11_000)
    expect(card('by-time')).toBeNull()
    await show(() => news('by-code'))
    act(() => void toast.dismiss('by-code'))
    await wait(1_000)
    await show(() => news('by-code-with-all'))
    act(() => void toast.dismiss())
    await wait(1_000)
    expect(card('by-code-with-all')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await show(() => news('opened'))
    click(button('opened'))
    await wait(1_000)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    await show(() => news('closed'))
    click(button('Close'))
    await wait(1_000)
    expect(onClose).toHaveBeenCalledOnce()
  })
})

it('an error is said at once, the rest when there is a pause', async () => {
  await show(() => toast.error('Failed'))
  await show(() => toast.success('Saved'))
  expect(card('Failed')!.getAttribute('role')).toBe('alert')
  expect(card('Saved')!.getAttribute('role')).toBe('status')
})
