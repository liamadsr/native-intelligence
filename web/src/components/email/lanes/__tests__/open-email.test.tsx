// @vitest-environment jsdom
/** An open email in Mail's lanes: the REAL thread pane with `open`. Fetch is stubbed; nothing is sent. Made-up people. */
import { act, createRef, forwardRef, useImperativeHandle } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/read-aloud/listen-target', () => ({ ListenTarget: () => null }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
vi.mock('@/lib/labels/use-scoped-labels', () => ({ useScopedLabels: () => ({ labels: [], grouped: [], loading: false }) }))
vi.mock('../../compose-editor', () => ({
  safeLinkHref: (v: string) => v,
  sanitizeComposeHtml: (v: string) => v,
  ComposeEditor: forwardRef<unknown, { initialHtml: string }>(function Fake(p, ref) {
    useImperativeHandle(ref, () => ({ getHTML: () => p.initialHtml, setHTML: () => {}, focus: () => {}, isActive: () => false, currentLink: () => '' }))
    return <div data-editor="">{p.initialHtml.replace(/<[^>]+>/g, ' ')}</div>
  }),
}))
const { EmailThreadDetail } = await import('../../email-thread-detail')
const { composeDraftKey, readComposeDraft, writeComposeDraft, clearComposeDraft } = await import('@/lib/email/compose-drafts')

const ME = { name: 'Jordan Reyes', email: 'jordan@fernhill.example' }
const THEO = { name: 'Theo Lindqvist', email: 'theo@northgate.example' }
const msg = (id: string, from: typeof ME, day: number, bodyText: string, over: { isDraft?: boolean } = {}) => ({ id, threadId: 't', from, to: [from === ME ? THEO : ME], cc: [], subject: 'Site visit', date: `2026-12-${String(day).padStart(2, '0')}T14:00:00Z`, bodyHtml: null, bodyText, isUnread: false, isStarred: false, isDraft: false, hasAttachments: false, attachments: [], ...over })
let messages: Array<ReturnType<typeof msg>>
let posts: Array<[string, Record<string, unknown>]>
let person: unknown
let root: Root
let box: HTMLDivElement
const keys = createRef<{ review?: () => boolean } | null>() as { current: { review?: () => boolean } | null }
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))))
}
const frame = (over = {}) => ({ at: { n: 3, of: 12 }, ask: 'Wants a day for the visit', back: null, followUpDays: 3, chatButton: false, onSnooze: vi.fn(), onWait: vi.fn(), onStopWaiting: vi.fn(), ...over })
const show = async (open = frame()) => {
  await act(async () => root.render(<EmailThreadDetail {...({ threadId: 't', open, ownAddresses: [ME.email], onBack: () => {}, onDone: () => {}, keyActionsRef: keys } as unknown as Parameters<typeof EmailThreadDetail>[0])} />))
  await flush()
  return open
}
const button = (words: string | RegExp) => [...box.querySelectorAll('button')].find((b) => (typeof words === 'string' ? b.textContent?.trim() === words : words.test(b.textContent ?? '')))
const press = async (b: Element | undefined | null) => {
  await act(async () => (b as HTMLElement).click())
  await flush()
}
const unanswered = { kind: 'follow_up' as const, until: '2026-12-28T13:00:00Z', now: true }

beforeEach(() => {
  window.localStorage.clear()
  clearComposeDraft(composeDraftKey('t'))
  toast.mockClear()
  posts = []
  person = { contact: null, last_call: null, deal: null, task: null }
  messages = [msg('a', ME, 1, 'When?'), msg('b', THEO, 2, 'Soon.'), msg('c', ME, 3, 'Which day?'), msg('d', THEO, 4, 'I will look.'), msg('e', THEO, 5, 'Would the 12th work?')]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
    if (init?.method === 'POST') {
      posts.push([url, JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>])
      return json({})
    }
    if (url.includes('/person')) return json(person)
    return json({ threadId: 't', accountId: 'box', mailboxEmail: ME.email, indexId: null, subject: 'Site visit', messages, drafts: messages.filter((m) => m.isDraft).map((m) => ({ provider_draft_id: m.id })), contact: null, metadata: { needs_reply: false, auto_classified: null, linked_capture_id: null } })
  }))
  Element.prototype.scrollIntoView = () => {}
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

it('reads the newest in full, the earlier ones as one line, and says its place and what they want', async () => {
  await show()
  expect(box.querySelector('.mo-bar')?.textContent).toBe('3 of 12')
  expect(box.querySelector('.mo-sub')?.textContent).toBe('Wants a day for the visit')
  expect(box.querySelector('[data-earlier]')?.textContent).toContain('4 earlier emails')
  expect(box.querySelectorAll('.mo-mail')).toHaveLength(1)
  await press(box.querySelector('[data-earlier]'))
  expect(box.querySelectorAll('.mo-line')).toHaveLength(4)
})

it('a reply that is ready opens with Return or a press, and only Send sends it', async () => {
  messages.push(msg('draft', ME, 6, 'Hi Theo,\n\nThe 12th works.', { isDraft: true }))
  await show()
  expect(box.querySelector('[data-review-reply]')?.textContent).toContain('The 12th works.')
  await act(async () => keys.current?.review?.())
  await flush()
  expect(box.querySelector('[data-wide] [data-editor]')?.textContent).toContain('The 12th works.')
  expect(box.querySelector('[data-compose-send]')?.textContent).toContain('Send')
  expect(posts.filter(([u]) => /send/.test(u))).toEqual([])
})

it('nobody answered: it says since when, and offers to write it, wait or stop', async () => {
  messages = [msg('a', THEO, 1, 'Hello'), msg('c', ME, 3, 'Which day works?')]
  const open = await show(frame({ back: unanswered }))
  expect(box.querySelector('.mo-late')?.textContent).toMatch(/^No answer since /)
  await press(button('Wait 3 more days'))
  expect(open.onWait).toHaveBeenCalledWith(3)
  await press(button('Stop waiting'))
  expect(open.onStopWaiting).toHaveBeenCalled()
  await press(button(/^Write the follow-up/))
  expect(posts.find(([u]) => u.includes('generate-draft'))?.[1]).toMatchObject({ follow_up: true })
})

it('a follow-up that is written is right there', async () => {
  messages = [msg('c', ME, 3, 'Which day works?'), msg('draft', ME, 4, 'Checking on the visit.', { isDraft: true })]
  await show(frame({ back: unanswered }))
  expect(box.querySelector('[data-wide]')?.textContent).toContain('Checking on the visit.')
  expect(box.querySelector('[data-compose-send]')?.textContent).toContain('Send follow-up')
})

it('sent, its card is gone while it can still be taken back: a second press sends nothing', async () => {
  messages = [msg('c', ME, 3, 'Which day works?'), msg('draft', ME, 4, 'Checking on the visit.', { isDraft: true })]
  await show(frame({ back: unanswered }))
  await press(box.querySelector('[data-compose-send]'))
  expect(box.querySelector('[data-wide]')).toBeNull()
  expect(box.querySelector('[data-review-reply]')).toBeNull()
  expect(keys.current?.review?.()).toBe(false)
  const undo = toast.mock.calls.find(([t]) => t === 'Sending…')![1] as { action: { onClick: () => void } }
  await act(async () => undo.action.onClick())
  await flush()
  expect(box.querySelector('[data-wide]')).not.toBeNull()
  expect(posts.filter(([u]) => /send/.test(u))).toEqual([])
})

it('a follow-up opening on its own keeps a half-written reply to their email', async () => {
  messages = [msg('b', THEO, 2, 'Soon.'), msg('c', ME, 3, 'Which day works?'), msg('draft', ME, 4, 'Checking on the visit.', { isDraft: true })]
  const half = { mode: 'reply' as const, sourceId: 'b', to: [THEO.email], cc: [], bcc: [], subject: 'Re: Site visit', html: '<p>Half a thought</p>', savedAt: Date.now() }
  writeComposeDraft(composeDraftKey('t'), half)
  await show(frame({ back: unanswered }))
  await act(async () => void (await new Promise((r) => setTimeout(r, 450))))
  expect(readComposeDraft(composeDraftKey('t'))?.html).toBe(half.html)
})

it('Discard asks first, and Keep keeps the card', async () => {
  messages.push(msg('draft', ME, 6, 'The 12th works.', { isDraft: true }))
  await show()
  await press(box.querySelector('[data-review-reply]'))
  await press(box.querySelector('[data-wide] [aria-label="Discard"]'))
  expect(box.querySelector('[data-wide]')).not.toBeNull()
  expect(posts.filter(([u]) => u.includes('discard'))).toEqual([])
})

it('beside it: the person, and only what the workspace knows', async () => {
  person = { contact: { id: 'c', name: 'Theo Lindqvist', title: 'Owner', company: { id: 'o', name: 'Harbor & Pine' } }, last_call: { id: 'x', title: 'Call', at: '2026-12-17T15:00:00Z', minutes: 25 }, deal: null, task: null }
  await show()
  expect(box.querySelector('.mo-side')?.textContent).toContain('Owner, Harbor & Pine')
  expect([...box.querySelectorAll('.mo-side dt')].map((d) => d.textContent)).toEqual(['Usually answers', 'Last call'])
})

it('off the lanes there is no snooze', async () => {
  await show(frame({ onSnooze: undefined, onWait: undefined, onStopWaiting: undefined }))
  expect(box.querySelector('[aria-label="Snooze"]')).toBeNull()
  expect(box.querySelector('[aria-label="Done"]')).not.toBeNull()
})
