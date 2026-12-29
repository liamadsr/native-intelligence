// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIGNUP_CONSENT_TEXT } from '@/lib/sms/consent'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: ({ state }: { state: string }) => h('i', { 'data-orb': state }) }))

import { StartScreen } from '../start-screen'

let root: Root
let box: HTMLDivElement
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
})

const show = (view: Parameters<typeof StartScreen>[0]['view'], failed = false) => act(() => root.render(h(StartScreen, { view, action: '/api/start/tok', failed })))
const orb = () => box.querySelector('[data-orb]')?.getAttribute('data-orb')
const heading = () => box.querySelector('h1')?.textContent

describe('a sign-up’s page', () => {
  it('one button with the business’s name, a plain form post, with what they agree to under it', () => {
    show({ state: 'ready', businessName: 'Fernhill Flowers' })
    const form = box.querySelector('form')!
    expect(form.method).toBe('post')
    expect(form.getAttribute('action')).toBe('/api/start/tok')
    expect(box.querySelectorAll('button')).toHaveLength(1)
    expect(box.querySelector('button')!.textContent).toBe('Set up Fernhill Flowers')
    expect(box.textContent).toContain(SIGNUP_CONSENT_TEXT)
    expect([...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/terms', '/privacy'])
    expect(orb()).toBe('needs')
    form.addEventListener('submit', (e) => e.preventDefault())
    act(() => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(box.querySelector('button')!.textContent).toBe('Setting up')
    expect(box.querySelector('button')!.disabled).toBe(true)
    expect(orb()).toBe('working')
  })

  it('done, gone, failed and unreadable each say what is so', () => {
    show({ state: 'done', businessName: 'Fernhill Flowers' })
    expect([heading(), orb()]).toEqual(['You’re in', 'done'])
    expect(box.textContent).toContain('Fernhill Flowers')
    expect(box.querySelector('button')).toBeNull()
    show({ state: 'gone' })
    expect(heading()).toBe('This link has expired')
    show({ state: 'ready', businessName: 'Fernhill Flowers' }, true)
    expect(box.querySelector('[role="alert"]')!.textContent).toContain('Try again')
    show({ state: 'error' })
    expect(orb()).toBe('failed')
  })
})
