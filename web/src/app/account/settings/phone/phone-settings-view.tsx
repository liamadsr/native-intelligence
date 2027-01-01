'use client'

/**
 * Settings › Phone: the phone section (components/communication/phone-section.tsx)
 * on its own page. The 10DLC campaign and the texts Native Intelligence sends name this page
 * (nativeintelligence.dev/account/settings/phone), so it stays; the agent panel's
 * Communication tab shows the same section.
 */

import { PhoneSection } from '@/components/communication/phone-section'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { SettingsPage } from '../settings-parts'

export function PhoneSettingsView() {
  const { name } = useAssistantName()
  return (
    <SettingsPage title="Phone" line={`Text ${name} from your phone, or call it.`}>
      <PhoneSection />
    </SettingsPage>
  )
}
