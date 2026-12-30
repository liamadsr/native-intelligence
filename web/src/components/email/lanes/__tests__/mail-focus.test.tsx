// @vitest-environment jsdom
/** Mail with the window to itself: the menu down to its icons and the chat away, and everything as it was afterwards. */
import { beforeEach, describe, expect, it } from 'vitest'
import { NAV_STRIP_ATTR, closeNavOverPage, getSidePanelState, holdPageFocus, resetSidePanelStore, togglePagePanel } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { planFor } from '@/app/account/(dashboard)/side-panels/side-panels'
import { KEEP_OPEN_KEY, keepMailOpen } from '../mail-focus'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute(NAV_STRIP_ATTR)
  resetSidePanelStore()
})
const strip = () => document.documentElement.getAttribute(NAV_STRIP_ATTR)

describe('holdPageFocus', () => {
  it('takes the menu to its icons and puts the chat away; letting go gives both back, and nothing is saved', () => {
    const before = getSidePanelState()
    const saved = JSON.stringify({ ...localStorage })
    const release = holdPageFocus()
    expect(getSidePanelState()).toMatchObject({ pageFocus: true, navStrip: true, columnHidden: true })
    expect(strip()).toBe('icons')
    release()
    expect(strip()).toBeNull()
    expect(getSidePanelState()).toMatchObject({ pageFocus: false, navStrip: false, columnHidden: before.columnHidden, pagePanelOpen: before.pagePanelOpen })
    expect(JSON.stringify({ ...localStorage })).toBe(saved)
  })
  it('the menu’s button opens the whole of it, and it closes again', () => {
    const release = holdPageFocus()
    togglePagePanel()
    expect(strip()).toBe('open')
    closeNavOverPage()
    expect(strip()).toBe('icons')
    release()
    closeNavOverPage()
    expect(strip()).toBeNull()
  })
  it('the strip is there even for a person who keeps the menu closed, and leaves the page the rest', () => {
    const state = { ...getSidePanelState(), pageFocus: true, navStrip: true, columnHidden: true, pagePanelOpen: false }
    expect(planFor(1440, state, { columns: true }).left).not.toBe('off')
  })
})

describe('keepMailOpen', () => {
  it('is kept on the device only while on', () => {
    keepMailOpen(true)
    expect(localStorage.getItem(KEEP_OPEN_KEY)).toBe('1')
    keepMailOpen(false)
    expect(localStorage.getItem(KEEP_OPEN_KEY)).toBeNull()
  })
})
