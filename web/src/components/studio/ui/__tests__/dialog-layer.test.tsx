// @vitest-environment jsdom
/**
 * The Studio's dialogs paint over the card the Studio is open in, whatever order the two were put on <body> in
 * (11-30: the Export dialog showed under its own full-screen card, whose layer, z-50 like the dialog's, was put on
 * the page after the Studio's layer). The Studio's layer is a stacking context of its own (a fixed box, not
 * `display: contents`) at STUDIO_LAYER_Z, above the card's CARD_LAYER_Z and below the Studio's select lists.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CARD_LAYER_Z, STUDIO_LAYER_Z, STUDIO_SELECT_Z } from '@/lib/layers'
import { Modal } from '../controls'
import { setStudioRoot, studioPortal } from '../../studio-env'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null; setStudioRoot(null); document.body.innerHTML = '' })

/** The z-index <body>'s child holding `element` stacks at: what decides which of two layers on <body> paints on top. */
function layerOf(element: Element): { layer: HTMLElement; z: number } {
  let layer = element as HTMLElement
  while (layer.parentElement && layer.parentElement !== document.body) layer = layer.parentElement
  return { layer, z: Number(layer.style.zIndex || 0) }
}
/** Whether `a` paints over `b`, both in fixed layers on <body>: the higher z-index, or, equal, the later one. */
function paintsOver(a: Element, b: Element): boolean {
  const A = layerOf(a), B = layerOf(b)
  if (A.z !== B.z) return A.z > B.z
  return !!(A.layer.compareDocumentPosition(B.layer) & Node.DOCUMENT_POSITION_PRECEDING)
}

describe('the Studio layer', () => {
  it('stacks above the card layer and below the Studio select lists', () => {
    expect(STUDIO_LAYER_Z).toBeGreaterThan(CARD_LAYER_Z)
    expect(STUDIO_SELECT_Z).toBeGreaterThan(STUDIO_LAYER_Z)
  })

  it('is a stacking context of its own at STUDIO_LAYER_Z, not a display: contents layer', () => {
    const portal = studioPortal()
    expect(portal.style.zIndex).toBe(String(STUDIO_LAYER_Z))
    const css = readFileSync(join(__dirname, '..', 'studio.css'), 'utf8')
    const rule = css.match(/\.ni-studio\.ni-studio-portal\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('position:fixed')
    expect(rule).not.toContain('display:contents')
    // A box of no size: it never covers the page or catches a click itself.
    expect(rule).toContain('width:0')
    expect(rule).toContain('height:0')
  })

  it('draws a dialog over a full-screen card put on the page after it', async () => {
    const studio = document.createElement('div')
    document.body.appendChild(studio)
    setStudioRoot(studio)
    studioPortal() // the Studio's layer exists before the card is opened
    // The full-screen card's layer, made when the card opens: fixed, at the card's z-index, after the Studio's layer.
    const card = document.createElement('div')
    card.style.position = 'fixed'
    card.style.zIndex = String(CARD_LAYER_Z)
    document.body.appendChild(card)
    const host = document.createElement('div')
    card.appendChild(host)
    await act(async () => { root = createRoot(host); root.render(<Modal title="Export video" close={() => {}}><p>Other formats</p></Modal>) })

    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog).toBeTruthy()
    expect(studioPortal().contains(dialog)).toBe(true)
    expect(card.compareDocumentPosition(studioPortal()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(paintsOver(dialog, card)).toBe(true)
    const overlay = document.querySelector('.st-dialog-overlay')!
    expect(paintsOver(overlay, card)).toBe(true)
  })

  it('keeps the full-screen card at CARD_LAYER_Z from the shared constant', () => {
    const source = readFileSync(join(__dirname, '..', '..', '..', 'chat-cards', 'show-tool-card.tsx'), 'utf8')
    expect(source).toMatch(/zIndex: CARD_LAYER_Z/)
    expect(source).not.toMatch(/card-page-layer[^"]*\bz-50\b/)
  })
})
