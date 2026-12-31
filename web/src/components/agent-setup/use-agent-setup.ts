'use client'

/**
 * Where a free account's agent setup stands, shared by every place that shows
 * it (Home, the chat, Settings, the setup page): one read for all of them.
 * Read once and never again for anyone else. Until the agent is on, it is read
 * again when the person comes back to the window (they were installing
 * something) and every few seconds while a place asks for it (`watch`).
 */
import { useCallback, useEffect, useState } from 'react'
import { AGENT_SETUP_CHANGED_EVENT, AGENT_SETUP_URL, type AgentSetup } from '@/lib/agent-setup/state'
import { getClientWorkspaceId } from '@/lib/workspace-fetch'
import { useComputerAsk } from '@/app/account/settings/models/use-computer-ask'

export const SETUP_WATCH_MS = 5_000

type Snapshot = { setup: AgentSetup | null; failed: boolean }
let snapshot: Snapshot = { setup: null, failed: false }
let readFor: string | null | undefined
let inFlight: Promise<AgentSetup | null> | null = null
const listeners = new Set<(s: Snapshot) => void>()

function publish(next: Snapshot) {
  snapshot = next
  listeners.forEach((l) => l(next))
}

export function readSetup(): Promise<AgentSetup | null> {
  if (inFlight) return inFlight
  readFor = getClientWorkspaceId()
  const reading = (async () => {
    try {
      const res = await fetch(AGENT_SETUP_URL, { cache: 'no-store' })
      const body = res.ok ? ((await res.json()) as AgentSetup) : null
      if (typeof body?.free === 'boolean') {
        publish({ setup: body, failed: false })
        return body
      }
    } catch {
      // Below: what was read before stays.
    }
    publish({ setup: snapshot.setup, failed: true })
    return null
  })()
  inFlight = reading
  void reading.finally(() => {
    inFlight = null
  })
  return reading
}

/** On a free account, as far as this window has read. */
export function knownFreeAccount(): boolean {
  return snapshot.setup?.free === true
}

/** TESTS ONLY: forget what was read. */
export function resetAgentSetupForTests(): void {
  snapshot = { setup: null, failed: false }
  readFor = undefined
  inFlight = null
}

export function useAgentSetup(opts: { enabled?: boolean; watch?: boolean } = {}): Snapshot {
  const { enabled = true, watch = false } = opts
  const [state, setState] = useState<Snapshot>(snapshot)

  useEffect(() => {
    if (!enabled) return
    listeners.add(setState)
    setState(snapshot)
    // A free account's waiting message is its workspace's: another workspace reads again.
    if (!snapshot.setup || (snapshot.setup.free && readFor !== getClientWorkspaceId())) void readSetup()
    const again = () => {
      if (snapshot.setup?.free !== false && document.visibilityState === 'visible') void readSetup()
    }
    const onReturn = () => {
      if (snapshot.setup?.step !== 'done' || snapshot.setup.held) again()
    }
    window.addEventListener(AGENT_SETUP_CHANGED_EVENT, again)
    window.addEventListener('focus', onReturn)
    return () => {
      listeners.delete(setState)
      window.removeEventListener(AGENT_SETUP_CHANGED_EVENT, again)
      window.removeEventListener('focus', onReturn)
    }
  }, [enabled])

  const free = state.setup?.free === true
  const settled = state.setup?.step === 'done' && !state.setup.held
  useEffect(() => {
    if (!enabled || !watch || !free || settled) return
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void readSetup()
    }, SETUP_WATCH_MS)
    return () => clearInterval(t)
  }, [enabled, watch, free, settled])

  return enabled ? state : { setup: null, failed: false }
}

export async function postSetup(body: Record<string, unknown>): Promise<{ ok: boolean; error: string | null }> {
  try {
    const res = await fetch(AGENT_SETUP_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) return { ok: true, error: null }
    const said = (await res.json().catch(() => null)) as { error?: unknown } | null
    return { ok: false, error: typeof said?.error === 'string' ? said.error : null }
  } catch {
    return { ok: false, error: null }
  }
}

export type AllowState = { kind: 'idle' } | { kind: 'asking' } | { kind: 'saving' } | { kind: 'declined' } | { kind: 'failed'; message: string | null }

/** The computer's yes may reach us a moment before it says so itself: the save is tried again until it has. */
const SAVE_TRIES = 6
const SAVE_EVERY_MS = 1_500

/**
 * "Allow on this Mac": the Mac shows its own confirm, and only a yes there
 * counts; then every job is set to run there. A Mac that said yes before is
 * not asked again.
 */
export function useAllowAgent(setup: AgentSetup | null): { state: AllowState; allow: () => void; reset: () => void } {
  const deviceId = setup?.computer?.deviceId ?? null
  const [saving, setSaving] = useState<'saving' | 'done' | { error: string | null } | null>(null)

  const save = useCallback(async () => {
    if (!deviceId) return
    setSaving('saving')
    let error: string | null = null
    for (let i = 0; i < SAVE_TRIES; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, SAVE_EVERY_MS))
      const done = await postSetup({ action: 'finish', deviceId })
      if (done.ok) {
        await readSetup()
        setSaving('done')
        return
      }
      error = done.error
    }
    setSaving({ error })
  }, [deviceId])

  const { ask, post, clear } = useComputerAsk((status) => {
    if (status === 'confirmed') void save()
  })

  const allow = () => {
    if (!deviceId) return
    setSaving(null)
    if (setup?.allowed) void save()
    else void post(deviceId, { backgroundAgent: { worker: 'claude-code', allow: true } })
  }

  let state: AllowState = { kind: 'idle' }
  if (saving === 'saving') state = { kind: 'saving' }
  else if (saving && saving !== 'done') state = { kind: 'failed', message: saving.error }
  else if (ask?.kind === 'asking' || ask?.kind === 'waiting') state = { kind: 'asking' }
  else if (ask?.kind === 'error') state = { kind: 'failed', message: ask.message }
  else if (ask?.kind === 'done' && ask.status === 'declined') state = { kind: 'declined' }
  else if (ask?.kind === 'done' && ask.status !== 'confirmed') state = { kind: 'failed', message: ask.message ?? (ask.status === 'expired' ? 'offline' : null) }

  return {
    state,
    allow,
    reset: () => {
      clear()
      setSaving(null)
    },
  }
}
