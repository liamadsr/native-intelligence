'use client'

/**
 * The edge of a column in the wide layout (lib/wide-columns.ts): drag it to
 * resize the column, double-click it for the default width, or move it with
 * the arrow keys. It stands in the column it resizes, on its inner edge; in
 * the floating layout and on a phone it isn't there (styles/app-layout-wide.css).
 * A drag writes the width at most once a frame and keeps it on release.
 */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { useAppLayout } from '@/components/use-app-layout'
import { getChatSize } from '@/lib/app-layout'
import { MIN_WIDE_MAIN_PX, WIDE_COLUMNS, clampColumn, columnMin, columnWidth, saveColumns, setColumnWidth, type WideColumn } from '@/lib/wide-columns'

const RESIZING_ATTR = 'data-column-resizing'
const KEY_STEP_PX = 16

const LABELS: Record<WideColumn, string> = {
  list: 'Resize the list',
  right: 'Resize the side column',
}

function drawnWidth(id: WideColumn): number {
  if (id === 'list') return columnWidth(id)
  // The right one gives way to the middle in a small window, so its width is the drawn one: the open panel's, else the
  // chat's (beside a live capture's notes a part of its strip, chat/live-capture-dock.tsx).
  const strip = document.getElementById('ni-chat-strip-slot')
  const drawn = document.querySelector('[data-side-panel]:not([inert])') ?? strip?.querySelector('[data-live-capture-chat-area]') ?? strip
  return drawn ? drawn.getBoundingClientRect().width : columnWidth(id)
}

/** The most the column can have: what it has, and what its neighbour (the page, else the chat) can give up. */
function roomFor(id: WideColumn, width: number, handle: HTMLElement): number {
  // Floating over the chat it takes nothing from it.
  if (handle.closest('[data-side-panel="float"], [data-page-panel-mode="float"]') && !document.documentElement.hasAttribute('data-card-front')) return Infinity
  const page = getChatSize() !== 'full' ? document.querySelector<HTMLElement>('.card-page-layer, html:not([data-card-front])[data-capture-column] [data-live-capture-dock]') : null
  const neighbour = page ?? document.getElementById('ni-chat-strip-slot')
  if (!neighbour) return Infinity
  const spare = neighbour.getBoundingClientRect().width - MIN_WIDE_MAIN_PX
  return width + Math.max(0, spare)
}

export function ColumnResizeHandle({ column }: { column: WideColumn }) {
  const wide = useAppLayout() === 'wide'
  const endDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => endDrag.current?.(), [])
  if (!wide) return null
  // The list grows to the right; the others stand at the right edge and grow to the left.
  const direction = column === 'list' ? 1 : -1

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    endDrag.current?.()
    const handle = e.currentTarget
    const { pointerId, clientX: from } = e
    const origin = drawnWidth(column)
    const room = roomFor(column, origin, handle)
    let next: number | null = null
    let frame = 0
    const paint = () => {
      frame = 0
      if (next !== null) setColumnWidth(column, next)
    }
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId || (next === null && ev.clientX === from)) return
      next = clampColumn(column, origin + direction * (ev.clientX - from), room)
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const end = () => {
      endDrag.current = null
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      handle.removeEventListener('lostpointercapture', end)
      document.documentElement.removeAttribute(RESIZING_ATTR)
      if (frame) cancelAnimationFrame(frame)
      // A press that never moved changes nothing.
      if (next === null) return
      paint()
      saveColumns()
    }
    endDrag.current = end
    // Captured: the drag goes on over a frame (a mail, a preview) and outside the window.
    handle.setPointerCapture(pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
    handle.addEventListener('lostpointercapture', end)
    document.documentElement.setAttribute(RESIZING_ATTR, column)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' ? KEY_STEP_PX : e.key === 'ArrowLeft' ? -KEY_STEP_PX : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    const width = drawnWidth(column)
    setColumnWidth(column, clampColumn(column, width + direction * step, roomFor(column, width, e.currentTarget)))
    saveColumns()
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={LABELS[column]}
      aria-valuemin={columnMin(column)}
      aria-valuemax={WIDE_COLUMNS[column].max}
      aria-valuenow={Math.round(columnWidth(column))}
      title="Drag to resize, double-click to reset"
      tabIndex={0}
      data-column-handle={column}
      onPointerDown={onPointerDown}
      onDoubleClick={() => {
        setColumnWidth(column, null)
        saveColumns()
      }}
      onKeyDown={onKeyDown}
    />
  )
}
