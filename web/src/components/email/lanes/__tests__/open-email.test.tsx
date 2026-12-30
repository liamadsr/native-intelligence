// @vitest-environment jsdom
/** An open email in Mail's lanes: the REAL thread pane with `open`. Fetch is stubbed; nothing is sent. Made-up people. */
import { act, createRef, forwardRef, useImperativeHandle } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const editor = vi.hoisted(() => ({ change: (_html: string) => {} }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/read-aloud/listen-target', () => ({ ListenTarget: () => null }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
vi.mock('@/lib/labels/use-scoped-labels', () => ({ useScopedLabels: () => ({ labels: [], grouped: [], loading: false }) }))
vi.mock('../../compose-editor', () => ({
  safeLinkHref: (v: string) => v,
  sanitizeComposeHtml: (v: string) => v,
  ComposeEditor: forwardRef<unknown, { initialHtml: string; onChange: (html: string) => void }>(function Fake(p, ref) {
    editor.change = p.onChange
    useImperativeHandle(ref, () => ({ getHTML: () => p.initialHtml, setHTML: () => {}, focus: () => {}, isActive: () => false, currentLink: () => '' }))
    return <div data-editor="">{p.initialHtml.replace(/<[^>]+>/g, ' ')}</div>
  }),
}))
vi.mock('@/calendar/hooks/use-calendar-events', () => ({ useCalendarRangeEvents: () => ({ events: [], loading: false, error: null }) }))
// Their dates are written out: the clock is too, or they expire.
vi.setSystemTime(new Date('2026-12-29T15:00:00Z'))
const { EmailThreadDetail: Detail } = await import('../../email-thread-detail')
const { WindowPropertiesProvider, WindowPropertiesSidebar } = await import('@/components/views/window-properties')
/** In a card with room for its Properties, as Mail's is. */
const EmailThreadDetail = (p: Parameters<typeof Detail>[0]) => (
  <WindowPropertiesProvider frame={{ isFocused: true, tucked: false, embedded: true }}>
    <Detail {...p} />
    <WindowPropertiesSidebar />
  </WindowPropertiesProvider>
)
const { composeDraftKey, readComposeDraft, writeComposeDraft, clearComposeDraft } = await import('@/lib/email/compose-drafts')

const ME = { name: 'Jordan Reyes', email: 'jordan@fernhill.example' }
const THEO = { name: 'Theo Lindqvist', email: 'theo@northgate.example' }
const msg = (id: string, from: typeof ME, day: number, bodyText: string, over: { isDraft?: boolean } = {}) => ({ id, threadId: 't', from, to: [from === ME ? THEO : ME], cc: [], subject: 'Site visit', date: `2026-12-${String(day).padStart(2, '0')}T14:00:00Z`, bodyHtml: null, bodyText, isUnread: false, isStarred: false, isDraft: false, hasAttachments: false, attachments: [], ...over })
let messages: Array<ReturnType<typeof msg>>
let posts: Array<[string, Record<string, unknown>]>
let person: unknown
let steps: Array<Record<string, unknown>>
/** How the server says a send went. */
let went: Record<string, unknown>
let trust: string | null
let summary: { settled: string | null; open: string | null } | null
let root: Root
let box: HTMLDivElement
const keys = createRef<{ review?: () => boolean } | null>() as { current: { review?: () => boolean } | null }
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))))
}
const frame = (over = {}) => ({ from: 'Needs you', at: { n: 3, of: 12 }, lane: 'Needs you', home: 'Customers', back: null, followUpDays: 3, onSnooze: vi.fn(), onWait: vi.fn(), onStopWaiting: vi.fn(), ...over })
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
  steps = []
  went = {}
  trust = summary = null
  person = { contact: null, last_call: null, deal: null, task: null }
  messages = [msg('a', ME, 1, 'When?'), msg('b', THEO, 2, 'Soon.'), msg('c', ME, 3, 'Which day?'), msg('d', THEO, 4, 'I will look.'), msg('e', THEO, 5, 'Would the 12th work?')]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
    if (init?.method === 'DELETE') return posts.push([`DELETE ${url}`, {}]), json({ ok: true })
    if (init?.method === 'POST') {
      posts.push([url, JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>])
      if (url.endsWith('/steps')) {
        const body = posts.at(-1)![1]
        return json({ steps: body.draft ? steps : body.retry ? [{ ...steps[0], status: 'done' }] : [] })
      }
      if (url.endsWith('/summary')) return json({ summary })
      return json(/\/send$/.test(url) ? went : {})
    }
    if (url.includes('/person')) return json(person)
    return json({ threadId: 't', accountId: 'box', mailboxEmail: ME.email, indexId: null, subject: 'Site visit', messages, drafts: messages.filter((m) => m.isDraft).map((m) => ({ provider_draft_id: m.id })), contact: null, trust, metadata: { needs_reply: false, auto_classified: null, linked_capture_id: null } })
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

it('reads the newest in full, the earlier ones as one line, and says its place, its lane and who is on it', async () => {
  await show()
  expect(box.querySelector('.mo-bar')?.textContent).toBe('Needs you3 of 12')
  expect(box.querySelector('[data-thread-lane]')?.textContent).toBe('Customers')
  expect([...box.querySelectorAll('[data-thread-person]')].map((x) => x.getAttribute('data-thread-person'))).toEqual([ME.email, THEO.email])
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
  expect(box.querySelector('.mo-waits[data-late]')?.textContent).toMatch(/^No answer since /)
  await press(button(/^Wait 3 more days/))
  expect(open.onWait).toHaveBeenCalledWith(3)
  await press(button(/^Stop waiting/))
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

it('in Properties: the person, and only what the workspace knows', async () => {
  person = { contact: { id: 'c', name: 'Theo Lindqvist', title: 'Owner', company: { id: 'o', name: 'Harbor & Pine' } }, last_call: { id: 'x', title: 'Call', at: '2026-12-17T15:00:00Z', minutes: 25 }, deal: null, task: null }
  await show(frame({ others: [{ id: 'o', subject: 'Prices for three stores', at: '2026-12-02T10:00:00Z', open: vi.fn() }] }))
  const props = document.querySelector('[data-mail-person]')!
  expect(props.textContent).toContain('Owner, Harbor & Pine')
  expect([...props.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Email', 'Usually answers', 'Last call', 'Lane'])
  expect([...props.querySelectorAll('li')].map((d) => d.textContent)).toEqual(['CallDec 17', 'Prices for three storesDec 2'])
})

it('off the lanes there is no snooze', async () => {
  await show(frame({ onSnooze: undefined, onWait: undefined, onStopWaiting: undefined }))
  expect(box.querySelector('[aria-label="Snooze"]')).toBeNull()
  expect(box.querySelector('[aria-label="Done"]')).not.toBeNull()
})

const CALL = { id: '0a000000-0000-4000-8000-000000000001', tool: 'create_calendar_event', title: 'Book the call', detail: 'Tue, Jan 12, 2:00 to 3:00 PM', done: 'The call is booked', quote: 'The 12th at 2:00 PM works', status: 'offered', problem: null, invites: [] as string[], at: { start: '2027-01-12T14:00:00', end: '2027-01-12T15:00:00' } }
const TASK = { ...CALL, id: '0a000000-0000-4000-8000-000000000002', tool: 'create_action', title: 'Add a task', detail: 'Send the plan', done: 'The task is on your list', quote: 'I will send the plan', at: null }
const withSteps = async (list: typeof steps = [CALL, TASK]) => {
  messages.push(msg('draft', ME, 6, 'The 12th at 2:00 PM works. I will send the plan.', { isDraft: true }))
  steps = list
  await show(frame({ next: { name: 'Owen Marsh', open: vi.fn() } }))
}
const ticks = () => [...box.querySelectorAll<HTMLInputElement>('.mo-steps input')]
const sendWords = () => box.querySelector('[data-compose-send]')?.textContent?.replace(/(⌘|Ctrl).*/, '').trim()

it('the steps are ticked, the button says them, and the day holds the time', async () => {
  await withSteps()
  await press(box.querySelector('[data-review-reply]'))
  expect(ticks().map((t) => t.checked)).toEqual([true, true])
  expect(sendWords()).toBe('Send and do both')
  expect(box.querySelector('.mo-day .mo-event-held')?.textContent).toContain('held')
  await press(ticks()[0])
  expect(sendWords()).toBe('Send and add the task')
  expect(box.querySelector('.mo-event-held')).toBeNull()
  await press(ticks()[1])
  expect(sendWords()).toBe('Send')
  // Looking, ticking and unticking does nothing.
  expect(posts.every(([u]) => u.endsWith('/steps') || u.includes('read'))).toBe(true)
})

it('a step the reply no longer says is off, whatever its tick', async () => {
  await withSteps()
  await press(box.querySelector('[data-review-reply]'))
  await act(async () => editor.change('<p>The 12th at 4:00 PM works. I will send the plan.</p>'))
  expect(ticks()[0].disabled).toBe(true)
  expect(box.querySelector('.mo-steps')?.textContent).toContain('Your reply no longer says this')
  expect(sendWords()).toBe('Send and add the task')
  expect(box.querySelector('.mo-event-held')).toBeNull()
})

it('a step that invites someone who is no longer on the email is off', async () => {
  await withSteps([{ ...CALL, invites: ['someone@else.example'] }, TASK])
  await press(box.querySelector('[data-review-reply]'))
  expect(ticks()[0].disabled).toBe(true)
  expect(box.querySelector('.mo-steps')?.textContent).toContain('Someone it invites is no longer on this email')
  expect(sendWords()).toBe('Send and add the task')
})

it('steps that arrive while the reply is open start unticked', async () => {
  messages = [msg('c', ME, 3, 'Which day works?'), msg('draft', ME, 4, 'The 12th at 2:00 PM works.', { isDraft: true })]
  steps = [CALL]
  await show(frame({ back: unanswered }))
  expect(ticks().map((t) => t.checked)).toEqual([false])
  expect(sendWords()).toBe('Send follow-up')
})

it('Send sends the ticked ones only, once the Undo time is over, and says how each went', async () => {
  await withSteps()
  await press(box.querySelector('[data-review-reply]'))
  await press(ticks()[1])
  went = { message_id: 'm', thread_id: 't', steps: [{ ...CALL, status: 'failed', problem: 'Your calendar needs you to sign in again.' }] }
  vi.useRealTimers()
  vi.useFakeTimers()
  await act(async () => (box.querySelector('[data-compose-send]') as HTMLElement).click())
  expect(posts.some(([u]) => /send$/.test(u))).toBe(false)
  await act(async () => vi.advanceTimersByTimeAsync(60_000))
  vi.useRealTimers()
  await flush()
  expect(posts.find(([u]) => u.endsWith('/send'))?.[1].steps).toEqual([CALL.id])
  const failed = box.querySelector('[data-step="failed"]')
  expect(failed?.textContent).toContain('Your calendar needs you to sign in again.')
  expect(box.textContent).toContain('Next: Owen Marsh')
  await press(button('Try again'))
  expect(posts.at(-1)).toEqual([expect.stringContaining('/steps'), { retry: CALL.id }])
  expect(box.querySelector('[data-step="done"]')?.textContent).toContain('The call is booked')
})

it('Undo takes the steps back with the email', async () => {
  await withSteps()
  await press(box.querySelector('[data-review-reply]'))
  await press(box.querySelector('[data-compose-send]'))
  const undo = toast.mock.calls.find(([t]) => t === 'Sending…')![1] as { action: { onClick: () => void } }
  await act(async () => undo.action.onClick())
  await flush()
  expect(sendWords()).toBe('Send and do both')
  expect(posts.some(([u]) => /send$/.test(u))).toBe(false)
})

it('a long thread says where it stands, and answering it only what is settled; a shorter one says nothing', async () => {
  summary = { settled: 'The 12th', open: 'A time' }
  messages = messages.map((m) => ({ ...m, id: `long-${m.id}` }))
  await show()
  expect(box.querySelector('.mo-sum')?.textContent).toBe('5 emails since December 1SettledThe 12thStill openA time')
  await press(button('Reply'))
  expect(box.querySelector('.mo-sum')).toBeNull()
  expect(box.querySelector('[data-earlier]')?.textContent).toContain('Settled: The 12th')
  expect(posts.filter(([u]) => u.endsWith('/summary'))).toHaveLength(1)
  posts = []
  messages = messages.slice(0, 4)
  await act(async () => root.unmount())
  root = createRoot(box)
  await show()
  expect(box.querySelector('.mo-sum')).toBeNull()
  expect(posts.some(([u]) => u.endsWith('/summary'))).toBe(false)
})

it('junk says why first, its words are only words, and nothing answers it', async () => {
  trust = 'suspicious'
  messages = [{ ...msg('j', { name: 'Billing Support', email: 'help@acct.example' }, 5, ''), bodyHtml: '<style>a{}</style><p>Confirm your password at <a href="https://bad.example">this page</a></p><img src="https://bad.example/x.png">' as never, attachments: [{ name: 'form.html', size: 1, mimeType: 'text/html' }] as never }]
  await show(frame({ inSpam: true }))
  expect(box.querySelector('.mo-junk')?.textContent).toContain('In Spam.It looks like someone pretending to be a person or a company they aren’t. It came from help@acct.example. It mentions a password.')
  expect(box.querySelector('.mo-plain')?.textContent?.trim()).toBe('Confirm your password at this page')
  expect(box.querySelector('.mo-mail a, .mo-mail img, iframe')).toBeNull()
  expect(box.textContent).not.toContain('form.html')
  expect(button('Reply')).toBeUndefined()
  expect(box.querySelector('[aria-label=Done], [aria-label=Snooze]')).toBeNull()
  const act_ = keys.current as unknown as { reply: () => void; canReply: () => boolean }
  expect(act_.canReply()).toBe(false)
  await act(async () => act_.reply())
  expect(box.querySelector('[data-editor]')).toBeNull()
  trust = null
  await press(button('Not junk'))
  expect(posts.map(([u]) => u)).toContain('DELETE /api/account/email/threads/t/junk')
  expect(box.querySelector('.mo-junk')).toBeNull()
})
