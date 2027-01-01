/**
 * The only way a free account runs our models: the two calls of the scripted
 * setup, each paid for from the person's allowance and the day's
 * (spend_text_signup, migration 764) BEFORE it runs. The prices are ceilings:
 * the most the clipped input and the kind's token limit can cost on the model
 * it is pinned to (first-look.ts), rounded well up, so nothing is settled after.
 */
import { getServiceClient } from '@/lib/supabase/service'

export const TEXT_SETUP_AI_USD: Readonly<Record<string, number>> = { setup_first_look: 0.08, setup_reword: 0.04 }

/** True when this call was paid for from a sign-up's allowance. Anything else goes on to the usual gate. */
export async function textSetupPays(kind: string, userId: string | null | undefined): Promise<boolean> {
  const usd = TEXT_SETUP_AI_USD[kind]
  if (usd === undefined || !userId) return false
  const { data, error } = await getServiceClient().rpc('spend_text_signup', { p_user: userId, p_kind: 'ai', p_usd: usd })
  if (error) console.error('[text-setup] ALERT AI not reserved:', error.message)
  return !error && data === true
}
