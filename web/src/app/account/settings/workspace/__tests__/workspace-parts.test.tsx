// @vitest-environment jsdom
/**
 * The old long Workspace page is three pages of one view now: General, Features
 * and People. Each shows its own settings and nothing of the others', and each
 * role sees what it saw before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/app/account/workspace-switcher', () => ({ useWorkspaceCacheRefresh: () => async () => {} }))

import { WorkspaceSettingsView } from '../workspace-settings-view'

const person = (id: string, name: string, role: string) => ({ id, user_id: `u-${id}`, display_name: name, avatar_url: null, role, email: `${id}@example.com`, created_at: '2026-01-01' })
let role = 'owner'
let root: Root
let container: HTMLDivElement
const calls: { url: string; method: string; body: unknown }[] = []

beforeEach(() => {
  calls.length = 0
  push.mockClear()
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url === '/api/account/workspace/features') return Response.json({ edition: 'full', overrides: {} })
    if (url === '/api/account/workspace')
      return Response.json({
        workspace: { id: 'ws-1', name: 'Fernhill', slug: 'fernhill', plan: 'free', settings: {}, logo_url: null, created_at: '2026-01-01', updated_at: '2026-01-01' },
        members: [person('m1', 'Dana Whitlow', role), person('m2', 'Omar Reyes', role === 'owner' ? 'admin' : 'owner')],
        invites: [],
        currentMemberId: 'm1',
        currentRole: role,
      })
    return Response.json({})
  }))
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

async function show(part: 'general' | 'features' | 'people', as = 'owner') {
  role = as
  await act(async () => root.render(h(WorkspaceSettingsView, { part })))
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))))
  return container.textContent ?? ''
}
const button = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)

describe('the three pages', () => {
  it('each has its own title and only its own settings', async () => {
    const general = await show('general')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(general).toContain('Workspace name')
    expect(general).not.toContain('Members')
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(0)

    const features = await show('features')
    expect(container.querySelector('h1')?.textContent).toBe('Features')
    expect(features).toContain('CRM')
    expect(features).not.toContain('Workspace name')

    const people = await show('people')
    expect(people).toContain('Omar Reyes')
    expect(people).toContain('Invited')
    expect(people).not.toContain('Delete this workspace')
  })

  it('the owner saves the name; only then is there something to save', async () => {
    await show('general')
    expect(button('Save')!.disabled).toBe(true)
    const input = container.querySelector<HTMLInputElement>('#ws-name')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Fernhill Studio')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => button('Save')!.click())
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: '/api/account/workspace', body: { name: 'Fernhill Studio', slug: 'fernhill' } })
  })

  it('the owner can hand over, merge and delete, and each asks before anything is sent', async () => {
    await show('general')
    for (const name of ['Transfer', 'Merge', 'Delete']) expect(button(name), name).toBeDefined()
    expect(button('Leave')).toBeUndefined()
    await act(async () => button('Delete')!.click())
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull()
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('a member can only leave, and cannot edit, invite or switch features', async () => {
    const general = await show('general', 'member')
    expect(general).toContain('Only the owner and admins can change these.')
    expect(container.querySelector<HTMLInputElement>('#ws-name')!.disabled).toBe(true)
    expect(button('Leave')).toBeDefined()
    for (const name of ['Save', 'Transfer', 'Merge', 'Delete']) expect(button(name), name).toBeUndefined()
    await show('features', 'member')
    expect([...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].every((s) => s.disabled)).toBe(true)
    expect(await show('people', 'member')).not.toContain('Invited')
  })

  it('an old link to the features part of the long page goes to Features', async () => {
    window.history.replaceState(null, '', '/account/settings/workspace#features')
    await show('general')
    expect(push).toHaveBeenCalledWith('/account/settings/features')
  })
})
