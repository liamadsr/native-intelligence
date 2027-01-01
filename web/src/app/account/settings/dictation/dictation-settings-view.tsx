'use client'

/**
 * Settings → Dictation (Liam, 2026-10-25): how dictated words come out, in the
 * chat box and, on the desktop, in any app.
 *
 *   - Dictate anywhere: tap right ⌥ in any app, talk, tap it again
 *     (./dictate-anywhere-section; desktop only, renders nothing elsewhere).
 *   - Remove filler words: um, uh and similar left out (@/lib/voice/fillers),
 *     on by default, this device's setting.
 *
 * Names and terms are corrected automatically from Settings → Vocabulary.
 */
import { useEffect, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { getRemoveFillers, setRemoveFillers } from '@/lib/voice/fillers'
import { SettingsGroup, SettingsLink, SettingsPage, SettingsRow } from '../settings-parts'
import { DictateAnywhereSection } from './dictate-anywhere-section'

export function DictationSettingsView() {
  return (
    <SettingsPage title="Dictation" line="Talk instead of typing.">
      <SettingsGroup title="Your words">
        <FillerWords />
        <SettingsLink
          href="/account/settings/vocabulary"
          label="Vocabulary"
          small="Names and terms are spelled right by themselves, from here."
        />
      </SettingsGroup>
      <DictateAnywhereSection />
    </SettingsPage>
  )
}

function FillerWords() {
  const [on, setOn] = useState(true)
  useEffect(() => setOn(getRemoveFillers()), [])
  return (
    <SettingsRow label="Remove filler words" hint="“Um”, “uh” and sounds like them.">
      <Switch
        aria-label="Remove filler words"
        checked={on}
        onCheckedChange={(next) => {
          setRemoveFillers(next)
          setOn(next)
        }}
      />
    </SettingsRow>
  )
}
