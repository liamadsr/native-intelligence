// @vitest-environment jsdom
/** What the script before first paint puts on <html> (../theme-script.tsx): the layout, its background, the chat's place. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAppLayout } from '@/lib/app-layout'
import { getStoredBackgroundId } from '@/lib/app-background'
import { ThemeScript } from '../theme-script'

const html = document.documentElement
const clear = () => {
  window.localStorage.clear()
  for (const name of ['data-app-layout', 'data-app-bg', 'data-chat-size', 'data-desktop']) html.removeAttribute(name)
}

/** The script run on a page opened with this stored; what it left, which the app's own reading agrees with. */
function open(stored: Record<string, string>) {
  clear()
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value)
  const source = renderToStaticMarkup(<ThemeScript />).replace(/^<script>|<\/script>$/g, '')
  new Function(source)()
  expect(html.getAttribute('data-app-bg')).toBe(getStoredBackgroundId())
  return [getAppLayout(), html.getAttribute('data-app-bg'), html.getAttribute('data-chat-size')]
}

describe('before first paint', () => {
  beforeEach(clear)
  afterEach(clear)

  it('is full width and plain with nothing picked, and stores nothing', () => {
    expect(open({})).toEqual(['wide', 'none', 'side'])
    expect(window.localStorage).toHaveLength(0)
  })

  it('is floating in the public pages’ demo frames, unless picked', () => {
    window.history.replaceState(null, '', '/demo/app?screen=mail')
    expect(open({})).toEqual(['floating', 'sky', null])
    expect(open({ 'ni-app-layout': 'wide' })).toEqual(['wide', 'none', 'side'])
    window.history.replaceState(null, '', '/')
  })

  it('keeps a picked layout, floating with its sky', () => {
    expect(open({ 'ni-app-layout': 'floating' })).toEqual(['floating', 'sky', null])
    expect(open({ 'ni-app-layout': 'wide', 'ni-wide-chat-hidden': '1' })).toEqual(['wide', 'none', 'hidden'])
  })

  it('keeps a background picked before full width was the default, and full width’s own over it', () => {
    expect(open({ 'ni-app-background': 'custom' })).toEqual(['wide', 'custom', 'side'])
    expect(open({ 'ni-app-background': 'custom', 'ni-app-background-wide': 'sky' })).toEqual(['wide', 'sky', 'side'])
    expect(open({ 'ni-app-background': 'custom', 'ni-app-background-wide': 'none' })).toEqual(['wide', 'none', 'side'])
  })
})
