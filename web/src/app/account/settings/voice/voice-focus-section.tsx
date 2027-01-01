'use client'

/**
 * Settings → Voice → Your voice → Listen only to people it knows: voice mode and
 * Interactive answer only the user and people Native Intelligence recognises by voice
 * (src/lib/voice/voice-focus.ts). Desktop only, and only on a build whose
 * `voice_status` says it sends speech audio (`speechAudio`); otherwise
 * nothing. Device-local (src/lib/voice/settings.ts `ni:voice:focus`), off
 * by default. It needs the voiceprint: untrained, the switch is off and
 * disabled and the row offers the enrollment flow.
 */

import { useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { isDesktopApp } from '@/lib/platform'
import { getVoiceFocus, setVoiceFocus } from '@/lib/voice/settings'
import { useVoiceStatus } from '@/lib/voice/status-store'
import { SettingsRow } from '../settings-parts'

export function VoiceFocusSection({ trained, onTrain }: { trained: boolean; onTrain: () => void }) {
  const status = useVoiceStatus()
  const [on, setOn] = useState(getVoiceFocus)

  const handleChange = useCallback((next: boolean) => {
    setOn(next)
    setVoiceFocus(next)
  }, [])

  if (!isDesktopApp() || status.speechAudio !== true) return null

  return (
    <div data-testid="voice-focus-section" data-trained={trained ? 'true' : 'false'}>
      <SettingsRow
        label="Listen only to people it knows"
        labelFor="voice-focus-switch"
        hint={
          trained
            ? 'Voice mode answers you and people it knows by voice. A TV or people nearby are ignored.'
            : 'Train your voice first, so it knows who you are.'
        }
      >
        {!trained && (
          <Button variant="outline" size="sm" onClick={onTrain}>
            Train your voice
          </Button>
        )}
        <Switch
          id="voice-focus-switch"
          aria-label="Voice focus"
          checked={trained && on}
          disabled={!trained}
          onCheckedChange={handleChange}
        />
      </SettingsRow>
    </div>
  )
}
