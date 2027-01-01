'use client'

/**
 * Settings → Dictation → In any app (Dictate anywhere): tap the right Option key in any app,
 * talk, tap it again, and the words are pasted where the cursor is
 * (desktop/src-tauri/src/dictate.rs; docs/plans/dictate-anywhere.md).
 *
 * One switch and nothing else to set up (Liam, 2026-10-25: less
 * configuration). It needs the Accessibility permission Read anywhere asks
 * for, through the same row and the same "Allow access". Off until turned on.
 *
 * Renders nothing in a browser, on a desktop build without it, or until the
 * on-device transcription is ready, unless it's already on: then it stays
 * reachable to turn off.
 */

import { useCallback, useEffect, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { useLocalModule } from '@/hooks/use-local-module'
import { LOCAL_STT_MODULE_ID, isLocalModuleUsable } from '@/lib/local-modules'
import { tauriBridge, type DictateStatus } from '@/lib/tauri-bridge'
import { SettingsGroup, SettingsRow } from '../settings-parts'
import { PermissionRow } from '../voice/read-anywhere-section'

const PERMISSION_POLL_MS = 1500

export function DictateAnywhereSection() {
  const [status, setStatus] = useState<DictateStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  const stt = useLocalModule(LOCAL_STT_MODULE_ID)
  const sttReady = isLocalModuleUsable(stt.info)

  const refresh = useCallback(async () => {
    setStatus(await tauriBridge.dictateStatus())
  }, [])

  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const granted = !!status?.accessibility && !!status?.keystrokes
  const waiting = !!status?.supported && !granted && (asked || !!status?.enabled)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => void refresh(), PERMISSION_POLL_MS)
    return () => window.clearInterval(timer)
  }, [waiting, refresh])

  const setEnabled = useCallback(async (on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await tauriBridge.dictateSetEnabled(on))
    } catch (e) {
      setError(String(e).includes('needs_permission') ? 'Allow access first.' : 'Couldn’t save that. Try again.')
    } finally {
      setBusy(false)
    }
  }, [])

  const requestAccess = useCallback(async () => {
    setAsked(true)
    setBusy(true)
    try {
      await tauriBridge.readSelectionRequestAccess()
    } catch {
      // The pane opened instead: the poll notices the grant.
    } finally {
      setBusy(false)
      void refresh()
    }
  }, [refresh])

  if (!status?.supported || (!sttReady && !status.enabled)) return null

  return (
    <div data-testid="dictate-anywhere-section">
      <SettingsGroup title="In any app">
        <PermissionRow
          accessibility={status.accessibility}
          keystrokes={status.keystrokes}
          asked={asked}
          busy={busy}
          onAllow={() => void requestAccess()}
        />
        <SettingsRow
          label="Type with your voice"
          hint="Tap the right ⌥ key, talk, and tap it again. Your words go where the cursor is."
        >
          <Switch
            aria-label="Type with your voice"
            checked={status.enabled}
            disabled={busy || (!status.enabled && !status.accessibility)}
            onCheckedChange={(on) => void setEnabled(on)}
          />
        </SettingsRow>
      </SettingsGroup>
      {status.enabled && status.error === 'no_event_tap' && (
        <p role="alert" className="st-foot !text-destructive">
          Native Intelligence can’t watch the right ⌥ key yet. Allow access above, then turn this off and on.
        </p>
      )}
      {error && <p role="alert" className="st-foot !text-destructive">{error}</p>}
    </div>
  )
}
