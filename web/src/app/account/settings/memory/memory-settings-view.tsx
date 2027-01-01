'use client'

import { WhatNiLearned } from '@/components/memory/what-ni-learned'
import { SettingsGroup, SettingsPage } from '../settings-parts'

/**
 * Settings → Memory: what Native Intelligence has learned, every area (one-agent plan
 * Part 3, "Memory"). The same editor sits on each area's page once S3 gives
 * the areas their pages.
 *
 * Learning is on by default (Liam, 2026-10-17): there is no switch. What Native Intelligence
 * notices about the person (their chats, how they write their sent mail, read
 * live and never kept) is live at once and marked "Native Intelligence noticed this", with
 * a one-tap remove. Only workspace lines wait for an owner or admin.
 */
export function MemorySettingsView() {
  return (
    <SettingsPage title="Memory" line="What you’ve told it, and what it has noticed.">
      <SettingsGroup>
        <WhatNiLearned className="py-5" />
      </SettingsGroup>
    </SettingsPage>
  )
}
