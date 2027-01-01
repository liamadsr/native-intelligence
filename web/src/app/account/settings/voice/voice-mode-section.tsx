'use client'

/**
 * Settings → Voice → Voice mode (docs/plans/chat-voice.md §3.4): how a spoken
 * conversation in chat behaves. Desktop only, and only on a build whose
 * `voice_status` says it has voice; a browser or an older desktop sees
 * nothing. The pause is device-local (src/lib/voice/settings.ts) and goes to
 * voice_start as `endSilenceMs`; talking over the agent always interrupts it
 * (not a setting). There is no background-noise setting: every session hears
 * turns by speech alone (settings.ts VOICE_NOISE_PROFILE). The voice itself is
 * Read aloud's, above.
 */

import { useCallback, useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { isDesktopApp } from '@/lib/platform'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { useVoiceStatus } from '@/lib/voice/status-store'
import { DEFAULT_VOICE_PAUSE, VOICE_PAUSE_OPTIONS, getVoicePause, setVoicePause, type VoicePause } from '@/lib/voice/settings'
import { SettingsGroup, SettingsRow } from '../settings-parts'

export function VoiceModeSection() {
  const status = useVoiceStatus()
  if (!isDesktopApp() || !status.available) return null

  return (
    <div data-testid="voice-mode-section">
      <SettingsGroup
        title="Voice mode"
        line={
          <>
            Press the waveform next to Send, talk, and hear the reply.
            {!status.conversation && (
              <> It needs On-device transcription (Settings → Recording) and Read aloud to be set up.</>
            )}
          </>
        }
      >
        <VoiceModeOptions />
      </SettingsGroup>
    </div>
  )
}

function VoiceModeOptions() {
  const { name } = useAssistantName()
  const [pause, setPause] = useState<VoicePause>(getVoicePause)

  const handlePause = useCallback((value: string) => {
    const next = VOICE_PAUSE_OPTIONS.find((o) => o.value === value)?.value ?? DEFAULT_VOICE_PAUSE
    setPause(next)
    setVoicePause(next)
  }, [])

  return (
    <SettingsRow label="Wait before answering" hint={`How long you stay quiet before ${name} answers.`}>
      <Select value={pause} onValueChange={handlePause}>
        <SelectTrigger className="w-40" aria-label="Pause before sending">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {VOICE_PAUSE_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  )
}
