/**
 * The account a phone number makes (./setup/account.ts claims its place first),
 * once the person proved the number: the button behind the link texted to them
 * (./signup.ts step 4), or the code typed on the home page (./phone-web-code.ts):
 *
 *   1. the auth user, by phone (confirmed: the link just proved it), with a
 *      placeholder name the handle_new_user trigger needs to build the
 *      workspace and owner row (the agent learns the real names during
 *      setup, src/lib/onboarding/text-setup.ts). `app_metadata.signup_via`
 *      is 'sms'. A number an older account still carries on its auth row
 *      (it unlinked the number, the number moved to someone else, or it is
 *      only that account's business line) is freed from that account first
 *      (migrations 457 and 464 release_signup_number):
 *      numbers get recycled, so the person who proved the number gets a
 *      fresh account, never someone else's. A phone-only account (no email:
 *      ./business-line.ts accountEmail) has no other way in once its number
 *      is gone, so its connections (mail, calendar) are switched off rather
 *      than left syncing for nobody. An account with an email still has a
 *      way in, so its connections stay;
 *   2. the workspace is named what they said their business is called (from the
 *      home page they say it by text, after), and
 *      takes the service-business edition (adoptBusinessEdition), so the app
 *      and the agent say the owner's words: jobs, customers, calls;
 *   3. the number is linked and verified on user_phone, on the Native Intelligence line,
 *      with the version of the consent words they agreed to (alert texts on: consent.ts),
 *      and any other row for the number is removed, business lines too (a
 *      sign-up runs only for a number with no NI-line holder, and the link
 *      just proved who holds the phone now: privacy first);
 *   4. the member row skips the web wizard (onboarding_completed_at) and
 *      carries `onboarding_progress.text_signup`, which turns the setup by
 *      text on and holds what else they wrote (`said`).
 *
 * A failure after the user exists removes it again (best-effort), so the
 * person's next try starts clean.
 *
 * The first text is ./setup/account.ts welcomeTextAccount's.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { adoptBusinessEdition } from '@/lib/editions/resolve'
import { consentCoversAlerts } from './consent'
import { accountEmail } from './business-line'

/** The name the auth trigger builds the workspace and owner row with, until setup learns theirs. */
export const SIGNUP_PLACEHOLDER_NAME = 'Owner'
/** An account a text sign-up made. */
export interface PhoneAccount {
  userId: string
  workspaceId: string
  phone: string
}

export type CreatePhoneAccountResult = { ok: true; account: PhoneAccount } | { ok: false; error: string }

/** Make the account for a number that just proved itself with its link. Never throws. */
export async function createPhoneAccount(supabase: SupabaseClient, args: { phone: string; nowMs: number; businessName: string | null; said: string | null; consentVersion: string }): Promise<CreatePhoneAccountResult> {
  const { phone } = args
  const at = new Date(args.nowMs).toISOString()
  let userId: string | null = null
  try {
    const create = () =>
      supabase.auth.admin.createUser({
        phone,
        phone_confirm: true,
        user_metadata: { full_name: SIGNUP_PLACEHOLDER_NAME },
        app_metadata: { signup_via: 'sms' },
      })
    let created = await create()
    if (created.error?.code === 'phone_exists') {
      // An older account's auth row still carries the number, but no verified
      // NI-line link does (else this text would have gone to that account's
      // agent; a business line is reached on a business's number only).
      const released = await supabase.rpc('release_signup_number', { p_phone: phone })
      if (released.error) return { ok: false, error: `release failed: ${released.error.message}` }
      const releasedIds = Array.isArray(released.data) ? (released.data as unknown[]).filter((id): id is string => typeof id === 'string') : []
      if (releasedIds.length) {
        const phoneOnly = await phoneOnlyAccounts(supabase, releasedIds)
        const { error: offError } = phoneOnly.length ? await supabase.from('connected_account').update({ is_enabled: false }).in('user_id', phoneOnly) : { error: null }
        console.info(
          `[sms-signup] released a number from ${releasedIds.length} older account(s); connections off for ${phoneOnly.length} phone-only: ${offError ? `failed (${offError.message})` : 'yes'}`,
        )
      }
      created = await create()
    }
    if (created.error || !created.data.user) return { ok: false, error: `create failed: ${created.error?.message ?? 'no user'}` }
    userId = created.data.user.id

    // The trigger made the workspace and the owner row.
    const { data: member, error: memberError } = await supabase
      .from('member')
      .select('workspace_id')
      .eq('user_id', userId)
      .eq('role', 'owner')
      .limit(1)
      .maybeSingle<{ workspace_id: string }>()
    if (memberError || !member) throw new Error(`owner row missing: ${memberError?.message ?? 'none'}`)
    const workspaceId = member.workspace_id

    if (args.businessName) {
      const { error: nameError } = await supabase.from('workspace').update({ name: args.businessName }).eq('id', workspaceId)
      if (nameError) throw new Error(`workspace rename failed: ${nameError.message}`)
    }
    // A business that serves customers (src/lib/editions/words.ts). Never
    // throws: a sign-up never fails on its words.
    await adoptBusinessEdition(supabase, workspaceId, 'signup')

    // One person per number: the link proved this person holds it (every other row goes, business lines too).
    const { error: releaseError } = await supabase.from('user_phone').delete().eq('phone_e164', phone).neq('user_id', userId)
    if (releaseError) throw new Error(`user_phone release failed: ${releaseError.message}`)
    const { error: linkError } = await supabase.from('user_phone').insert({
      user_id: userId,
      workspace_id: workspaceId,
      phone_e164: phone,
      line: 'dial8',
      verified_at: at,
      consented_at: at,
      consent_version: args.consentVersion,
      ...(consentCoversAlerts(args.consentVersion) ? { alerts_consented_at: at, alerts_consent_version: args.consentVersion } : {}),
      updated_at: at,
    })
    if (linkError) throw new Error(`user_phone link failed: ${linkError.message}`)

    // Setup happens by text: no web wizard, and text_signup turns the setup section on.
    const { error: doneError } = await supabase.from('member').update({ onboarding_completed_at: at }).eq('user_id', userId).eq('workspace_id', workspaceId)
    if (doneError) throw new Error(`member update failed: ${doneError.message}`)
    const { error: progressError } = await supabase.rpc('merge_onboarding_progress', {
      p_workspace_id: workspaceId,
      p_patch: { text_signup: { started_at: at, ...(args.said ? { said: args.said } : {}) } },
      p_user_id: userId,
    })
    if (progressError) throw new Error(`progress write failed: ${progressError.message}`)

    return { ok: true, account: { userId, workspaceId, phone } }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    if (userId) await removeHalfMadeAccount(supabase, userId)
    return { ok: false, error }
  }
}

/**
 * The released accounts with no other way in: no email (a phone-only text
 * sign-up). One whose email can't be read is left alone (its connections
 * stay): switching them off is tidying, never worth a wrong guess.
 */
async function phoneOnlyAccounts(supabase: SupabaseClient, userIds: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const userId of userIds) {
    try {
      if ((await accountEmail(supabase, userId)) === null) out.push(userId)
    } catch (err) {
      console.warn('[sms-signup] released account not checked, its connections stay:', err instanceof Error ? err.message : err)
    }
  }
  return out
}

/** Best-effort: the user (its member row and phone go with it) and the workspace it owned alone. */
export async function removeHalfMadeAccount(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    const { data } = await supabase.from('member').select('workspace_id').eq('user_id', userId)
    await supabase.auth.admin.deleteUser(userId)
    for (const row of (data as Array<{ workspace_id: string }> | null) ?? []) {
      await supabase.from('workspace').delete().eq('id', row.workspace_id)
    }
  } catch {
    // Best-effort: a stray account is freed by the next sign-up's release.
  }
}
