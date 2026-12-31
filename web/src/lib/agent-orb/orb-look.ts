/**
 * What a person picked for their agent's orb: a color, and a hat with its own
 * color (components/agent-orb/ni-orb.ts draws them). Kept on the ACCOUNT like
 * the agent's name (lib/account-setting.ts, ./orb-look-store.ts),
 * `user_metadata.agent_orb`, so it follows them to every device, the iPhone
 * included. This file is the shape and its check, on the server
 * (api/account/profile) and the device alike: pure.
 *
 * The website never reads it: every orb there is DEFAULT_ORB_LOOK.
 */
import { COLORS, HATS, WEAR, type OrbLook } from '@/components/agent-orb/ni-orb'

export type { OrbLook } from '@/components/agent-orb/ni-orb'

/** Its key in `user_metadata` and in the profile GET/PATCH (api/account/profile). */
export const ORB_LOOK_PROFILE_FIELD = 'agent_orb'

/** Where this device keeps its copy (wiped at sign-out: main-chat/state-wipe.ts). */
export const ORB_LOOK_STORAGE_KEY = 'ni:agent-orb'

/** White, no hat: until its person picks. */
export const DEFAULT_ORB_LOOK: Readonly<OrbLook> = Object.freeze({ color: 'white', hat: 'none', wear: 'black' })

const has = <T extends object>(all: T, key: unknown): key is keyof T => typeof key === 'string' && Object.hasOwn(all, key)

/**
 * A stored, served or sent look, checked; null when it isn't one at all. A
 * color or a hat there no longer is falls back to the default and the rest
 * stays; anything else in it is dropped.
 */
export function parseOrbLook(raw: unknown): OrbLook | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { color, hat, wear } = raw as Record<string, unknown>
  return {
    color: has(COLORS, color) ? color : DEFAULT_ORB_LOOK.color,
    hat: HATS.find((h) => h === hat) ?? DEFAULT_ORB_LOOK.hat,
    wear: has(WEAR, wear) ? wear : DEFAULT_ORB_LOOK.wear,
  }
}

export function sameOrbLook(a: OrbLook, b: OrbLook): boolean {
  return a.color === b.color && a.hat === b.hat && a.wear === b.wear
}
