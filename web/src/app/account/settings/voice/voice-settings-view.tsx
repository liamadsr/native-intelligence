'use client'

/**
 * Voice settings — the status hub for the user's trained voiceprint, plus
 * (desktop only) read-aloud: the on-device voice that reads chat replies, Read
 * anywhere: the same voice reading text selected in any app, and voice mode:
 * talking with the chat. (The assistant's name is in Preferences.)
 *
 * NOT gated by isDesktopApp()/isLowerEnvironment(): teaching Native Intelligence your voice is
 * a real feature on every platform. "Your voice" has two states:
 *   • not enrolled → a row that launches the enrollment flow.
 *   • enrolled     → the trained date + quality label, with Train again and Remove.
 * Under it in both: Voice focus (desktop builds that send
 * speech audio only), which needs the voiceprint.
 *
 * Uses the shared use-voice-profile hook (GET /api/account/voice-profile),
 * which refetches on focus so returning from enrollment updates the view.
 */

import { useState } from 'react'
import { useSettingsNavigate } from '@/app/account/settings/settings-shell'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useVoiceProfile } from '@/hooks/use-voice-profile'
import { qualityLabel, type VoiceQualityLabel } from '@/lib/voice-profile/types'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'
import { ReadAloudSection } from './read-aloud-section'
import { ReadAnywhereSection } from './read-anywhere-section'
import { VoiceFocusSection } from './voice-focus-section'
import { VoiceModeSection } from './voice-mode-section'

const QUALITY_COPY: Record<VoiceQualityLabel, { label: string; hint: string | null }> = {
  excellent: { label: 'Excellent', hint: null },
  good: { label: 'Good', hint: null },
  fair: { label: 'Fair', hint: 'Train it again in a quieter room for a better match.' },
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export function VoiceSettingsView() {
  const navigate = useSettingsNavigate()
  const { status, loading, refresh } = useVoiceProfile()
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const enrolled = status?.enrolled === true
  /** The enrollment flow (Start, Train again, Voice focus's). */
  const train = () => navigate('/account/voice-enrollment')

  async function handleRemove() {
    setRemoving(true)
    setError(null)
    try {
      const res = await fetch('/api/account/voice-profile', { method: 'DELETE' })
      if (!res.ok) {
        setError('Couldn’t remove your voice profile. Try again.')
        return
      }
      setConfirmRemove(false)
      refresh()
    } catch {
      setError('Couldn’t remove your voice profile. Try again.')
    } finally {
      setRemoving(false)
    }
  }

  const quality =
    status?.quality != null ? QUALITY_COPY[qualityLabel(status.quality)] : null

  return (
    <SettingsPage title="Voice" line="How it knows you, and the voice it talks to you in.">
      <SettingsGroup title="Your voice">
        {loading && !status ? (
          <SettingsRow label="Loading…" />
        ) : enrolled ? (
          <SettingsRow
            label="Trained"
            hint={
              <>
                {[status?.createdAt ? formatDate(status.createdAt) : null, quality?.label].filter(Boolean).join('. ')}
                {quality?.hint && <span className="block text-[color:var(--st-warn)]">{quality.hint}</span>}
              </>
            }
          >
            <Button variant="outline" size="sm" onClick={train}>
              Train again
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmRemove(true)}
              className="text-muted-foreground hover:text-destructive"
            >
              Remove
            </Button>
          </SettingsRow>
        ) : (
          <SettingsRow label="Teach it your voice" hint="Read a 60-second story once.">
            <Button size="sm" onClick={train}>
              Start
            </Button>
          </SettingsRow>
        )}
        {/* Desktop only, on a build that sends speech audio. */}
        {!(loading && !status) && <VoiceFocusSection trained={enrolled} onTrain={train} />}
      </SettingsGroup>
      {enrolled && error && <p role="alert" className="st-foot !text-destructive">{error}</p>}
      {!(loading && !status) && (
        <p className="st-foot">
          In a meeting, Native Intelligence compares each speaker with your voice, so your words are marked as “You”.
          Your voice is private. Teammates can’t see or hear it. It works everywhere you use Native Intelligence, so you
          only need to do it once.
        </p>
      )}

      {/* Desktop only, when this build ships the on-device text-to-speech
          module (modules_list includes local-tts). Browsers and older desktop
          builds render nothing. */}
      <ReadAloudSection />

      {/* Desktop only, when this build can read selections: the same voice,
          for text selected in any app. */}
      <ReadAnywhereSection />

      {/* Desktop only, when voice_status says this build has chat voice. */}
      <VoiceModeSection />

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove your voice?"
        description="Native Intelligence stops knowing you in meetings until you train it again. This can’t be undone, but you can always train it again."
        confirmLabel="Remove"
        busy={removing}
        onConfirm={handleRemove}
      />
    </SettingsPage>
  )
}
