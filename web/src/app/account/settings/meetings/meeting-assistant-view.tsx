'use client'

/**
 * Settings › Meetings: your AI assistant in meetings (roadmap #12 phase 2,
 * docs/plans/agent-joins-meetings.md §5). The meetings you sent it to, with
 * what it's doing now (scheduled, calling in, in the meeting, attended), the
 * questions it put to you and whether you answered, and a way out: cancel it,
 * skip one occurrence of a series, or pull it out of a meeting in progress.
 * Below, the recurring meetings it attends, each paused or stopped here.
 *
 * Sending it is from the chat ("go to my 3pm for me"): its card shows the
 * brief to approve. Everything reads and writes /api/account/meeting-agent;
 * the page only exists while MEETING_AGENT is on (./page.tsx).
 */
import { useCallback, useEffect, useState } from 'react'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/button'
import { attendanceActions, attendanceStatusLine, type AttendanceStatusName } from '@/lib/meeting-agent/status-copy'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

export const MEETING_AGENT_URL = '/api/account/meeting-agent'

interface Ask {
  at: string
  question: string
  messageId: string
}

interface Attendance {
  id: string
  title: string
  startsAt: string
  status: AttendanceStatusName
  statusDetail: string | null
  displayName: string
  asks: Ask[]
  captureId: string | null
  /** The series that sent it (727), or null for a meeting sent alone. */
  seriesRef: string | null
}

interface Series {
  id: string
  title: string
  pausedAt: string | null
}

interface Loaded {
  attendances: Attendance[]
  series: Series[]
}

const ACTION_LABEL = { cancel: 'Cancel', skip: 'Skip this one', pull_out: 'Pull it out' } as const

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
}

export function MeetingAssistantView() {
  const { name } = useAssistantName()
  const [data, setData] = useState<Loaded | null>(null)
  const [off, setOff] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(MEETING_AGENT_URL)
      if (res.status === 403) {
        setOff(true)
        return
      }
      if (!res.ok) throw new Error(String(res.status))
      setData((await res.json()) as Loaded)
    } catch {
      toast.error("Couldn't load your assistant's meetings.")
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (key: string, init: { url: string; method: 'DELETE' | 'PATCH'; body?: unknown }, done: string) => {
    setBusy(key)
    try {
      const res = await fetch(init.url, { method: init.method, ...(init.body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) } : {}) })
      if (!res.ok) throw new Error(String(res.status))
      toast.success(done)
      await load()
    } catch {
      toast.error('That didn’t go through. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsPage
      title="Meetings"
      line={`${name} can phone in to a meeting for you. It says it’s your AI assistant, speaks only from what you approved, and texts you when it needs you. To send it, ask in the chat: “go to my 3pm for me”.`}
    >
      {off ? (
        <SettingsGroup>
          <p className="py-4 text-[15px] text-muted-foreground">Sending your assistant to meetings isn’t turned on yet.</p>
        </SettingsGroup>
      ) : !data ? (
        <SettingsGroup>
          <p className="py-4 text-[15px] text-muted-foreground">Loading…</p>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup title="Meetings">
            {data.attendances.length === 0 ? (
              <p className="py-4 text-[15px] text-muted-foreground">You haven’t sent your assistant to a meeting yet.</p>
            ) : (
              <ul>
                {data.attendances.map((a, i) => {
                  const actions = attendanceActions(a.status, !!a.seriesRef)
                  return (
                    <li key={a.id} className={i > 0 ? 'st-line' : undefined} data-attendance={a.id}>
                      <SettingsRow
                        label={a.title || 'Meeting'}
                        hint={
                          <>
                            <p>{when(a.startsAt)}</p>
                            <p>{attendanceStatusLine(a.status, a.statusDetail)}</p>
                            {a.asks.length > 0 && (
                              <ul className="mt-1 space-y-0.5">
                                {a.asks.map((q) => (
                                  <li key={q.messageId}>Asked you: {q.question}</li>
                                ))}
                              </ul>
                            )}
                          </>
                        }
                      >
                        {actions.length > 0 &&
                          actions.map((action) => (
                            <Button
                              key={action}
                              size="sm"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => act(`${a.id}:${action}`, { url: `${MEETING_AGENT_URL}?id=${encodeURIComponent(a.id)}`, method: 'DELETE' }, action === 'pull_out' ? 'Your assistant is leaving the meeting.' : 'Cancelled.')}
                            >
                              {ACTION_LABEL[action]}
                            </Button>
                          ))}
                      </SettingsRow>
                    </li>
                  )
                })}
              </ul>
            )}
          </SettingsGroup>

          {data.series.length > 0 && (
            <SettingsGroup title="Recurring meetings" line={`${name} goes to each one with the same brief.`}>
              <ul>
                {data.series.map((s, i) => (
                  <li key={s.id} className={i > 0 ? 'st-line' : undefined} data-series={s.id}>
                    <SettingsRow label={s.title || 'Recurring meeting'} hint={s.pausedAt ? 'Paused.' : 'Goes every time.'}>
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act(`${s.id}:pause`, { url: MEETING_AGENT_URL, method: 'PATCH', body: { series_id: s.id, paused: !s.pausedAt } }, s.pausedAt ? 'Turned back on.' : 'Paused.')}>
                        {s.pausedAt ? 'Turn on' : 'Pause'}
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act(`${s.id}:stop`, { url: `${MEETING_AGENT_URL}?series_id=${encodeURIComponent(s.id)}`, method: 'DELETE' }, 'Stopped.')}>
                        Stop
                      </Button>
                    </SettingsRow>
                  </li>
                ))}
              </ul>
            </SettingsGroup>
          )}
        </>
      )}
    </SettingsPage>
  )
}
