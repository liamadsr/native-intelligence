// @vitest-environment jsdom
/** The recording bar's buttons for a device that dropped out (../BringBack.tsx). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Dropped } from '../../record/types'
import { BringBackButtons } from '../BringBack'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null, host: HTMLElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove() })
const show = (dropped: Dropped[] | undefined, can = true) => { const ask = vi.fn(async () => {}); host = document.body.appendChild(document.createElement('div')); root = createRoot(host)
  act(() => root!.render(<BringBackButtons dropped={dropped} can={can} ask={ask} />)); return { ask, buttons: [...host.querySelectorAll('button')] } }
const phone = { role: 'camera-1', slot: 'B', name: 'Phone', atMs: 51_000 } as Dropped, mic = { role: 'microphone', name: 'Desk mic', atMs: 60_000 } as Dropped

describe('a device that dropped out, in the recording bar', () => {
  it('a camera can be looked for again', () => {
    const { ask, buttons } = show([phone])
    expect(buttons.map(b => b.textContent)).toEqual(['Try again'])
    act(() => buttons[0]!.click()); expect(ask).toHaveBeenCalledWith('camera-1', 'retry')
  })
  it('a lost microphone can be swapped for the Mac’s own', () => {
    const { ask, buttons } = show([phone, mic])
    expect(buttons.map(b => b.textContent)).toEqual(['Use the Mac’s mic', 'Try again'])
    act(() => buttons[0]!.click()); expect(ask).toHaveBeenCalledWith('microphone', 'own-microphone')
    act(() => buttons[1]!.click()); expect(ask).toHaveBeenCalledWith('camera-1', 'retry'); expect(ask).toHaveBeenCalledWith('microphone', 'retry')
  })
  it('offers nothing where nothing is gone, or it can’t join again', () => {
    expect(show([]).buttons).toEqual([]); act(() => root!.unmount()); root = null
    expect(show([phone], false).buttons).toEqual([])
  })
})
