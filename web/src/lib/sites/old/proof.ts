/**
 * Whose website it is. Nothing made from an old website goes online before
 * one of these says it is theirs (../publish.ts): they signed in to the tool
 * it is made with, it is in their own Google Search Console, or they read a
 * code we sent to an address at its domain. Saying so is not enough.
 */
import { createHash, randomInt } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getDomain } from 'tldts'
import { FREE_EMAIL_DOMAINS } from '@/lib/auth/work-email'
import { sendEmail } from '@/lib/email'
import { listSearchConsoleSites } from '@/lib/seo/google/source'
import { getLiveSite } from '@/lib/website/store'
import { countSiteEvents, recordSiteEvent } from '../store'
import type { CustomerSite } from '../types'
import { addProof, getOld, listProofs, proofOf, updateOld } from './store'
import type { OldSite } from './types'

export interface ProofDeps {
  google?: typeof listSearchConsoleSites
  builder?: typeof getLiveSite
  mail?: typeof sendEmail
  now?: () => number
}
export type Proven = { ok: true } | { ok: false; error: string }

const CODE_MS = 15 * 60_000
const CODE_TRIES = 5
export const CODES_PER_DAY = 5
/** Hosts where many people's pages live side by side: the host says nothing about whose page it is. */
const SHARED = ['sites.google.com', 'facebook.com', 'instagram.com', 'linktr.ee', 'medium.com', 'yelp.com', 'etsy.com', 'github.com', 'notion.site', 'canva.site', 'about.me', 'linkedin.com', 'google.com']

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '')
export const isSharedHost = (host: string): boolean => SHARED.some((s) => bare(host) === s || bare(host).endsWith(`.${s}`)) && !/\.(?:notion|canva)\.site$/.test(bare(host))

/** The domain somebody registered: "shop.fernhill.example" → "fernhill.example"; a builder's free name is its own. Null when there is none. */
export const domainOf = (host: string): string | null => getDomain(host, { allowPrivateDomains: true })

export async function isTheirs(db: SupabaseClient, siteId: string, host: string): Promise<boolean> {
  return !!proofOf(await listProofs(db, siteId), host)
}

/** The domain a Search Console property shows is theirs, when it covers this host. Pure. */
export function googleShows(property: { site_url: string; permission_level: string }, host: string): string | null {
  if (!['siteOwner', 'siteFullUser'].includes(property.permission_level)) return null
  if (property.site_url.startsWith('sc-domain:')) {
    const domain = bare(property.site_url.slice('sc-domain:'.length))
    return bare(host) === domain || bare(host).endsWith(`.${domain}`) ? domain : null
  }
  try {
    const url = new URL(property.site_url)
    // A property for one folder says nothing about the rest of the site.
    return url.pathname === '/' && bare(url.hostname) === bare(host) ? bare(host) : null
  } catch {
    return null
  }
}

export async function proveWithGoogle(db: SupabaseClient, site: Pick<CustomerSite, 'id'>, host: string, userId: string, deps: ProofDeps = {}): Promise<Proven> {
  if (isSharedHost(host)) return { ok: false, error: 'Google can’t show whose page this is, because many people share that address.' }
  const { accounts, options } = await (deps.google ?? listSearchConsoleSites)(db, { userId })
  const domain = options.map((o) => googleShows(o, host)).find(Boolean)
  if (domain) {
    await addProof(db, site.id, { domain, kind: 'google', userId })
    return { ok: true }
  }
  return { ok: false, error: accounts.length ? `${host} isn’t in the Google account you connected. Try another way.` : 'Connect Google Search Console in Settings, Connectors, then press this again.' }
}

/** The login they gave for the site's own builder. A repository isn't one: the address in it is only a line in a file. */
export async function proveWithBuilder(db: SupabaseClient, site: Pick<CustomerSite, 'id' | 'workspaceId'>, host: string, userId: string, deps: ProofDeps = {}): Promise<Proven> {
  const live = await (deps.builder ?? getLiveSite)(db, site.workspaceId)
  // WordPress answered the login at its own address; Shopify's main address is one it checked. The others may list an address nobody checked.
  const at = live?.provider === 'wordpress' ? live.providerSiteId : live?.provider === 'shopify' ? live.siteUrl : null
  let shown = ''
  try {
    shown = at ? new URL(at).hostname : ''
  } catch {
    /* not an address */
  }
  if (!shown || bare(shown) !== bare(host) || isSharedHost(host)) return { ok: false, error: 'You haven’t signed in to that website yet.' }
  await addProof(db, site.id, { domain: bare(host), kind: 'builder', userId })
  return { ok: true }
}

/** What they showed before may do already: asked without a word when a reading ends. */
export async function proveQuietly(db: SupabaseClient, site: Pick<CustomerSite, 'id' | 'workspaceId'>, host: string, userId: string, deps: ProofDeps = {}): Promise<boolean> {
  if (await isTheirs(db, site.id, host)) return true
  for (const by of [proveWithBuilder, proveWithGoogle]) {
    try {
      if ((await by(db, site, host, userId, deps)).ok) return true
    } catch (err) {
      console.warn('[sites] not shown to be theirs:', err instanceof Error ? err.message : err)
    }
  }
  return false
}

const hashOf = (id: string, code: string) => createHash('sha256').update(`${id}:${code}`).digest('hex')

/** A six-digit code to an address at the website's own domain: whoever reads mail there speaks for it. */
export async function sendCode(db: SupabaseClient, site: CustomerSite, old: OldSite, email: string, userId: string, deps: ProofDeps = {}): Promise<Proven> {
  const now = (deps.now ?? Date.now)()
  const domain = domainOf(old.host)
  const to = email.trim().toLowerCase()
  if (!domain || isSharedHost(old.host) || FREE_EMAIL_DOMAINS.has(domain)) return { ok: false, error: 'An email can’t show whose website this is. Try another way.' }
  if (!/^[^\s@<>",;:]{1,64}@[^\s@<>",;:]+$/.test(to) || to.split('@')[1] !== domain) return { ok: false, error: `Use an address that ends in @${domain}.` }
  if ((await countSiteEvents(db, site.id, ['code'], new Date(now - 86_400_000).toISOString())) >= CODES_PER_DAY) return { ok: false, error: 'That’s all the codes for today. Try another way, or tomorrow.' }
  // Counted before it goes: a send that fails still used one.
  await recordSiteEvent(db, site, { kind: 'code', userId })
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const saved = await updateOld(db, old.id, { code: { hash: hashOf(old.id, code), to, until: new Date(now + CODE_MS).toISOString(), left: CODE_TRIES } })
  if (!saved) return { ok: false, error: 'That didn’t work. Load the page again.' }
  const sent = await (deps.mail ?? sendEmail)({
    to,
    subject: `${code} is your code`,
    text: `Your code is ${code}. It works for 15 minutes.\n\nSomeone is making a new website with Native Intelligence from ${old.host}, and typed this address to show the website is theirs. If that isn’t you, don’t share the code: nothing goes online without it.`,
  })
  return sent.error ? { ok: false, error: 'The email didn’t go out. Try again, or another way.' } : { ok: true }
}

export async function checkCode(db: SupabaseClient, site: CustomerSite, oldId: string, typed: string, userId: string, deps: ProofDeps = {}): Promise<Proven> {
  const now = (deps.now ?? Date.now)()
  for (let i = 0; i < 4; i++) {
    const old = await getOld(db, oldId)
    const code = old?.code
    if (!old || !code || Date.parse(code.until) <= now || code.left <= 0) return { ok: false, error: 'That code no longer works. Send a new one.' }
    const right = hashOf(old.id, typed.replace(/\D/g, '')) === code.hash
    // One try is used up before the answer is known: two guesses at once can't share it.
    const used = await updateOld(db, old.id, { code: right ? null : { ...code, left: code.left - 1 } }, { updatedAt: old.updatedAt })
    if (!used) continue
    if (!right) return { ok: false, error: code.left > 1 ? 'That isn’t the code. Try again.' : 'That isn’t the code. Send a new one.' }
    await addProof(db, site.id, { domain: code.to.split('@')[1], kind: 'email', userId })
    return { ok: true }
  }
  return { ok: false, error: 'That didn’t work. Try again.' }
}
