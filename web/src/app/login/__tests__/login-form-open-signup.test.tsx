// @vitest-environment jsdom
/** The sign-up form with open sign-up off (a business email) and on (any address but a throwaway one). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h, type FunctionComponent } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const search = vi.hoisted(() => ({ value: 'mode=signup' }))
const signUp = vi.hoisted(() => vi.fn(async (_args: { email: string }) => ({ data: { session: null }, error: null })))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}))
vi.mock('@/lib/platform', () => ({ isDesktopApp: () => false }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signUp } }) }))
vi.mock('@/lib/tauri-bridge', () => ({ tauriBridge: {} }))
vi.mock('@/components/desktop/window-drag-strip', () => ({ WindowDragStrip: () => null }))
vi.mock('@/components/link', () => ({
  Link: ({ children, href }: { children: unknown; href: string }) => h('a', { href }, children as never),
}))
vi.mock('@/components/logo', () => ({ Logo: () => null }))

import { DISPOSABLE_EMAIL_MESSAGE, WORK_EMAIL_REQUIRED_MESSAGE } from '@/lib/auth/work-email'
import { FREE_ACCOUNT_LINE, FREE_ACCOUNT_NO_CLAUDE_LINE } from '@/lib/billing/free-account'
import { LoginForm } from '../login-form'

describe('LoginForm: who may sign up', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    signUp.mockClear()
    search.value = 'mode=signup'
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const type = (id: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>(`#${id}`)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  async function submit(openSignup: boolean, email: string) {
    await act(async () => root.render(h(LoginForm as FunctionComponent<{ openSignup: boolean }>, { openSignup })))
    await act(async () => {
      type('email', email)
      type('password', 'long-enough-1')
    })
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    return container.querySelector('[data-testid="auth-error"]')?.textContent ?? null
  }

  it('off: asks for a business email and refuses a personal one', async () => {
    expect(await submit(false, 'jo@gmail.com')).toBe(WORK_EMAIL_REQUIRED_MESSAGE)
    expect(container.textContent).toContain('Business email required.')
    expect(signUp).not.toHaveBeenCalled()
  })

  it('on: takes a personal address and says what the free account is', async () => {
    await act(async () => root.render(h(LoginForm as FunctionComponent<{ openSignup: boolean }>, { openSignup: true })))
    expect(container.textContent).toContain(FREE_ACCOUNT_LINE)
    expect(container.textContent).toContain(FREE_ACCOUNT_NO_CLAUDE_LINE)
    expect(container.textContent).toContain('Continue with Google')
    expect(container.textContent).not.toMatch(/7 days|trial/i)
    expect(container.textContent).not.toContain('Business email required.')
    expect(await submit(true, 'jo@gmail.com')).toBeNull()
    expect(signUp.mock.calls[0]![0].email).toBe('jo@gmail.com')
  })

  it('keeps its own words for closed sign-up, signing in, and an invite', async () => {
    const text = async (props: { openSignup: boolean; invitedEmail?: string }, query: string) => {
      search.value = query
      await act(async () => root.render(h(LoginForm as FunctionComponent<typeof props>, { ...props, key: query + props.openSignup })))
      return container.textContent ?? ''
    }
    for (const words of [
      await text({ openSignup: false }, 'mode=signup'),
      await text({ openSignup: true }, ''),
      await text({ openSignup: true, invitedEmail: 'jo@northwind.example' }, 'invite=t'),
    ]) {
      expect(words).not.toContain(FREE_ACCOUNT_LINE)
      expect(words).not.toContain(FREE_ACCOUNT_NO_CLAUDE_LINE)
      expect(words).toContain('Sign in with Google')
    }
  })

  it('on: still refuses a throwaway address', async () => {
    expect(await submit(true, 'jo@mailinator.com')).toBe(DISPOSABLE_EMAIL_MESSAGE)
    expect(signUp).not.toHaveBeenCalled()
  })

  it('says a wrong entry under its field, and goes there', async () => {
    expect(await submit(true, 'jo')).toBe('Check your email address.')
    const email = container.querySelector<HTMLInputElement>('#email')!
    expect(document.activeElement).toBe(email)
    expect(email.getAttribute('aria-describedby')).toBe('email-error')
    expect(container.querySelector('#email-error')!.getAttribute('role')).toBe('alert')
    await act(async () => type('email', 'jo@gmail.com'))
    expect(container.querySelector('[data-testid="auth-error"]')).toBeNull()
    await act(async () => type('password', 'short'))
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(container.querySelector('#password-error')!.textContent).toBe('Use at least 8 characters.')
    expect(signUp).not.toHaveBeenCalled()
  })

  it('says where the link went, with the focus on it, and lets the address be changed', async () => {
    await submit(true, 'jo@gmail.com')
    expect(document.activeElement!.textContent).toBe('Check your email')
    expect(container.textContent).toContain('We sent a link to jo@gmail.com. Open it to finish signing in.')
    expect(container.querySelector('form')).toBeNull()
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Change it')!.click())
    expect(container.querySelector<HTMLInputElement>('#email')!.value).toBe('jo@gmail.com')
  })

  it('keeps what was typed when the server refuses', async () => {
    signUp.mockResolvedValueOnce({ data: { session: null }, error: { message: 'Signups are paused' } } as never)
    expect(await submit(true, 'jo@gmail.com')).toBe('Signups are paused')
    expect(container.querySelector<HTMLInputElement>('#email')!.value).toBe('jo@gmail.com')
    expect(container.querySelector<HTMLInputElement>('#password')!.value).toBe('long-enough-1')
  })
})
