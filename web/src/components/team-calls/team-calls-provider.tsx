'use client'

/**
 * Team calls on the page (calls plan, phase 5), mounted once in the
 * dashboard shell above every page and card, so a call goes on while the
 * person moves around the app:
 *
 *   - asks once whether calling is on here (GET /api/account/team-calls).
 *     Off (the LiveKit settings unset): nothing else happens, no call button
 *     shows anywhere (useTeamCalls().available is false), no ring is listened
 *     for;
 *   - listens for the person's rings (team_call_ring over Realtime, their
 *     own rows only by RLS) and shows the incoming-call surface
 *     (./incoming-calls.tsx) wherever they are;
 *   - holds the call this page is in (src/lib/team-calls/call-session.ts)
 *     and its panel (./call-panel.tsx, fetched with the call's first start:
 *     a page without a call loads neither it nor the LiveKit SDK), expanded
 *     or minimised to a bar.
 *
 *   - follows the active call's own row (team_call over Realtime) for its
 *     notes and recording (phase 6): the panel's "Notes are on" and
 *     recording indicators, for everyone in the call at once. Where the
 *     call recorder takes the notes, every call starts with them on (the
 *     server's choice) and nobody's microphone is held for them: the
 *     badge says they are on. Where Egress takes them, a call joined with
 *     notes on holds the microphone back until the person has seen that
 *     (the panel's notice), and a new call starts with notes on when the
 *     starter's "Auto-record meetings" setting is (the desktop app's own
 *     switch; a browser has none, so off). A recording always holds it.
 *
 * In the desktop app the call is not held here but in its own floating
 * window (src/lib/team-calls/call-window.ts; Liam, 11-18): this provider
 * asks the server as always, hands the answer to that window, and shows the
 * call as the window says it is (`active` without a connection of its own).
 * The window's page mounts this same provider with `callWindow`: there it
 * holds the call and its panel, and nothing else (no rings, no meeting
 * link). A desktop build from before the window, and any browser, keep the
 * call here.
 *
 * The team chat view (its call buttons, a call's message with Join) reads
 * all of this through useTeamCalls().
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { toast } from '@/lib/toast'
import { remindToTellEveryone } from '@/lib/capture-reminder'
import { createClient } from '@/lib/supabase/client'
import { lazyComponent } from '@/lib/lazy-component'
import { TeamCallSession, type CallEnd, type TeamCallJoin } from '@/lib/team-calls/call-session'
import {
  callFailureLine,
  fetchTeamCalls,
  requestAnswer,
  requestJoin,
  requestLeave,
  requestNotes,
  requestNotice,
  requestRecording,
  requestRing,
  requestStart,
  type CallPlace,
} from '@/lib/team-calls/client'
import { NO_CALL_FEATURES, holdMicOnJoin, type TeamCallFeatures, type TeamCallNotesView } from '@/lib/team-calls/notes'
import { isDesktopApp } from '@/lib/platform'
import { EMPTY_RINGS, ringReducer } from '@/lib/team-calls/ring-state'
import { TEAM_CALL_RING_COLUMNS, teamCallPlace, type TeamCallRing } from '@/lib/team-calls/types'
import { IncomingCalls } from './incoming-calls'
import { openTarget } from '@/lib/chat-cards/open-card'
import { fetchMeetingOf, requestDecide, requestRemoveGuest } from '@/lib/meeting-links/client'
import { useWorkspaceId } from '@/app/account/workspace-switcher'
import { registerReloadBlocker } from '@/lib/deploy-reload'
import { setClientWorkspaceId } from '@/lib/workspace-fetch'
import {
  CALL_WINDOW_ASK_EVENT,
  CALL_WINDOW_BEGIN_EVENT,
  CALL_WINDOW_CLOSED_EVENT,
  CALL_WINDOW_LEAVE_EVENT,
  CALL_WINDOW_STATE_EVENT,
  closeCallWindow,
  onCallWindowEvent,
  openCallWindow,
  parseCallWindowBegin,
  parseCallWindowState,
  showCallWindow,
  takeCallWindowCall,
  tellCallWindow,
  tellWindows,
  viewOfBegin,
  type CallWindowBegin,
  type TeamCallView,
} from '@/lib/team-calls/call-window'
import { MEETING_GUEST_COLUMNS, upsertGuest, type MeetingGuest } from '@/lib/meeting-links/shape'

const CallPanel = lazyComponent(() => import('./call-panel').then((m) => m.CallPanel))

/** The call the person is in, as any window shows it: held by this page, or by the desktop's call window. */
export type ActiveTeamCall = TeamCallView

/** The call this page itself is connected to. */
export interface HostedTeamCall extends TeamCallView {
  session: TeamCallSession
}

function viewOf(call: HostedTeamCall): TeamCallView {
  const { session: _session, ...view } = call
  return view
}

export interface TeamCallsApi {
  /** Calling is on here (LiveKit configured). False: no call entry point shows. */
  available: boolean
  /** What the server offers a call (notes, recording). */
  features: TeamCallFeatures
  active: ActiveTeamCall | null
  minimized: boolean
  setMinimized: (minimized: boolean) => void
  /** Start a call in a conversation (or join the one live there). */
  startCall: (channel: { id: string; kind: 'channel' | 'dm' | 'meeting'; label: string }) => Promise<void>
  /** Join a live call (a call's message's Join). */
  joinCall: (call: { callId: string; channelKind: 'channel' | 'dm' | 'meeting'; label: string }) => Promise<void>
  /** Ring people into the call this page is in. */
  ring: (memberIds: string[], names?: string[]) => Promise<void>
  leave: () => Promise<void>
  /** Turn the active call's notes on or off. */
  setNotes: (on: boolean) => Promise<void>
  /** Start or stop recording the active call. */
  setRecording: (action: 'start' | 'stop') => Promise<void>
  /** A meeting's waiting guest let into the active call, or declined. */
  decideGuest: (guestId: string, admit: boolean) => Promise<void>
  /** A meeting's guest removed, for good. */
  removeGuest: (guestId: string) => Promise<void>
}

const OFF: TeamCallsApi = {
  available: false,
  features: NO_CALL_FEATURES,
  setNotes: async () => {},
  setRecording: async () => {},
  decideGuest: async () => {},
  removeGuest: async () => {},
  active: null,
  minimized: false,
  setMinimized: () => {},
  startCall: async () => {},
  joinCall: async () => {},
  ring: async () => {},
  leave: async () => {},
}

const TeamCallsContext = createContext<TeamCallsApi>(OFF)

/** Team calls as the page has them; outside the provider (or with calling off), nothing is available. */
export function useTeamCalls(): TeamCallsApi {
  return useContext(TeamCallsContext)
}

const END_LINES: Partial<Record<CallEnd, string>> = {
  ended: 'The call ended.',
  elsewhere: 'You joined this call somewhere else.',
  removed: 'You were removed from the call.',
  failed: 'The call was lost. Join it again from the conversation.',
}

/** The starter's "Auto-record meetings" (the desktop app's switch; a browser has none). */
async function autoRecordOn(): Promise<boolean> {
  if (!isDesktopApp()) return false
  try {
    const { tauriBridge } = await import('@/lib/tauri-bridge')
    return (await tauriBridge.getMeetingDetectionState()).isAutoRecord === true
  } catch {
    return false
  }
}

export function TeamCallsProvider({
  children,
  callWindow = false,
}: {
  children: ReactNode
  /** This page is the desktop's call window (/hud/call): it holds the call the app's windows hand it, and only that. */
  callWindow?: boolean
}) {
  const [calling, setAvailable] = useState(false)
  // The call window exists only because calling is on.
  const available = callWindow || calling
  const [features, setFeatures] = useState<TeamCallFeatures>(NO_CALL_FEATURES)
  const [userId, setUserId] = useState<string | null>(null)
  const [rings, dispatch] = useReducer(ringReducer, EMPTY_RINGS)
  const [active, setActive] = useState<HostedTeamCall | null>(null)
  const [minimized, setMinimized] = useState(false)
  const activeRef = useRef<HostedTeamCall | null>(null)
  activeRef.current = active
  // The call the desktop's call window is in, as it says (a dashboard only).
  const [remote, setRemote] = useState<TeamCallView | null>(null)
  const remoteRef = useRef<TeamCallView | null>(null)
  remoteRef.current = remote
  /** The call window has said something about the call it was handed (it is up and has it). */
  const remoteHeard = useRef(false)
  /** A dashboard in the desktop app, until a build without the call window says so. */
  const popOut = useRef(!callWindow && isDesktopApp())
  /** The call window is changing calls: leaving the first is not the end of the window. */
  const switching = useRef(false)
  const workspaceId = useWorkspaceId()

  // Who is signed in (the ring channel's filter), as the presence mount reads it.
  useEffect(() => {
    const supabase = createClient()
    let alive = true
    void supabase.auth.getUser().then(({ data, error }) => {
      if (alive && !error) setUserId(data.user?.id ?? null)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user?.id ?? null))
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  // Is calling on here? Once per person.
  useEffect(() => {
    if (!userId || callWindow) return
    let alive = true
    void fetchTeamCalls().then((r) => {
      if (!alive) return
      setAvailable(r.available)
      setFeatures(r.features)
      if (r.available) dispatch({ type: 'sync', rings: r.rings })
    })
    return () => {
      alive = false
    }
  }, [userId, callWindow])

  // The person's rings, live; a (re)subscribe reads them all again.
  useEffect(() => {
    if (!available || !userId || callWindow) return
    const supabase = createClient()
    const channel = supabase
      .channel(`team-call-rings:${userId}:${Math.random().toString(36).slice(2, 10)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_call_ring', filter: `user_id=eq.${userId}` }, (payload) => {
        const row = payload.new as TeamCallRing | undefined
        if (row?.id) dispatch({ type: 'row', ring: row })
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        void supabase
          .from('team_call_ring')
          .select(TEAM_CALL_RING_COLUMNS)
          .in('state', ['ringing', 'busy'])
          .gt('expires_at', new Date().toISOString())
          .then(({ data }) => {
            if (data) dispatch({ type: 'sync', rings: data as TeamCallRing[] })
          })
      })
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [available, userId, callWindow])

  const begin = useCallback((call: CallPlace, join: TeamCallJoin, label: string) => {
    const session = new TeamCallSession(
      { callId: call.id, channelId: call.channelId, channelKind: call.channelKind, label, notesOffered: call.features.notes, liveNotes: call.features.liveNotes === true },
      {
        refreshJoin: async (noticeSeen) => {
          const again = await requestJoin(call.id, noticeSeen)
          return again.ok ? again.join : null
        },
        allowPublish: async () => {
          const ok = await requestNotice(call.id)
          if (!ok) toast('Your microphone couldn’t be turned on. Try again.')
          return ok
        },
        hangUp: () => requestLeave(call.id),
        onEnded: (why) => {
          setActive((cur) => (cur?.session === session ? null : cur))
          if (callWindow) {
            // The window's call is over: the app's windows say why, and the window goes. Changing calls, it stays.
            if (switching.current) return
            void tellWindows(CALL_WINDOW_STATE_EVENT, { call: null, ended: why }).then(closeCallWindow)
            return
          }
          const line = END_LINES[why]
          if (line) toast(line)
        },
      },
    )
    setActive({
      callId: call.id,
      channelId: call.channelId,
      workspaceId: call.workspaceId,
      channelKind: call.channelKind,
      label,
      session,
      memberId: call.memberId,
      features: call.features,
      notes: call.notes,
      guests: [],
    })
    setMinimized(false)
    session.setNotesMode(call.notes.notes)
    // Held for the notice: it is being recorded, Egress's notes are on by someone else, or the server gave a listen-only token.
    void session.connect(join, { holdMic: holdMicOnJoin(call) || join.canPublish === false })
  }, [callWindow])

  // The active call's own row: its notes and recording, as everyone in it sees them. Read once
  // more when the subscription is up, so a change between the join's answer and now isn't lost.
  const activeCallId = active?.callId ?? null
  useEffect(() => {
    if (!activeCallId) return
    const supabase = createClient()
    const apply = (row: (Partial<TeamCallNotesView> & { id?: string }) | null | undefined) => {
      const cur = activeRef.current
      if (!row || row.id !== activeCallId || !cur || cur.callId !== activeCallId) return
      const next: TeamCallNotesView = {
        notes: row.notes === true,
        notes_by: row.notes_by ?? null,
        notes_state: row.notes_state ?? cur.notes.notes_state,
        capture_id: row.capture_id ?? null,
        recording: row.recording ?? cur.notes.recording,
        recording_by: row.recording_by ?? null,
      }
      if (next.notes !== cur.notes.notes && next.notes_by !== cur.memberId) toast(next.notes ? 'Notes are on for this call.' : 'Notes are off for this call.')
      if (next.recording === 'on' && cur.notes.recording !== 'on' && next.recording_by !== cur.memberId) toast('This call is being recorded.')
      if (next.recording === 'failed' && cur.notes.recording !== 'failed') toast('The recording stopped: it couldn’t be written.')
      cur.session.setNotesMode(next.notes)
      setActive((a) => (a && a.callId === activeCallId ? { ...a, notes: next } : a))
    }
    const channel = supabase
      .channel(`team-call:${activeCallId}:${Math.random().toString(36).slice(2, 10)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_call', filter: `id=eq.${activeCallId}` }, (payload) =>
        apply(payload.new as Partial<TeamCallNotesView> & { id?: string }),
      )
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        void supabase
          .from('team_call')
          .select('id, notes, notes_by, notes_state, capture_id, recording, recording_by')
          .eq('id', activeCallId)
          .maybeSingle()
          .then(({ data }) => apply(data as (Partial<TeamCallNotesView> & { id?: string }) | null))
      })
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [activeCallId])

  // A meeting's lobby (phase 7): its guests waiting or let in, as the members in its call see them
  // (573's meeting_guest, readable by the conversation's members). Read once more when subscribed.
  const meetingChannel = active?.channelKind === 'meeting' ? active.channelId : null
  useEffect(() => {
    if (!meetingChannel || !activeCallId) return
    const supabase = createClient()
    const take = (rows: MeetingGuest[]) =>
      setActive((a) => {
        if (!a || a.callId !== activeCallId) return a
        let guests = a.guests
        for (const row of rows) guests = upsertGuest(guests, row)
        return { ...a, guests: guests.filter((g) => g.state === 'waiting' || (g.state === 'admitted' && g.call_id === activeCallId)) }
      })
    const channel = supabase
      .channel(`meeting-guests:${meetingChannel}:${Math.random().toString(36).slice(2, 10)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_guest', filter: `channel_id=eq.${meetingChannel}` }, (payload) => {
        const row = payload.new as MeetingGuest | undefined
        if (row?.id) take([row])
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        void supabase
          .from('meeting_guest')
          .select(MEETING_GUEST_COLUMNS)
          .eq('channel_id', meetingChannel)
          .in('state', ['waiting', 'admitted'])
          .order('requested_at', { ascending: true })
          .limit(100)
          .then(({ data }) => {
            if (data) take(data as MeetingGuest[])
          })
      })
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [meetingChannel, activeCallId])

  /**
   * One call action at a time, in order: a second one waits for the first,
   * never dropped (an Accept pressed while a start is on its way is
   * answered after it, not lost). Each asks the server first and leaves the
   * call this page is in only once the new one can be joined (a refused
   * answer never costs the person the call they were in).
   */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  const run = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(fn, fn)
    queueRef.current = next.catch(() => undefined)
    return next
  }, [])

  /**
   * Into a call the server said may be joined: out of the one this page is in, then in. In the
   * desktop app the call window joins it instead (and leaves the one it was in); this page holds
   * the call itself only where there is no such window.
   */
  const switchInto = useCallback(
    async (call: CallPlace, join: TeamCallJoin, label: string) => {
      const cur = activeRef.current
      if (!cur && remoteRef.current?.callId === call.id) {
        void showCallWindow()
        return
      }
      if (!cur && popOut.current) {
        // A call handed to the window that it never said it took (its page was still loading) is
        // replaced there by this one: left on the server from here, since nothing else will.
        const unheard = remoteRef.current
        if (unheard && !remoteHeard.current && unheard.callId !== call.id) await requestLeave(unheard.callId)
        const handed: CallWindowBegin = { call, join, label, workspaceId }
        const opened = await openCallWindow(handed)
        if (opened === 'opened') {
          // Shown at once; the window's own word replaces it as soon as it is in.
          remoteHeard.current = false
          setRemote(viewOfBegin(handed))
          return
        }
        if (opened === 'missing') popOut.current = false
      }
      if (cur && cur.callId !== call.id) await cur.session.leave()
      if (cur && cur.callId === call.id) {
        setMinimized(false)
        return
      }
      begin(call, join, label)
    },
    [begin, workspaceId],
  )

  /** The call on screen: this page's, or the call window's. */
  const shown: ActiveTeamCall | null = active ?? remote
  const shownRef = useRef<ActiveTeamCall | null>(null)
  shownRef.current = shown

  /** Open the call's panel: this page's, or the desktop's call window. */
  const openPanel = useCallback(() => {
    if (activeRef.current) setMinimized(false)
    else if (remoteRef.current) void showCallWindow()
  }, [])
  const minimize = useCallback(
    (to: boolean) => {
      if (activeRef.current) setMinimized(to)
      else if (!to) openPanel()
    },
    [openPanel],
  )

  const startCall = useCallback<TeamCallsApi['startCall']>(
    (channel) =>
      run(async () => {
        const cur = shownRef.current
        if (cur && cur.channelId === channel.id) {
          openPanel()
          return
        }
        // The recorder's notes are the server's to turn on (every call); Egress's, the starter's setting.
        const res = await requestStart(channel.id, features.notes && !features.liveNotes && (await autoRecordOn()))
        if (!res.ok) {
          toast(callFailureLine(res.why))
          return
        }
        await switchInto(res.call, res.join, channel.label)
      }),
    [run, switchInto, openPanel, features.notes, features.liveNotes],
  )

  const joinCall = useCallback<TeamCallsApi['joinCall']>(
    (call) =>
      run(async () => {
        if (shownRef.current?.callId === call.callId) {
          openPanel()
          return
        }
        const res = await requestJoin(call.callId)
        if (!res.ok) {
          toast(callFailureLine(res.why))
          return
        }
        await switchInto(res.call, res.join, call.label)
      }),
    [run, switchInto, openPanel],
  )

  /**
   * Accept: answered on the server first. Answered (here, or settled
   * elsewhere): the ring stops here, as it does everywhere. Not answered (a
   * network failure): it keeps ringing here, and the person is told.
   */
  const accept = useCallback(
    (ring: TeamCallRing) =>
      run(async () => {
        const res = await requestAnswer(ring.id, true)
        if (!res.ok) {
          toast(res.why === 'failed' ? 'Couldn’t answer. It’s still ringing: try again.' : callFailureLine(res.why))
          if (res.why !== 'failed') dispatch({ type: 'settle', ringId: ring.id })
          return
        }
        dispatch({ type: 'settle', ringId: ring.id })
        if (!res.join || !res.call) {
          toast(res.state === 'declined' ? 'You declined this call elsewhere.' : 'That call has ended.')
          return
        }
        await switchInto(res.call, res.join, teamCallPlace(ring) ?? ring.caller_name)
      }),
    [run, switchInto],
  )

  /** Decline: on the server first; not reached, it keeps ringing here, and the person is told. */
  const decline = useCallback(async (ring: TeamCallRing) => {
    const res = await requestAnswer(ring.id, false)
    if (!res.ok && res.why === 'failed') {
      toast('Couldn’t decline. It’s still ringing: try again.')
      return
    }
    dispatch({ type: 'settle', ringId: ring.id })
  }, [])

  const ring = useCallback<TeamCallsApi['ring']>(async (memberIds, names) => {
    const cur = shownRef.current
    if (!cur || memberIds.length === 0) return
    const made = await requestRing(cur.callId, memberIds)
    if (made === null) {
      toast('Couldn’t ring them. Try again.')
      return
    }
    const who = names?.length === 1 ? names[0] : 'They'
    if (made.length === 0) toast(names?.length === 1 ? `${who} can’t be rung for this call right now.` : 'Nobody new to ring for this call.')
    else if (made.every((r) => r.state === 'busy')) toast(names?.length === 1 ? `${who} is in another call. They’ll see you called.` : 'They’re in other calls. They’ll see you called.')
    else toast(names?.length === 1 ? `Ringing ${who}…` : `Ringing ${made.length} people…`)
  }, [])

  const leave = useCallback(async () => {
    const held = activeRef.current
    if (held) {
      await held.session.leave()
      return
    }
    const away = remoteRef.current
    if (!away) return
    if (remoteHeard.current) {
      // The call window hangs up and goes; its word (and the desktop's, when it is gone) clears the call here.
      await tellCallWindow(CALL_WINDOW_LEAVE_EVENT)
      return
    }
    // The window never came up with the call: left on the server from here, and the window closed.
    setRemote(null)
    await requestLeave(away.callId)
    await closeCallWindow()
  }, [])

  const setNotes = useCallback<TeamCallsApi['setNotes']>(async (on) => {
    const cur = shownRef.current
    if (!cur) return
    const res = await requestNotes(cur.callId, on)
    if (!res.ok) {
      if (res.line) toast(res.line)
      return
    }
    if (on && res.notes) remindToTellEveryone('notes')
    // The row's Realtime update follows; this is the person's own press, drawn now.
    if (activeRef.current?.callId === cur.callId) activeRef.current.session.setNotesMode(res.notes)
    setActive((a) => (a && a.callId === cur.callId ? { ...a, notes: { ...a.notes, notes: res.notes, notes_by: a.memberId, notes_state: res.notes ? 'capturing' : a.notes.notes_state } } : a))
  }, [])

  const setRecording = useCallback<TeamCallsApi['setRecording']>(async (action) => {
    const cur = shownRef.current
    if (!cur) return
    const res = await requestRecording(cur.callId, action)
    if (!res.ok) {
      toast(res.line)
      return
    }
    if (action !== 'start') return
    remindToTellEveryone('recording')
    setActive((a) => (a && a.callId === cur.callId && a.notes.recording !== 'on' ? { ...a, notes: { ...a.notes, recording: 'starting', recording_by: a.memberId } } : a))
  }, [])

  const decideGuest = useCallback<TeamCallsApi['decideGuest']>(async (guestId, admit) => {
    const res = await requestDecide(guestId, admit)
    if (!res.ok) toast(res.line)
    else if (admit && res.state !== 'admitted') toast(res.state === 'declined' ? 'Someone else declined them.' : 'They’re no longer waiting.')
  }, [])

  const removeGuest = useCallback<TeamCallsApi['removeGuest']>(async (guestId) => {
    const res = await requestRemoveGuest(guestId)
    if (!res.ok) toast(res.line)
  }, [])

  // A meeting link opened by a member (src/app/m/[token]/page.tsx sends them to /account?meeting=<conversation>):
  // team chat on the meeting's conversation, and into its call. Once, then the address is clean.
  const meetingAsked = useRef(false)
  useEffect(() => {
    if (!available || callWindow || meetingAsked.current || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const channelId = params.get('meeting')
    // Switching workspace first: the page reloads with `meeting` kept (dashboard-shell.tsx).
    if (!channelId || !/^[0-9a-f-]{36}$/i.test(channelId) || params.get('switch_to')) return
    meetingAsked.current = true
    params.delete('meeting')
    const rest = params.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`)
    // Into the call first: its message makes the conversation used, so team chat's list has it when it opens there.
    void fetchMeetingOf(channelId)
      .then((m) => startCall({ id: channelId, kind: 'meeting', label: m?.title ?? 'Meeting' }))
      .then(() => openTarget({ type: 'team_chat', channelId }, { from: 'meeting-link', reuse: true }))
  }, [available, callWindow, startCall])

  // A dashboard in the desktop app: the call window's call, as the window says it. Asked for once
  // this page listens (a call may be on already), and gone when the desktop says the window is.
  useEffect(() => {
    if (callWindow || !isDesktopApp()) return
    const offState = onCallWindowEvent(CALL_WINDOW_STATE_EVENT, (payload) => {
      const state = parseCallWindowState(payload)
      if (!state) return
      remoteHeard.current = state.call !== null
      remoteRef.current = state.call
      setRemote(state.call)
      const line = state.call === null && state.ended ? END_LINES[state.ended] : undefined
      if (line) toast(line)
    })
    const offClosed = onCallWindowEvent(CALL_WINDOW_CLOSED_EVENT, () => {
      // Gone without saying its call was over (closed from outside, its page lost): the server is told from here.
      const left = remoteRef.current
      if (left) void requestLeave(left.callId)
      remoteHeard.current = false
      remoteRef.current = null
      setRemote(null)
    })
    void tellCallWindow(CALL_WINDOW_ASK_EVENT)
    return () => {
      offState()
      offClosed()
    }
  }, [callWindow])

  // The call window: the call it is for (asked of the desktop once the page is up), another handed
  // to it while it is open, a dashboard's Leave, and a dashboard asking what call it is in.
  useEffect(() => {
    if (!callWindow) return
    let alive = true
    const take = (handed: { begin: CallWindowBegin; fresh: boolean } | null) =>
      run(async () => {
        if (!alive) return
        if (!handed) {
          // Nothing to join (the page loaded with no call kept for it): the window has no purpose.
          if (!activeRef.current) await closeCallWindow()
          return
        }
        const { begin: next, fresh } = handed
        const cur = activeRef.current
        if (cur?.callId === next.call.id) return
        if (cur) {
          switching.current = true
          try {
            await cur.session.leave()
          } finally {
            switching.current = false
          }
        }
        // This page has no workspace of its own: its requests go to the call's (the members "Ring people" lists).
        setClientWorkspaceId(next.call.workspaceId, { persist: false })
        if (fresh) {
          begin(next.call, next.join, next.label)
          return
        }
        // The page loaded again mid-call (its web view was restarted): the token it was handed may be spent.
        const again = await requestJoin(next.call.id)
        if (again.ok) begin(again.call, again.join, next.label)
        else await tellWindows(CALL_WINDOW_STATE_EVENT, { call: null, ended: again.why === 'ended' ? 'ended' : 'failed' }).then(closeCallWindow)
      })
    // Asked of the desktop only once this page hears a call handed over: the desktop hands them to a page that said it is up.
    const offBegin = onCallWindowEvent(
      CALL_WINDOW_BEGIN_EVENT,
      (payload) => void take(parseCallWindowBegin(payload)),
      () => void takeCallWindowCall().then(take),
    )
    const offLeave = onCallWindowEvent(CALL_WINDOW_LEAVE_EVENT, () => void activeRef.current?.session.leave())
    const offAsk = onCallWindowEvent(CALL_WINDOW_ASK_EVENT, () => {
      const cur = activeRef.current
      if (cur) void tellWindows(CALL_WINDOW_STATE_EVENT, { call: viewOf(cur) })
    })
    return () => {
      alive = false
      offBegin()
      offLeave()
      offAsk()
    }
  }, [callWindow, begin, run])

  // The call window says its call to every window, on each change of it.
  useEffect(() => {
    if (callWindow && active) void tellWindows(CALL_WINDOW_STATE_EVENT, { call: viewOf(active) })
  }, [callWindow, active])

  // Signed out (or another person signed in): out of the call, the call window's too. The shell going
  // away: out of the call this page holds (the call window's goes on: it is not this page's).
  const signedIn = useRef(false)
  useEffect(() => {
    if (userId) {
      signedIn.current = true
      return
    }
    void activeRef.current?.session.leave()
    if (signedIn.current && remoteRef.current) void tellCallWindow(CALL_WINDOW_LEAVE_EVENT)
    signedIn.current = false
  }, [userId])
  useEffect(() => () => void activeRef.current?.session.leave(), [])

  // A new deploy never reloads a page out of the call it holds (src/lib/deploy-reload.ts).
  useEffect(() => registerReloadBlocker(() => !!activeRef.current), [])

  // A page closing leaves the call (LiveKit's own page-leave handling disconnects; this tells the server too).
  useEffect(() => {
    if (!active) return
    const onHide = () => {
      if (navigator.sendBeacon) navigator.sendBeacon(`/api/account/team-calls/${active.callId}/leave`)
    }
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [active])

  const api = useMemo<TeamCallsApi>(
    () =>
      available
        ? { available, features, active: shown, minimized: active ? minimized : false, setMinimized: minimize, startCall, joinCall, ring, leave, setNotes, setRecording, decideGuest, removeGuest }
        : OFF,
    [available, features, shown, active, minimized, minimize, startCall, joinCall, ring, leave, setNotes, setRecording, decideGuest, removeGuest],
  )

  return (
    <TeamCallsContext.Provider value={api}>
      {children}
      {available && !callWindow && <IncomingCalls state={rings} dispatch={dispatch} inCall={shown?.callId ?? null} onAccept={accept} onDecline={decline} />}
      {active && (
        <CallPanel
          key={active.callId}
          call={active}
          minimized={minimized}
          onMinimize={setMinimized}
          onLeave={leave}
          windowed={callWindow}
          workspaceId={callWindow ? active.workspaceId : null}
        />
      )}
    </TeamCallsContext.Provider>
  )
}
