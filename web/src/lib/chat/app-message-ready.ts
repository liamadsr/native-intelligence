/**
 * Whether the database takes an in-app message's home turn (reason
 * 'app_message'): migration 735 widens home_turn's reason check and adds the
 * marker function `home_turn_takes_app_message()`. The code can roll out
 * before 735 is applied; until then the in-app hand-over stays off by itself
 * (the mint says no, the hand-over route refuses, Stop does nothing) and the
 * message runs on our models as before. Nothing else waits for 735: Slack,
 * texts, team chat and the scheduled turns use reasons the check already takes.
 *
 * Asked only after the cheaper checks say the job is on Claude Code. A yes is
 * kept for the life of the process (735 is never taken back); a no or a failed
 * call is kept for a minute, so the switch-on follows the migration within one.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const APP_MESSAGE_READY_FN = 'home_turn_takes_app_message'
/** How long a no (or a failed call) is kept before asking again. */
export const APP_MESSAGE_NOT_READY_TTL_MS = 60_000

let ready = false
let notReadyUntil = 0

export async function appMessageTurnsReady(svc: SupabaseClient, now: number = Date.now()): Promise<boolean> {
  if (ready) return true
  if (now < notReadyUntil) return false
  try {
    const { data, error } = await svc.rpc(APP_MESSAGE_READY_FN)
    if (!error && data === true) {
      ready = true
      return true
    }
  } catch {
    // A failed call is a no, asked again after the TTL.
  }
  notReadyUntil = now + APP_MESSAGE_NOT_READY_TTL_MS
  return false
}

/** Tests only: forget what was learned. */
export function resetAppMessageTurnsReady(): void {
  ready = false
  notReadyUntil = 0
}
