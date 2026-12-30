'use client'

/**
 * The look the person picked for their agent (./orb-look.ts), live: the
 * account's, with a copy on this device read at once, so the orb never shows
 * white first (lib/account-setting.ts). Another window saving, the desktop's
 * talk circle included, arrives as a `storage` event.
 */
import { useSyncExternalStore } from 'react'
import { createAccountSetting } from '@/lib/account-setting'
import { DEFAULT_ORB_LOOK, ORB_LOOK_PROFILE_FIELD, ORB_LOOK_STORAGE_KEY, parseOrbLook, sameOrbLook, type OrbLook } from './orb-look'

const setting = createAccountSetting<OrbLook>({
  field: ORB_LOOK_PROFILE_FIELD,
  storageKey: ORB_LOOK_STORAGE_KEY,
  parse: parseOrbLook,
  same: sameOrbLook,
})

const current = (): OrbLook => setting.get() ?? DEFAULT_ORB_LOOK
const getServerState = (): OrbLook => DEFAULT_ORB_LOOK

/** The look in effect: the saved one, else white with no hat. */
export function useOrbLook(): OrbLook {
  return useSyncExternalStore(setting.subscribe, current, getServerState)
}

/** Save a look to the account; false (and the old look back) when it wasn't taken. */
export function saveOrbLook(look: OrbLook): Promise<boolean> {
  return setting.save(look)
}

/** Tests only: a fresh page (read again from storage on next use). */
export function __resetOrbLookForTests(): void {
  setting.resetForTests()
}
