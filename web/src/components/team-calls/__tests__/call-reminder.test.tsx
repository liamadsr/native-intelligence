// @vitest-environment jsdom
/** Turning on a call's notes or recording reminds the person to tell everyone; it never asks first. */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  requestNotes: vi.fn(),
  requestRecording: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
}))
vi.mock('@/lib/toast', () => ({ toast: m.toast }))
vi.mock('@/lib/platform', async (orig) => ({ ...(await orig<object>()), isDesktopApp: () => true }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel }
    return {
      auth: {
        getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      channel: () => channel,
      removeChannel: async () => {},
    }
  },
}))
vi.mock('@/app/account/workspace-switcher', () => ({ useWorkspaceId: () => 'ws-1' }))
vi.mock('../incoming-calls', () => ({ IncomingCalls: () => null }))
vi.mock('@/lib/team-calls/client', async (orig) => ({
  ...(await orig<object>()),
  fetchTeamCalls: async () => ({ available: true, features: { notes: true, recording: true }, rings: [] }),
  requestNotes: m.requestNotes,
  requestRecording: m.requestRecording,
}))
// The desktop's call window holds the call; this page shows it as the window says it is.
vi.mock('@/lib/team-calls/call-window', async (orig) => ({
  ...(await orig<object>()),
  parseCallWindowState: (payload: unknown) => payload,
  tellCallWindow: async () => {},
  onCallWindowEvent: (name: string, handler: (payload: unknown) => void) => {
    m.handlers.set(name, handler)
    return () => m.handlers.delete(name)
  },
}))

import { CALL_WINDOW_STATE_EVENT } from '@/lib/team-calls/call-window'
import { TeamCallsProvider, useTeamCalls, type TeamCallsApi } from '../team-calls-provider'

let api: TeamCallsApi
function Grab() {
  api = useTeamCalls()
  return null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  m.toast.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root.render(<TeamCallsProvider><Grab /></TeamCallsProvider>))
  await act(async () => m.handlers.get(CALL_WINDOW_STATE_EVENT)!({
    call: {
      callId: 'call-1', channelId: 'ch-1', workspaceId: 'ws-1', channelKind: 'dm', label: 'Rosa', memberId: 'mem-1', guests: [],
      features: { notes: true, recording: true },
      notes: { notes: false, notes_by: null, notes_state: 'none', capture_id: null, recording: 'off', recording_by: null },
    },
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const said = () => m.toast.mock.calls.map((c) => c[0])

it('reminds when notes turn on, not when they turn off', async () => {
  m.requestNotes.mockResolvedValueOnce({ ok: true, notes: true })
  await act(async () => api.setNotes(true))
  expect(m.requestNotes).toHaveBeenCalledWith('call-1', true)
  expect(said()).toEqual(['Let everyone know notes are on'])

  m.requestNotes.mockResolvedValueOnce({ ok: true, notes: false })
  await act(async () => api.setNotes(false))
  expect(said()).toHaveLength(1)
})

it('reminds when a recording starts, not when it stops', async () => {
  m.requestRecording.mockResolvedValue({ ok: true })
  await act(async () => api.setRecording('start'))
  expect(m.requestRecording).toHaveBeenCalledWith('call-1', 'start')
  expect(said()).toEqual(['Let everyone know this call is being recorded'])

  await act(async () => api.setRecording('stop'))
  expect(said()).toHaveLength(1)
})

it('says only what went wrong when the recording doesn’t start', async () => {
  m.requestRecording.mockResolvedValueOnce({ ok: false, line: 'The recording didn’t start. Try again.' })
  await act(async () => api.setRecording('start'))
  expect(said()).toEqual(['The recording didn’t start. Try again.'])
})
