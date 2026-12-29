// @vitest-environment jsdom
import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionRow } from '../connections'

const { emitSoftNavigate } = vi.hoisted(() => ({ emitSoftNavigate: vi.fn() }))
vi.mock('@/lib/navigation-events', () => ({ emitSoftNavigate }))
import { clearConnectorFix, openConnectorFix, useConnectorFix, withConnectorFix } from '../connector-fix'

const row = (key: string, extra: Partial<ConnectionRow> = {}) => ({ key, group: 'connected', statusText: 'Connected', detail: 'first@fernhill.example +1', ...extra }) as ConnectionRow

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('withConnectorFix', () => {
  const rows = [row('google:calendar'), row('slack'), row('google:email')]

  it('puts the refused connector first, asking for the refused account', () => {
    const out = withConnectorFix(rows, { key: 'google:email', account: 'maya@fernhill.example' })
    expect(out.map((r) => r.key)).toEqual(['google:email', 'google:calendar', 'slack'])
    expect(out[0]).toMatchObject({ group: 'attention', cause: 'missing_scopes', action: 'update', loginHint: 'maya@fernhill.example', detail: 'maya@fernhill.example +1' })
  })

  it('leaves the list alone with nothing to fix, or a connector that is not there', () => {
    expect(withConnectorFix(rows, null)).toBe(rows)
    expect(withConnectorFix(rows, { key: 'nope', account: null })).toBe(rows)
  })
})

describe('useConnectorFix', () => {
  let root: Root
  const host = document.createElement('div')
  const open = () => {
    root = createRoot(host)
    act(() => root.render(<StrictMode><Page /></StrictMode>))
  }
  const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 5)))
  afterEach(() => {
    act(() => root.unmount())
    clearConnectorFix()
  })
  const Page = () => <p>{useConnectorFix()?.account ?? 'none'}</p>

  it('opens Connectors, survives React’s double mount, and is forgotten once the page is left', async () => {
    openConnectorFix({ key: 'google:email', account: 'maya@fernhill.example' })
    expect(emitSoftNavigate).toHaveBeenCalledWith({ path: '/account/settings/connectors' })
    open()
    await settle()
    expect(host.textContent).toBe('maya@fernhill.example')
    act(() => root.unmount())
    await settle()
    open()
    expect(host.textContent).toBe('none')
  })
})
