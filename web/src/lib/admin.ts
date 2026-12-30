import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createStatelessClient } from '@/lib/supabase/stateless'
import { createClient } from '@/lib/supabase/server'
import { cookies } from 'next/headers'
import { adminEmails, isAdminEmail } from './admin-emails'
import { agentActivityHeaders } from './activity-actor'
import type Stripe from 'stripe'
import { getStripeForEnv } from './stripe'

export type AdminEnv = 'development' | 'production'

const SUPABASE_CONFIGS = {
  development: {
    url: () => process.env.NEXT_PUBLIC_SUPABASE_URL!,
    serviceRoleKey: () => process.env.SUPABASE_SERVICE_ROLE_KEY!,
  },
  production: {
    url: () => process.env.PROD_SUPABASE_URL!,
    serviceRoleKey: () => process.env.PROD_SUPABASE_SERVICE_ROLE_KEY!,
  },
} as const

/** The admins, by address: ADMIN_EMAILS (./admin-emails.ts, a leaf billing reads too). */
export { adminEmails }

/**
 * Whether admin also needs a second factor: a session at AAL2 (Supabase MFA).
 * Off because no admin has a factor enrolled yet (PROD, 10-31), and on it
 * would lock them out; there is no enrol or challenge screen either. Turn it
 * on once every ADMIN_EMAILS account has a verified factor.
 */
export const ADMIN_REQUIRES_MFA: boolean = false

/**
 * Checks whether the given email belongs to an authorized admin.
 */
export function isAuthorizedAdmin(email: string | undefined): boolean {
  return isAdminEmail(email)
}

/**
 * Whether this session's assurance is enough for admin: always while
 * ADMIN_REQUIRES_MFA is off, else AAL2 (a verified second factor this
 * session). `jwt` for a bearer token; the cookie session otherwise. A failed
 * read is not enough.
 */
export async function hasAdminAssurance(
  supabase: SupabaseClient,
  opts: { jwt?: string; required?: boolean } = {},
): Promise<boolean> {
  if (!(opts.required ?? ADMIN_REQUIRES_MFA)) return true
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel(opts.jwt)
    return !error && data?.currentLevel === 'aal2'
  } catch {
    return false
  }
}

/**
 * Returns a service-role Supabase client using the default env vars
 * (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).
 * Locally these point to dev; on Vercel they point to prod.
 *
 * `agentFor`: the client an agent's tool calls write through (the eve tool
 * routes), acting for that user. Its requests name the agent in their
 * headers, so the activity log (migration 488, entity_activity_actor) credits
 * what they change to the agent working for that person, not to the
 * system. Only server code holds the service key, so only it can say so.
 */
export function getServiceClient(options?: { agentFor?: string | null }) {
  const agentFor = options?.agentFor
  return createStatelessClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    agentFor ? { global: { headers: agentActivityHeaders(agentFor) } } : undefined,
  )
}

/**
 * Validates that the current request is from an authenticated admin
 * (ADMIN_EMAILS, at the assurance hasAdminAssurance asks for).
 * Returns the user if valid, throws a Response if not.
 */
export async function requireAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user || !isAuthorizedAdmin(user.email) || !(await hasAdminAssurance(supabase))) {
    throw new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  return user
}

/**
 * Reads the admin environment from the cookie. Defaults to 'development'.
 */
export async function getAdminEnv(): Promise<AdminEnv> {
  const cookieStore = await cookies()
  const env = cookieStore.get('admin_env')?.value
  return env === 'production' ? 'production' : 'development'
}

/**
 * Returns a Supabase service-role client pointing at the selected admin environment.
 * Falls back to development if the selected environment's credentials are not configured.
 */
export async function getAdminServiceClient() {
  let env = await getAdminEnv()
  const config = SUPABASE_CONFIGS[env]

  // Fall back to development if prod credentials aren't set
  if (!config.url() || !config.serviceRoleKey()) {
    env = 'development'
    const fallback = SUPABASE_CONFIGS.development
    return createStatelessClient(fallback.url(), fallback.serviceRoleKey())
  }

  return createStatelessClient(config.url(), config.serviceRoleKey())
}

/**
 * The database and the Stripe account of the environment picked in the admin's
 * switcher. Never one of each: with production picked and its database not set,
 * getAdminServiceClient falls back to development, and so does Stripe here.
 * `stripe` is null when that environment has no key.
 */
export async function adminBilling(): Promise<{ service: SupabaseClient; stripe: Stripe | null }> {
  const { url, serviceRoleKey } = SUPABASE_CONFIGS.production
  const env = (await getAdminEnv()) === 'production' && url() && serviceRoleKey() ? 'production' : 'development'
  return { service: await getAdminServiceClient(), stripe: getStripeForEnv(env) }
}

/**
 * Fetches every auth user by paginating through supabase.auth.admin.listUsers().
 *
 * The Supabase admin API defaults to 50 users per page and callers that don't
 * paginate silently truncate at that limit. Use this helper anywhere you need
 * the full set of users.
 */
export async function listAllAuthUsers(
  supabase: SupabaseClient,
  { perPage = 1000 }: { perPage?: number } = {},
): Promise<User[]> {
  const all: User[] = []
  let page = 1

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
    if (error) throw error

    const users = data?.users ?? []
    all.push(...users)

    if (users.length < perPage) break
    page += 1
  }

  return all
}
