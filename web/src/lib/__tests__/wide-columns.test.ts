// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_WIDE_MAIN_PX, SIDE_STUDIO_ATTR, STUDIO_MIN_RIGHT_PX, WIDE_COLUMNS, WIDE_COLUMNS_STORAGE_KEY, clampColumn, columnVar, columnWidth, rightWithin, saveColumns, setColumnWidth, setStudioInColumn, subscribeColumns } from '../wide-columns'
import { planColumns } from '@/app/account/(dashboard)/side-panels/space-plan'

describe('the wide layout’s columns', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('style')
    window.innerWidth = 1440
  })

  it('has its default until dragged, and again after a reset', () => {
    expect(columnWidth('list')).toBe(WIDE_COLUMNS.list.initial)
    setColumnWidth('list', 340)
    saveColumns()
    expect(columnWidth('list')).toBe(340)
    expect(JSON.parse(window.localStorage.getItem(WIDE_COLUMNS_STORAGE_KEY)!)).toEqual({ list: 340 })
    setColumnWidth('list', null)
    saveColumns()
    expect(columnWidth('list')).toBe(WIDE_COLUMNS.list.initial)
    expect(window.localStorage.getItem(WIDE_COLUMNS_STORAGE_KEY)).toBeNull()
  })

  it('keeps a column within its limits and the room beside it', () => {
    expect(clampColumn('list', 20)).toBe(WIDE_COLUMNS.list.min)
    expect(clampColumn('right', 5000)).toBe(WIDE_COLUMNS.right.max)
    expect(clampColumn('right', 700, 512)).toBe(512)
  })

  it('has one width at the right, which gives way by one rule in a small window and comes back in a larger one', () => {
    setColumnWidth('right', 500)
    const drawn = (width: number) => planColumns({ width, right: true, rightWidth: columnWidth('right'), left: true, leftWidth: 248 })
    expect(drawn(1440)).toMatchObject({ right: 'room', insetRight: 500 })
    // What styles/app-layout-wide.css draws beside a page: max(300px, 100vw - the list - 360px).
    expect(drawn(1000)).toMatchObject({ right: 'room', insetRight: 1000 - 248 - MIN_WIDE_MAIN_PX })
    expect(drawn(908)).toMatchObject({ right: 'room', insetRight: WIDE_COLUMNS.right.min })
    expect(drawn(900).right).toBe('float')
    expect(document.documentElement.style.getPropertyValue(columnVar('right'))).toBe('500px')
  })

  it('is at least 340 at the right while Studio’s tab is there, and as it was set once that goes', () => {
    setColumnWidth('right', 300)
    const redrawn = vi.fn()
    const stop = subscribeColumns(redrawn)
    setStudioInColumn(true)
    expect(redrawn).toHaveBeenCalledTimes(1)
    expect(columnWidth('right')).toBe(340)
    expect(clampColumn('right', 310)).toBe(340)
    expect(rightWithin(380, 650)).toBe(340)
    // The list gives way first, so the page keeps its 360 in the Mac app's smallest window.
    window.innerWidth = 938
    expect(columnWidth('list')).toBe(938 - 340 - MIN_WIDE_MAIN_PX)
    setStudioInColumn(false)
    // What is laid out beside the column is told both times: its sums are of the width now.
    expect(redrawn).toHaveBeenCalledTimes(2)
    stop()
    expect(columnWidth('right')).toBe(300)
    const css = readFileSync(resolve(process.cwd(), 'src/styles/app-layout-wide.css'), 'utf8').replace(/\s+/g, ' ')
    expect(css).toContain(`html[data-app-layout='wide'][${SIDE_STUDIO_ATTR}] { --wide-right-least: ${STUDIO_MIN_RIGHT_PX}px;`)
  })

  it('has the same limits in the stylesheet', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/app-layout-wide.css'), 'utf8').replace(/\s+/g, ' ')
    const { initial, min, max } = WIDE_COLUMNS.right
    expect(css).toContain(`--wide-right-w: min( max(var(--wide-right-set, ${initial}px), var(--wide-right-least, 0px)), ${max}px, max(${min}px, var(--wide-right-least, 0px), 100vw - var(--wide-page-left) - var(--call-dock-w, 0px) - ${MIN_WIDE_MAIN_PX}px) )`)
  })

  it('gives the list’s room to the page and the chat first in a small window', () => {
    window.innerWidth = 890
    expect(columnWidth('list')).toBe(230)
    window.innerWidth = 800
    expect(columnWidth('list')).toBe(WIDE_COLUMNS.list.min)
  })

  it('tells the space plan, which gives the chat what is left', () => {
    const heard = vi.fn()
    const stop = subscribeColumns(heard)
    setColumnWidth('list', 320)
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    const plan = planColumns({ width: 1391, right: true, rightWidth: 400, left: true, leftWidth: 320 })
    expect(plan).toEqual({ right: 'room', left: 'room', insetLeft: 320, insetRight: 400 })
    expect(1391 - 320 - 400).toBeGreaterThanOrEqual(MIN_WIDE_MAIN_PX)
  })
})
