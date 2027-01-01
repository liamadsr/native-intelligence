// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { APP_LAYOUT_ATTR } from '@/lib/app-layout'
import { GLASS_WINDOW_UNSUPPORTED_ATTR } from '@/lib/window-backdrop'
import { useBackdropDots } from '../use-backdrop-dots'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const html = document.documentElement
let host: HTMLDivElement
let root: Root
const Probe = () => <>{useBackdropDots() ? 'dots' : 'none'}</>

beforeEach(async () => {
  html.setAttribute(APP_LAYOUT_ATTR, 'floating')
  html.setAttribute('data-app-bg', 'none')
  host = document.createElement('div')
  root = createRoot(host)
  await act(async () => root.render(<Probe />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  for (const attr of [APP_LAYOUT_ATTR, 'data-app-bg', GLASS_WINDOW_UNSUPPORTED_ATTR]) html.removeAttribute(attr)
})

const set = (attr: string, value: string) => act(async () => html.setAttribute(attr, value))

describe('useBackdropDots', () => {
  it('has the dots on the floating layout’s plain and custom backgrounds', async () => {
    expect(host.textContent).toBe('dots')
    await set('data-app-bg', 'custom')
    expect(host.textContent).toBe('dots')
  })

  it('has none behind Glass, unless the desktop is too old to show it', async () => {
    await set('data-app-bg', 'glass')
    expect(host.textContent).toBe('none')
    await set(GLASS_WINDOW_UNSUPPORTED_ATTR, '')
    expect(host.textContent).toBe('dots')
  })

  it('has none in the wide layout, nor on the server', async () => {
    await set(APP_LAYOUT_ATTR, 'wide')
    expect(host.textContent).toBe('none')
    expect(renderToString(<Probe />)).toBe('none')
  })
})
