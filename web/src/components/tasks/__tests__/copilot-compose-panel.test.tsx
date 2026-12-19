// @vitest-environment jsdom
/**
 * CopilotComposePanel — the form for handing an action to GitHub Copilot.
 *
 * Pins what it sends and when it lets the person send it:
 *  - the workspace's only repository is picked for them, and an untouched form
 *    sends just that repository;
 *  - several repositories need a pick before "Assign to Copilot" is enabled;
 *  - no GitHub sign-in, or no repository at all, says where to fix it and
 *    keeps the button off;
 *  - the branch and the guidance travel only when filled in.
 *
 * Radix's Select is replaced with a plain <select>, as push-compose-panel's
 * suite does, because jsdom lacks the APIs it needs.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, type ReactNode } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/components/ui/select', async () => {
  const { createElement: e } = await import('react')
  return {
    Select: ({ value, onValueChange, disabled, children }: { value?: string; onValueChange?: (v: string) => void; disabled?: boolean; children?: ReactNode }) =>
      e('select', { value: value ?? '', disabled, onChange: (ev: { target: { value: string } }) => onValueChange?.(ev.target.value) }, children),
    SelectTrigger: ({ 'aria-label': ariaLabel, children }: { 'aria-label'?: string; children?: ReactNode }) => e('span', { 'data-select-label': ariaLabel }, children),
    SelectValue: () => null,
    SelectContent: ({ children }: { children?: ReactNode }) => e('optgroup', {}, children),
    SelectItem: ({ value, children }: { value: string; children?: ReactNode }) => e('option', { value }, children),
  }
})

import { CopilotComposePanel, copilotOverridesFrom } from '../copilot-compose-panel'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function reposFetch(answer: { repos: string[]; connected: boolean }) {
  return vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 })) as unknown as typeof fetch
}

async function render(answer: { repos: string[]; connected: boolean }, layout: 'strip' | 'stack' = 'stack') {
  const onCreate = vi.fn(async () => true)
  const onCancel = vi.fn()
  await act(async () => {
    root.render(h(CopilotComposePanel, { providerName: 'GitHub Copilot', defaultTitle: 'Fix login', onCreate, onCancel, layout, fetchImpl: reposFetch(answer) }))
  })
  await act(async () => {})
  return { onCreate, onCancel }
}

function assignButton(): HTMLButtonElement {
  return [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Assign to Copilot')) as HTMLButtonElement
}

function type(label: string, value: string) {
  const el = container.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLTextAreaElement
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!
  act(() => {
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('CopilotComposePanel', () => {
  it("picks the workspace's only repository and sends just that", async () => {
    const { onCreate } = await render({ repos: ['acme/web'], connected: true })
    expect(assignButton().disabled).toBe(false)
    await act(async () => assignButton().click())
    expect(onCreate).toHaveBeenCalledWith({ repo_full_name: 'acme/web' })
  })

  it('waits for a pick among several repositories', async () => {
    const { onCreate } = await render({ repos: ['acme/api', 'acme/web'], connected: true })
    expect(assignButton().disabled).toBe(true)
    expect(container.textContent).toContain('Pick a repository')
    const select = container.querySelector('select') as HTMLSelectElement
    act(() => {
      select.value = 'acme/api'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(assignButton().disabled).toBe(false)
    type('Base branch', 'develop')
    type('Instructions for Copilot', 'Add a test')
    await act(async () => assignButton().click())
    expect(onCreate).toHaveBeenCalledWith({ repo_full_name: 'acme/api', base_branch: 'develop', instructions: 'Add a test' })
  })

  it('says where to fix a missing sign-in or repository', async () => {
    await render({ repos: ['acme/web'], connected: false })
    expect(container.textContent).toContain('Connect GitHub')
    expect(assignButton().disabled).toBe(true)
    act(() => root.unmount())
    root = createRoot(container)
    await render({ repos: [], connected: true }, 'strip')
    expect(container.querySelector('[title]')?.getAttribute('title') ?? container.textContent).toBeTruthy()
    expect(container.innerHTML).toContain('GitHub › Repositories')
    expect(assignButton().disabled).toBe(true)
  })

  it('leaves on Escape', async () => {
    const { onCancel } = await render({ repos: ['acme/web'], connected: true })
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(onCancel).toHaveBeenCalled()
  })
})

describe('copilotOverridesFrom', () => {
  it('sends only what was filled in', () => {
    expect(copilotOverridesFrom({ repo: null, branch: '  ', instructions: '' })).toEqual({})
    expect(copilotOverridesFrom({ repo: 'acme/web', branch: ' main ', instructions: ' x ' })).toEqual({ repo_full_name: 'acme/web', base_branch: 'main', instructions: 'x' })
  })
})
