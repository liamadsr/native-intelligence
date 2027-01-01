'use client'

/**
 * Settings › What the agent can do: "What the agent has earned" and "What I did on my own
 * today" (docs/plans/earned-autonomy.md §5, §6). Shown only while
 * EARNED_AUTONOMY is on (the route says `enabled`); off, it renders nothing.
 *
 * Under 'record' it is read-only: each kind, its level, its record and what it
 * still needs (or why it always asks). Under 'graduate' each row carries the
 * person's own decisions (Liam, 11-27, decision 1: their yes to "handle this
 * kind yourself" is their final yes; "Revoke stays available at any time"):
 * Hand it over (only where the server says it is earned), Not now, Always ask,
 * Revoke; and today's actions, each one still in its undo window with a Stop,
 * which dismisses its card (the Undo).
 */
import { useCallback, useEffect, useState } from 'react'
import { toast } from '@/lib/toast'
import type { KindSummary } from '@/lib/autonomy/records'
import { LEVEL_WORDS, needsLine, recordLine } from '@/lib/autonomy/lines'
import type { KindDecision } from '@/lib/autonomy/decide'
import { Button } from '@/components/ui/button'
import { SettingsGroup, SettingsRow } from '../settings-parts'

export const EARNED_AUTONOMY_URL = '/api/account/autonomy/earned'
const ATTENTION_ITEMS_URL = '/api/account/attention-items'

interface ActionRow {
  id: string
  title: string | null
  status: 'scheduled' | 'running' | 'ran' | 'failed' | 'cancelled' | 'undone'
  run_at: string
  ran_at: string | null
  card_id: string | null
  reason: string | null
}

const STATUS_WORDS: Record<ActionRow['status'], string> = {
  scheduled: 'Going out shortly',
  running: 'Going out now',
  ran: 'Done',
  failed: 'Did not go through',
  cancelled: 'Sent back to you to approve',
  undone: 'You stopped it',
}

function time(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
}

export function EarnedAutonomySection() {
  const [kinds, setKinds] = useState<KindSummary[] | null>(null)
  const [actions, setActions] = useState<ActionRow[]>([])
  const [enabled, setEnabled] = useState(false)
  const [graduating, setGraduating] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(EARNED_AUTONOMY_URL, { cache: 'no-store' })
      if (!res.ok) return
      const body = (await res.json()) as { enabled?: boolean; mode?: string; kinds?: KindSummary[]; actions?: ActionRow[] }
      setEnabled(body.enabled === true)
      setGraduating(body.mode === 'graduate')
      setKinds(Array.isArray(body.kinds) ? body.kinds : [])
      setActions(Array.isArray(body.actions) ? body.actions : [])
    } catch {
      // The rest of the page works without it.
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const decide = useCallback(
    async (kindKey: string, decision: KindDecision) => {
      setBusy(true)
      try {
        const res = await fetch(EARNED_AUTONOMY_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind_key: kindKey, decision }),
        })
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(body.error ?? 'Could not save')
        }
        if (decision === 'hand_over') toast('Handed over: the agent does these and tells you, with 5 minutes to stop each one')
        if (decision === 'revoke') toast('Taken back: these ask you first again')
        await load()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not save')
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  const stop = useCallback(
    async (cardId: string) => {
      setBusy(true)
      try {
        const res = await fetch(ATTENTION_ITEMS_URL, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: cardId, action: 'dismiss' }),
        })
        if (!res.ok) throw new Error('Could not stop it')
        toast('Stopped. That kind asks you first again.')
        await load()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not stop it')
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  if (!enabled || !kinds) return null
  return (
    <>
      <SettingsGroup
        title="What the agent has earned"
        line={
          graduating
            ? 'Your record with the agent, per kind of work. When you always approve a kind, the agent offers to do it itself and tell you, with 5 minutes to stop each one. It only does that with your yes, and you can take it back here at any time.'
            : 'Your record with the agent, per kind of work. For now everything still waits for your yes.'
        }
      >
        {kinds.length === 0 ? (
          <p className="py-4 text-[15px] leading-[22px] text-muted-foreground">
            Nothing yet. As you approve or dismiss the agent’s cards, each kind of work shows up here.
          </p>
        ) : (
          <ul>
            {kinds.map((kind, i) => {
              const choices =
                !graduating || kind.alwaysAsks ? null : kind.level !== 'ask' ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(kind.key, 'revoke')}>
                    Take it back
                  </Button>
                ) : kind.blocked === 'pinned' ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(kind.key, 'allow_offers')}>
                    Allow offers again
                  </Button>
                ) : kind.eligible === 'tell' ? (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => void decide(kind.key, 'hand_over')}>
                      Hand it over
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(kind.key, 'not_now')}>
                      Not now
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(kind.key, 'never')}>
                      Always ask
                    </Button>
                  </>
                ) : null
              return (
                <li key={kind.key} className={i > 0 ? 'st-line' : undefined}>
                  <SettingsRow
                    label={kind.label}
                    hint={
                      <>
                        <p>{recordLine(kind)}</p>
                        <p>{needsLine(kind)}</p>
                      </>
                    }
                  >
                    <span className="text-sm text-muted-foreground">{LEVEL_WORDS[kind.level]}</span>
                  </SettingsRow>
                  {choices && <div className="flex flex-wrap gap-2 pb-4">{choices}</div>}
                </li>
              )
            })}
          </ul>
        )}
      </SettingsGroup>
      {graduating && (
        <SettingsGroup title="What I did on my own today">
          {actions.length === 0 ? (
            <p className="py-4 text-[15px] text-muted-foreground">Nothing on its own yet today.</p>
          ) : (
            actions.map((a) => (
              <SettingsRow
                key={a.id}
                label={a.title ?? 'An action'}
                hint={
                  <>
                    {STATUS_WORDS[a.status]} · {time(a.ran_at ?? a.run_at)}
                    {a.status === 'cancelled' && a.reason ? ` · ${a.reason}` : ''}
                  </>
                }
              >
                {a.status === 'scheduled' && a.card_id && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void stop(a.card_id as string)}>
                    Stop
                  </Button>
                )}
              </SettingsRow>
            ))
          )}
        </SettingsGroup>
      )}
    </>
  )
}
