'use client'

import { useCallback } from 'react'
import { CallsSettings } from '@/components/calls/calls-settings'
import { useSettingsNavigate } from '../settings-context'

/** Settings › Calls (src/components/calls/calls-settings.tsx). */
export default function CallsSettingsPage() {
  const go = useSettingsNavigate()
  return <CallsSettings onOpenSettings={useCallback((sub: string) => go(`/account/settings/${sub}`), [go])} />
}
