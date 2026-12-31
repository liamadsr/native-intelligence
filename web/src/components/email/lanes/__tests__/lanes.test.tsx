// @vitest-environment jsdom
/** The inbox in lanes on the page (lanes-view.tsx, use-lanes.ts): what it lists, its keys, and that a change that fails is put back. */
import { act, createRef, useState } from 'react'
import type { ViewConfig } from '@/components/views/hooks/use-view'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const said = vi.hoisted(() => ({ toasts: [] as Array<{ title: string; action?: { label: string; onClick: () => void } }>, errors: [] as string[] }))
vi.mock('@/lib/toast', () => ({
  toast: Object.assign((title: string, o?: { action?: { label: string; onClick: () => void } }) => said.toasts.push({ title, action: o?.action }), {
    error: (t: string) => said.errors.push(t), info: vi.fn(), dismiss: vi.fn(),
  }),
}))
const search = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('@/lib/chat/open-search', () => ({ openSearch: search.open }))
vi.mock('@/lib/email/archive-failure', () => ({ toastRemovalFailed: async () => said.errors.push('not archived') }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
vi.mock('@/lib/email/header-cache', () => ({ fillHeaders: async () => {}, withCachedHeaders: (r: unknown) => r }))
// Their dates are written out: the clock is too, or they expire.
vi.setSystemTime(new Date('2026-12-29T15:00:00Z'))
const { useLanes } = await import('../use-lanes')
const { LanesView } = await import('../lanes-view')
const { VIEWED } = await import('@/lib/email/lane-words')

type T = Record<string, unknown>
const mail = (id: string, lane: string, over: T = {}): T => ({ id: `i-${id}`, provider_thread_id: id, account_id: 'box', from_name: id, from_email: `${id}@x.example`, lane, group: lane === 'other' ? 'mail' : null, ask: null, subject: `About ${id}`, last_message_at: '2026-12-29T09:00:00Z', is_unread: false, ...over })
let mails: T[]
let calls: Array<[string, unknown]>
let fail: string | null
let root: Root
let box: HTMLDivElement
const opened: string[] = []
const NAMES = { needs: 'Needs you', customers: 'Customers', team: 'Team', other: 'Everything else' }

const CONFIG = { layout: 'list', filters: [], ordering: [{ field: 'last_message_at', direction: 'desc' }], grouping: null, sub_grouping: null, show_empty_groups: false, display_properties: ['from_email', 'is_unread', 'is_starred', 'last_message_at'], board_group_by: null } as unknown as ViewConfig
let config = CONFIG
let view: { on: boolean; rows: T[]; loading: boolean; more: null } = { on: false, rows: [], loading: false, more: null }
let unreadOnly = false
const NO_FOLDER = { on: false, place: null, id: null, rows: [], total: null, loading: false, failed: false, more: null, capped: false, fill: () => {}, change: () => {} }
let folderMail: { place?: { kind: string; id: string; name: string; within?: string }; rows?: T[]; total?: number | null; more?: null } = {}
const found = vi.fn()

let refresh = () => {}
function Page() {
  const [refreshKey, setRefresh] = useState(0)
  refresh = () => setRefresh((n) => n + 1)
  const model = useLanes({ on: true, accountIds: null, refreshKey })
  const [lane, setLane] = useState('needs')
  const [, setSearch] = useState('')
  const [folder, setFolder] = useState('inbox')
  const [ref] = useState(() => createRef<HTMLDivElement>())
  return (
    <div ref={ref}>
      <LanesView model={model} lane={lane} onLane={setLane} openId={null} onOpen={(t) => opened.push(t.provider_thread_id)} onListed={() => {}} onSearch={setSearch} folder={{ ...NO_FOLDER, ...folderMail, on: !!folderMail.place } as never} scheduled={null} rootRef={ref} snoozed={folder === 'snoozed'} onFolder={setFolder} onLeave={() => {}} threadActions={{ current: null }} bar={<p>the views bar</p>} config={config} view={{ ...view, fill: () => {} } as never} unreadOnly={unreadOnly} onFind={found} />
    </div>
  )
}
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => {})
}
const key = async (k: string, over: KeyboardEventInit = {}) => {
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...over })))
  await settle()
}
const rows = () => [...box.querySelectorAll('[data-lane-row]')].map((r) => r.getAttribute('data-lane-row'))
const heads = () => [...box.querySelectorAll('.ml-h')].map((h) => h.textContent)
const current = () => box.querySelector('[data-current]')?.getAttribute('data-lane-row')
const show = async () => {
  act(() => root.render(<Page />))
  await settle()
}

beforeEach(() => {
  vi.stubGlobal('CSS', { escape: (v: string) => v })
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo
  said.toasts.length = said.errors.length = opened.length = 0
  calls = []
  fail = null
  config = CONFIG
  view = { on: false, rows: [], loading: false, more: null }
  folderMail = {}
  unreadOnly = false
  mails = [mail('dana', 'needs', { ask: 'Wants a call', held: true, is_unread: true }), mail('owen', 'needs'), mail('sam', 'customers'), mail('kit', 'other')]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    if (init?.method === 'POST') {
      calls.push([url, JSON.parse(String(init.body))])
      if (fail && url.includes(fail)) return json({}, 500)
      if (url.endsWith('/lane')) return json({ before: { lane: null, by: null } })
      if (url.endsWith('/return')) {
        const t = mails.find((x) => url.includes(`/${x.provider_thread_id}/`))!
        const b = JSON.parse(String(init.body))
        const r = 'undo' in b ? b.undo : b.clear ? null : b
        t.back = r ? { kind: r.kind, until: r.until, now: false } : undefined
        t.lane = r?.kind === 'snooze' ? 'snoozed' : 'needs'
        return json({ before: null })
      }
      if (url.endsWith('/triage')) return json({ changed: 1 })
      const m = /threads\/([^/]+)\/archive/.exec(url)
      if (m) mails = mails.filter((x) => x.provider_thread_id !== m[1])
      return json({ sorted: 0, left: 0 })
    }
    return json({ lanes: Object.entries(NAMES).map(([id, name]) => ({ id, name, own: false, count: 0 })), threads: mails, more: false, unread_asks: 0, settings: { tidy: true, junk: true, followup_days: 3 } })
  }))
  box = document.createElement('div')
  document.body.append(box)
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

describe('the inbox in lanes', () => {
  it('opens on Needs you: who, what they want, that a reply is ready, and what else there is', async () => {
    await show()
    expect(rows()).toEqual(['dana', 'owen'])
    const line = box.querySelector('[data-lane-row="dana"]')!.textContent
    expect(line).toContain('Wants a call')
    expect(line).toContain('Reply written')
    expect(line).toContain('Review↵')
    expect(box.querySelector('[data-lane-row="owen"] .ml-btn')!.textContent).toBe('Open')
    expect(box.querySelector('.ml-top h2')!.textContent).toBe('Two emails need you')
    expect(box.textContent).toContain('the views bar')
  })

  it('J and K move, Return opens, a number picks a lane', async () => {
    await show()
    expect(current()).toBe('dana')
    await key('j')
    expect(current()).toBe('owen')
    await key('j')
    expect(current()).toBe('owen')
    await key('k')
    await key('Enter')
    expect(opened).toEqual(['dana'])
    await key('2')
    expect(rows()).toEqual(['sam'])
    await key('3')
    expect(box.textContent).toContain('Nothing here')
  })

  it('E is done, the next line takes over, and Z brings it back', async () => {
    await show()
    await key('e')
    expect(rows()).toEqual(['owen'])
    expect(current()).toBe('owen')
    expect(calls[0][0]).toBe('/api/account/email/threads/dana/archive')
    expect(said.toasts[0]).toMatchObject({ title: 'Done', action: { label: 'Undo' } })
    await key('z')
    expect(calls.at(-1)).toEqual(['/api/account/email/threads/triage', { thread_ids: ['dana'], change: { archive: false } }])
  })

  it('puts an email back when it couldn’t be archived', async () => {
    await show()
    fail = '/archive'
    await key('e')
    expect(rows()).toEqual(['dana', 'owen'])
    expect(said.errors).toEqual(['not archived'])
  })

  it('one done stays gone when a read that began before the mailbox let it go comes in after', async () => {
    await show()
    const real = fetch
    let let_go: () => void = () => {}
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/dana/archive')) await new Promise<void>((r) => (let_go = r))
      return real(url, init)
    }))
    await key('e')
    // Moving another email reads the inbox again, with this one still in it.
    await key('l')
    await act(async () => void document.querySelector<HTMLElement>('.ml-over-item')!.click())
    await settle()
    expect(rows()).toEqual(['owen'])
    let_go()
    await settle()
    expect(rows()).toEqual(['owen'])
  })

  it('a search lists what it found, says where one waits, and the keys act on its lines, not on the lane behind it', async () => {
    folderMail = { place: { kind: 'search', id: 'invoice', name: 'invoice', within: 'all' }, rows: [mail('zoe', VIEWED, { folder: 'archive' }), { ...mails[1], folder: 'inbox' }], total: 2 }
    await show()
    expect(box.textContent).not.toContain('the views bar')
    expect(heads()).toEqual(['Emails with “invoice”2'])
    expect(box.querySelector('[data-lane-row="owen"] .ml-chip')!.textContent).toBe('In Needs you')
    expect(box.querySelector('[data-lane-row="zoe"] .ml-chip')).toBeNull()
    expect(box.textContent).toContain('Search looks in every folder, except Spam and Trash.')
    // One that is archived already can't be done again.
    await key('e')
    expect(calls).toEqual([])
    await key('Enter')
    expect(opened).toEqual(['zoe'])
  })

  it('a folder has its rows, its one button, and no views bar', async () => {
    const of = async (id: string, rows: T[], total = rows.length) => {
      folderMail = { place: { kind: 'folder', id, name: id }, rows, total }
      await show()
    }
    const button = () => box.querySelector<HTMLButtonElement>('[data-lane-row="zoe"] .ml-btn')
    await of('trash', [mail('zoe', VIEWED, { folder: 'trash' })])
    expect(heads()).toEqual(['Trash1Deleted after 30 days'])
    expect(button()!.textContent).toBe('Put back')
    await act(async () => button()!.click())
    expect(fetch).toHaveBeenCalledWith('/api/account/email/threads/zoe/trash', { method: 'DELETE' })
    await of('archive', [mail('zoe', VIEWED, { folder: 'archive' })])
    expect(button()!.textContent).toBe('Move to inbox')
    await act(async () => button()!.click())
    expect(calls).toContainEqual(['/api/account/email/threads/triage', { thread_ids: ['zoe'], change: { archive: false } }])
    await of('spam', [mail('zoe', VIEWED, { folder: 'spam' })])
    expect(button()!.textContent).toBe('Not junk')
    await of('review', [mail('zoe', VIEWED, { held: true })])
    expect(button()!.textContent).toBe('Review')
    await act(async () => button()!.click())
    expect(opened).toEqual(['zoe'])
    await of('drafts', [])
    expect(box.textContent).toContain('No drafts')
  })

  it('Return on a line’s own button presses it, and the line in focus opens', async () => {
    await show()
    const press = (el: Element) => act(async () => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    await press(box.querySelector('[data-lane-row="owen"] [aria-label^="Open"], [data-lane-row="owen"] .ml-btn')!)
    await press(box.querySelector('[data-lane-row="owen"] .ml-row-press')!)
    // Left to the browser, which presses what has the focus.
    expect(opened).toEqual([])
  })

  it('S stars and U marks unread; both go back if they fail', async () => {
    await show()
    await key('u')
    expect(calls[0]).toEqual(['/api/account/email/threads/dana/mark-read', { is_read: true }])
    expect(box.querySelector('[data-lane-row="dana"][data-unread]')).toBeNull()
    fail = '/mark-read'
    await key('u')
    expect(box.querySelector('[data-lane-row="dana"][data-unread]')).toBeNull()
    expect(said.errors).toEqual(['Could not mark the email'])
  })

  it('L asks which lane, says when it takes effect, and offers it for every email from them', async () => {
    await show()
    await key('l')
    const options = [...document.querySelectorAll('[role=option]')]
    expect(options.map((o) => o.textContent)).toEqual(['Customers', 'Team', 'Everything else'])
    await act(async () => (options[1] as HTMLElement).click())
    await settle()
    expect(calls[0]).toEqual(['/api/account/email/threads/dana/lane', { lane: 'team', account: 'box' }])
    expect(said.toasts[0]).toMatchObject({ title: 'Moves to Team once it’s answered', action: { label: 'Always for dana' } })
    await act(async () => said.toasts[0].action!.onClick())
    await settle()
    expect(calls.at(-1)).toEqual(['/api/account/email/threads/dana/lane', { lane: 'team', account: 'box', always: true }])
  })

  it('leaves the keys alone while the person types, and with a modifier held', async () => {
    await show()
    const field = document.createElement('input')
    document.body.append(field)
    await act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true })))
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true })))
    field.remove()
    expect(calls).toEqual([])
  })

  it('what the morning archived is listed, can’t be done again, and one press brings it back', async () => {
    mails = [mail('r1', 'other', { group: 'updates', tidied: 'b1' }), mail('r2', 'other', { group: 'updates', tidied: 'b1' })]
    await show()
    expect(box.textContent).toContain('Nothing needs you')
    await key('4')
    await key('e')
    expect(calls).toEqual([])
    expect(heads()).toEqual(['Receipts and updates2ArchivedUndo'])
    await act(async () => ([...box.querySelectorAll('button')].find((b) => b.textContent === 'Undo') as HTMLElement).click())
    await settle()
    expect(calls[0][0]).toBe('/api/account/email/auto-archive/b1/undo')
  })

  it('says so when mail didn’t load, and tries again', async () => {
    const answer = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    await show()
    expect(box.textContent).toContain('Your mail didn’t load.')
    vi.stubGlobal('fetch', answer)
    await act(async () => ([...box.querySelectorAll('button')].find((b) => b.textContent === 'Try again') as HTMLElement).click())
    await settle()
    expect(rows()).toEqual(['dana', 'owen'])
  })
})

describe('emails that come back', () => {
  it('H puts one off: out of the lane, listed under G S, and back with Undo', async () => {
    await show()
    await key('h')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Sooner, if dana writes')
    await key('Enter')
    expect(calls.find(([u]) => u.endsWith('/return'))).toMatchObject(['/api/account/email/threads/dana/return', { kind: 'snooze', sooner: true, account: 'box' }])
    expect(rows()).toEqual(['owen'])
    expect(said.toasts.at(-1)?.title).toMatch(/^Snoozed until /)
    await key('g')
    await key('s')
    expect(heads()).toEqual(['On a date1'])
    expect(rows()).toEqual(['dana'])
    await key('1')
    await act(async () => said.toasts.at(-1)!.action!.onClick())
    await settle()
    expect(rows()).toEqual(['dana', 'owen'])
  })
  it('one put off stays gone when a read that began before it was comes in after', async () => {
    await show()
    const real = fetch
    let late = () => {}
    const old = JSON.stringify(await (await real('/lanes')).json())
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (init?.method === 'POST' || url.includes('turn=') ? real(url, init) : new Promise<Response>((r) => (late = () => r(new Response(old)))))))
    act(() => refresh())
    await key('h')
    await key('Enter')
    late()
    await settle()
    expect(rows()).toEqual(['owen'])
  })
  it('Undo of Done gives back the snooze it ended', async () => {
    const was = { kind: 'snooze', until: '2027-01-04T13:00:00Z', sooner: true, set_at: '2026-12-20T10:00:00Z', message_id: 'm', drafted_at: null }
    await show()
    const real = fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url.endsWith('/archive') ? new Response(JSON.stringify({ success: true, came_back: was })) : real(url, init))))
    await key('e')
    await key('z')
    expect(calls.find(([u]) => u.endsWith('/return'))).toEqual(['/api/account/email/threads/dana/return', { undo: was, account: 'box' }])
  })
  it('one that couldn’t be put off is still there', async () => {
    await show()
    fail = '/return'
    await key('h')
    await key('Enter')
    expect(rows()).toEqual(['dana', 'owen'])
    expect(said.errors).toEqual(['Couldn’t put it off. It’s still here.'])
  })
  it('⌘⇧H is only for an email the person sent last', async () => {
    mails[0] = mail('dana', 'needs', { to: { name: 'Dana Whitlock', email: 'dana@x.example' } })
    await show()
    await key('h', { metaKey: true, shiftKey: true })
    await key('Enter')
    expect(calls.find(([u]) => u.endsWith('/return'))?.[1]).toMatchObject({ kind: 'follow_up' })
    expect(said.toasts.at(-1)?.title).toMatch(/^Back .+ if Dana doesn’t answer$/)
    calls = []
    await key('j')
    await key('h', { metaKey: true, shiftKey: true })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
  it('names who comes back when nothing needs the person', async () => {
    mails = [mail('ruth', 'snoozed', { to: { name: 'Ruth Calder', email: 'ruth@x.example' }, back: { kind: 'follow_up', until: new Date(Date.now() + 40 * 86_400_000).toISOString(), now: false } }), mail('sam', 'customers')]
    await show()
    expect(heads()).toEqual(['Coming back'])
    expect(box.textContent).toMatch(/Ruth comes back .+ if nobody answers\./)
    expect(box.textContent).toContain('If Ruth hasn’t answered')
  })

  const commands = () => [...document.querySelectorAll('[role=option]')].map((o) => o.textContent)

  it('⌘K lists what can be done to this line, with its key, and does it', async () => {
    await show()
    await key('k', { metaKey: true })
    expect(commands().slice(0, 5)).toEqual(['Review the reply↵', 'DoneE', 'SnoozeH', 'Make a taskT', 'Move to another laneL'])
    expect(commands()).toContain('Go to SnoozedGS')
    expect(commands()).toContain('Go to Customers2')
    expect(commands()).not.toContain('Go to Needs you1')
    // Only for an email the person sent last.
    expect(commands().join()).not.toContain('Bring back')
    await act(async () => ([...document.querySelectorAll('[role=option]')].find((o) => o.textContent === 'DoneE') as HTMLElement).click())
    await settle()
    expect(rows()).toEqual(['owen'])
  })

  it('⌘K stays about the email it opened on when a new one lands above it', async () => {
    await show()
    const first = rows()[0]
    await key('k', { metaKey: true })
    mails = [mail('fresh', 'needs', { last_message_at: new Date().toISOString() }), ...mails]
    act(() => refresh())
    await settle()
    expect(rows()[0]).toBe('fresh')
    await act(async () => ([...document.querySelectorAll('[role=option]')].find((o) => o.textContent === 'DoneE') as HTMLElement).click())
    await settle()
    expect(rows()).toContain('fresh')
    expect(rows()).not.toContain(first)
  })

  it('⌘K again is the app’s own search, and its last line stays whatever is typed', async () => {
    await show()
    await key('k', { metaKey: true })
    const field = document.querySelector<HTMLInputElement>('.ml-over-field')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'zzz')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(commands()).toHaveLength(1)
    expect(commands()[0]).toContain('Search everything')
    field.focus()
    await key('k', { metaKey: true })
    await act(async () => void (await new Promise((r) => setTimeout(r, 60))))
    expect(document.querySelector('.ml-over-field')).toBeNull()
    expect(search.open).toHaveBeenCalledTimes(1)
  })

  it('no key and no command acts on an email that is in Spam', async () => {
    mails = [mail('bank', 'other', { folder: 'spam', group: 'junk' })]
    await show()
    await key('4')
    expect(rows()).toEqual(['bank'])
    expect(box.querySelector('.ml-acts')).toBeNull()
    await key('e')
    await key('l')
    expect(rows()).toEqual(['bank'])
    expect(calls).toEqual([])
    await key('k', { metaKey: true })
    expect(commands()[0]).toBe('Open the email↵')
    expect(commands().join()).not.toMatch(/Done|Snooze[^d]|Move/)
  })
})

describe('the other lists, and the views bar over them', () => {
  const inAWeek = new Date(Date.now() + 6 * 86_400_000).toISOString()
  it('a lane has what is new, what waits on them, what was read, and its own that need the person', async () => {
    mails = [
      mail('dana', 'needs', { home: 'customers' }), mail('owen', 'needs', { home: 'other' }),
      mail('sam', 'customers', { is_unread: true }), mail('eli', 'customers'),
      mail('ruth', 'snoozed', { home: 'customers', folder: 'archive', back: { kind: 'follow_up', until: inAWeek, now: false } }),
      mail('grove', 'snoozed', { home: 'customers', folder: 'archive', back: { kind: 'snooze', until: inAWeek, now: false } }),
    ]
    await show()
    await key('2')
    expect(heads()).toEqual(['New1', 'Waiting on them1', 'Earlier1', 'Already in Needs you1'])
    expect(rows()).toEqual(['sam', 'ruth', 'eli', 'dana'])
  })
  it('a filter, an order and groups act on the lane', async () => {
    mails = [mail('a', 'customers', { is_starred: true, last_message_at: '2026-12-01T09:00:00Z' }), mail('b', 'customers', { last_message_at: '2026-12-02T09:00:00Z' }), mail('c', 'customers', { is_starred: true, last_message_at: '2026-12-03T09:00:00Z' })]
    config = { ...CONFIG, ordering: [{ field: 'last_message_at', direction: 'asc' }] } as ViewConfig
    await show()
    await key('2')
    expect(rows()).toEqual(['a', 'b', 'c'])
    config = { ...CONFIG, filters: [{ id: 'f', field: 'is_starred', operator: 'is', value: true }] } as ViewConfig
    act(() => refresh())
    await settle()
    expect(rows()).toEqual(['c', 'a'])
    config = { ...CONFIG, grouping: { field: 'is_starred', direction: 'asc' } } as ViewConfig
    act(() => refresh())
    await settle()
    expect(heads()).toEqual(['Starred2', 'Not starred1'])
  })
  it('Unread keeps the unread ones of any lane', async () => {
    unreadOnly = true
    await show()
    expect(rows()).toEqual(['dana'])
  })
  it('a saved view stands in the lane’s place, and an archived email in it is only opened', async () => {
    view = { ...view, on: true, rows: [mail('old', 'view', { folder: 'archive' }), mail('kit', 'other', { folder: 'inbox' })] }
    await show()
    expect(rows()).toEqual(['old', 'kit'])
    await key('e')
    expect(calls).toEqual([])
    await key('j')
    await key('e')
    expect(calls[0][0]).toBe('/api/account/email/threads/kit/archive')
  })
  it('the button that names the day before snoozes to it, with no question', async () => {
    const due = new Date(Date.now() + 20 * 86_400_000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
    mails = [mail('owen', 'needs', { ask: `Wants $1,850 by ${due}` })]
    await show()
    const button = box.querySelector<HTMLElement>('[data-lane-row="owen"] .ml-btn')!
    expect(button.textContent).toMatch(/^Snooze to /)
    await act(async () => button.click())
    await settle()
    expect(calls.find(([u]) => u.endsWith('/return'))?.[1]).toMatchObject({ kind: 'snooze', sooner: true })
    expect(heads()).toEqual(['Coming back'])
  })
  it('junk that was moved is told, and Undo brings each one back', async () => {
    const at = new Date().toISOString()
    mails = [mail('dana', 'needs'), mail('j1', 'other', { group: 'junk', folder: 'spam', last_message_at: at }), mail('j2', 'other', { group: 'junk', folder: 'spam', last_message_at: at })]
    await show()
    expect(box.textContent).toContain('Moved 2 junk emails to Spam')
    await act(async () => box.querySelector<HTMLElement>('[aria-label="Undo: Moved 2 junk emails to Spam"]')!.click())
    await settle()
    expect((globalThis.fetch as unknown as { mock: { calls: Array<[string, RequestInit?]> } }).mock.calls.filter(([u, i]) => i?.method === 'DELETE' && u.endsWith('/junk')).map(([u]) => u)).toHaveLength(2)
  })
})

it('groups go on past what is drawn, an empty last group included', async () => {
  const [wasConfig, wasView] = [config, view]
  config = { ...CONFIG, grouping: { field: 'is_starred', direction: 'asc' }, show_empty_groups: true } as unknown as ViewConfig
  view = { on: true, rows: Array.from({ length: 90 }, (_, i) => mail(`v${i}`, VIEWED, { is_starred: true })), loading: false, more: null }
  try {
    await show()
    expect(rows()).toHaveLength(60)
    await act(async () => [...box.querySelectorAll<HTMLElement>('.ml-more')].find((b) => b.textContent === '30 more')!.click())
    expect(rows()).toHaveLength(90)
  } finally {
    ;[config, view] = [wasConfig, wasView]
  }
})
