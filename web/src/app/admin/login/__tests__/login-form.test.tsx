// @vitest-environment jsdom
/** The admin panel's Google button on Supabase's flow (/auth/google has its own tests). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ signInWithOAuth: vi.fn(async (_opts: unknown) => ({ error: null })) }))

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithOAuth: mocks.signInWithOAuth } }) }))
vi.mock('@/components/link', () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}))

import { LoginForm } from '../login-form'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.signInWithOAuth.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

it.each([
  [null, { prompt: 'select_account' }],
  ['example.com', { prompt: 'select_account', hd: 'example.com' }],
])("asks for Google's list of accounts (admins' domain: %s)", async (adminDomain, queryParams) => {
  await act(async () => root.render(<LoginForm adminDomain={adminDomain} />))
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Sign in with Google'))!
  await act(async () => button.click())
  expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google',
    options: expect.objectContaining({ queryParams }),
  })
})
