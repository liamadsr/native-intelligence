/**
 * A customer's website at an address they own. They change two lines where
 * they bought it; we look until the lines are there, get the padlock, and
 * then the host answers on that name and the free address sends people on.
 *
 * Whose name it is. A name goes to the site that asked for it before its owner
 * pointed it here. When it points here already as somebody asks, or two sites
 * ask for it, or it was away for weeks, that says nothing about who owns it (an
 * old customer's lines may still be there, and domains are sold on): then a line
 * with a code has to be there too. Whoever adds theirs gets the name, also from
 * a website that has it.
 *
 * "We couldn't look" never counts against an address: only an answer does, and
 * a working one is said to be broken after two looks an hour apart, at which a
 * visitor didn't get through while our own address answered.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { inngest } from '@/lib/inngest/client'
import { fetchPublicPage } from '@/lib/link-preview/safe-fetch'
import { notifyOwner } from '@/lib/website/approval'
import { hostingReady, siteHosting, sitesDomain } from '../hosting'
import type { NameLine, SiteHosting } from '../hosting/types'
import { boughtHere } from '../buy/store'
import { domainOf } from '../old/proof'
import { addProof, getOld, listPages } from '../old/store'
import { whereItWent } from '../old/went'
import { getSiteById, getVersion, withOwner } from '../store'
import { SITE_NOTE_KIND, type CustomerSite, type SiteContent } from '../types'
import { certificates, type Certificates } from './certificates'
import { keeperOf, linesFor, pointsHere, readLines, readRecord, type DnsDeps, type Targets } from './dns'
import { ownName, type OwnName } from './names'
import { askedFor, deleteDomain, domainsDue, forgetGone, getDomainOf, goneNames, insertDomain, updateDomain, type DomainPatch, type OwnDomain } from './store'
import type { DomainLink } from './types'

export const OWN_REREAD_EVENT = 'sites/own-reread'
export interface OwnDeps extends DnsDeps {
  hosting?: () => SiteHosting
  ready?: () => boolean
  targets?: () => Targets
  certificates?: () => Certificates | null
  /** Opens the address as a visitor would: whether our host answered there, over https. */
  open?: (host: string, siteId: string) => Promise<boolean>
  /** Whether our own address answers from here, whatever it says. */
  up?: (address: string) => Promise<boolean>
  tell?: typeof notifyOwner
  send?: (event: { name: string; data: { siteId: string } }) => Promise<unknown>
  now?: () => number
}
export type Did = { ok: true; domain: OwnDomain | null } | { ok: false; error: string }
const no = (error: string): Did => ({ ok: false, error })
const MOVED = 'Your address changed just now. Load the page again.'

/** The page only our host writes, naming the website it shows (../hosting/serve.ts). */
async function opens(host: string, siteId: string): Promise<boolean> {
  try {
    const got = await fetchPublicPage(`https://${host}/robots.txt`, { maxBytes: 4_000, maxRedirects: 0, timeoutMs: 15_000, accept: 'text/plain' })
    return got.status === 200 && new TextDecoder().decode(got.body).includes(siteId)
  } catch {
    return false
  }
}

async function isUp(address: string): Promise<boolean> {
  try {
    await fetchPublicPage(`https://${address}.${sitesDomain()}/robots.txt`, { maxBytes: 4_000, maxRedirects: 0, timeoutMs: 15_000, accept: 'text/plain' })
    return true
  } catch {
    return false
  }
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** What a customer's lines say: names of ours, so that moving to another host needs nothing of them (deploy/sites/README.md). */
export function targets(): Targets {
  return { cname: (process.env.SITES_CNAME?.trim() || `sites.${sitesDomain().replace(/:.*$/, '')}`).toLowerCase(), a: process.env.SITES_BARE_ADDRESS?.trim() || null }
}
export const nameOf = (d: Pick<OwnDomain, 'host' | 'bare'>): OwnName => ({ host: d.host, bare: d.bare, domain: d.bare ?? domainOf(d.host) ?? d.host })

/** Never the reason a look stops half way. */
async function tellOwner(db: SupabaseClient, site: CustomerSite, text: string, key: string, deps: OwnDeps): Promise<void> {
  try {
    const owner = await withOwner(db, site)
    await (deps.tell ?? notifyOwner)(db, { kind: SITE_NOTE_KIND, userId: owner.ownerUserId, workspaceId: site.workspaceId, text, key })
  } catch (err) {
    console.warn('[sites] owner not told:', err instanceof Error ? err.message : err)
  }
}

// ── The old website's links ──────────────────────────────────────────────────

/** "/about-us" of an old page's address, as the host looks it up: with what follows "?", without a last slash. */
export function pathOf(url: string): string | null {
  try {
    const u = new URL(url)
    return `${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`.slice(0, 600)
  } catch {
    return null
  }
}

/** The old pages of this very address, and where each leads. Empty when the new website wasn't made from it. */
async function oldLinks(db: SupabaseClient, content: SiteContent | null, name: OwnName): Promise<DomainLink[]> {
  const old = content?.from ? await getOld(db, content.from.id) : null
  if (!content || !old || domainOf(old.host) !== name.domain) return []
  const pages = (await listPages(db, old.id)).filter((p) => p.kind !== 'file')
  const went = new Map(whereItWent(content, pages, old.found).rows.map((r) => [r.url, r.to?.slug ?? null]))
  const out = new Map<string, DomainLink>()
  for (const p of pages) {
    const from = pathOf(p.url)
    if (!from || from === '/' || out.has(from)) continue
    out.set(from, { from, title: p.title || from, to: went.get(p.url) ?? null })
  }
  return [...out.values()]
}
export async function linksOf(db: SupabaseClient, domain: OwnDomain, content: SiteContent | null): Promise<DomainLink[]> {
  const pages = new Set(content?.pages.map((p) => p.slug))
  return (await oldLinks(db, content, nameOf(domain))).map((l) => {
    const to = l.from in domain.links ? domain.links[l.from] : l.to
    return { ...l, to: to !== null && pages.has(to) ? to : null }
  })
}
async function liveContent(db: SupabaseClient, site: CustomerSite): Promise<SiteContent | null> {
  return (site.liveVersionId ? ((await getVersion(db, site.id, site.liveVersionId))?.content ?? null) : null) ?? site.draft
}

// ── The host ─────────────────────────────────────────────────────────────────

/** The lines the host should have for a site's names. */
export async function nameLines(db: SupabaseClient, site: CustomerSite, domain: OwnDomain): Promise<Array<{ host: string; line: NameLine }>> {
  const mine = { siteId: site.id, address: site.address }
  const links = Object.fromEntries((await linksOf(db, domain, await liveContent(db, site))).map((l) => [l.from, l.to]))
  return [
    { host: domain.host, line: { ...mine, to: null, links } },
    ...(domain.bare ? [{ host: domain.bare, line: { ...mine, to: domain.host, links: {} } }] : []),
    { host: `${site.address}.${sitesDomain().replace(/:.*$/, '')}`, line: { ...mine, to: domain.state === 'on' ? domain.host : null, links: {} } },
  ]
}

/** Tells the host what a site's names are now, unless it knows. False: it didn't answer, and the pass tells it. */
export async function syncNames(db: SupabaseClient, site: CustomerSite, domain: OwnDomain, deps: OwnDeps = {}): Promise<boolean> {
  const lines = await nameLines(db, site, domain)
  const hash = createHash('sha256').update(JSON.stringify(lines)).digest('hex')
  if (hash === domain.toldHost) return true
  try {
    const host = (deps.hosting ?? siteHosting)()
    for (const l of lines) await host.setName(l)
    if (await updateDomain(db, domain, { told_host: hash })) return true
    // They stopped using it while the host was told: none of it holds any more.
    for (const l of lines) await host.dropName({ host: l.host, siteId: site.id })
    const now = await getDomainOf(db, site.id)
    if (now?.toldHost) await updateDomain(db, now, { told_host: null, next_check_at: new Date((deps.now ?? Date.now)()).toISOString() })
    return true
  } catch (err) {
    console.error(`[sites] ${site.id} names not at the host yet:`, err instanceof Error ? err.message : err)
    await updateDomain(db, domain, { next_check_at: new Date((deps.now ?? Date.now)()).toISOString() })
    return false
  }
}
/** After its pages or its free address changed. Never the reason something else fails. */
export async function syncOwn(db: SupabaseClient, siteId: string, deps: OwnDeps = {}): Promise<void> {
  try {
    const [site, domain] = await Promise.all([getSiteById(db, siteId), getDomainOf(db, siteId)])
    if (site && domain && domain.toldHost) await syncNames(db, site, domain, deps)
  } catch (err) {
    console.warn('[sites] names not synced:', err instanceof Error ? err.message : err)
  }
}

// ── What a person does ───────────────────────────────────────────────────────

/** `ours`: we registered the name for them ourselves, so nobody has to show whose it is. */
export async function connectOwn(db: SupabaseClient, site: CustomerSite, args: { address: string; userId: string; ours?: true }, deps: OwnDeps = {}): Promise<Did> {
  if (site.status !== 'online') return no('Put your website online first. Then it can get your own address.')
  if (!(deps.ready ?? hostingReady)()) return no('Websites aren’t set up on this server yet.')
  const name = ownName(args.address)
  if ('error' in name) return no(name.error)
  const have = await getDomainOf(db, site.id)
  if (have?.host === name.host) return checkOwn(db, site, have, deps)
  if (have && have.state !== 'waiting') return no(`Your website uses ${have.host}. Stop using that one first, on the Address tab.`)
  if (have) await removeOwn(db, site, have, deps)
  const record = await readRecord(name.domain, deps)
  const made = await insertDomain(db, { siteId: site.id, userId: args.userId, host: name.host, bare: name.bare, registrar: record?.registrar ?? null, expires_at: record?.expiresAt ?? null, ...(args.ours ? { proved_at: new Date((deps.now ?? Date.now)()).toISOString() } : {}), next_check_at: new Date((deps.now ?? Date.now)()).toISOString() })
  const out = await checkOwn(db, site, made, deps)
  // A move: what the old website says today, against what it said when it was read.
  if (out.ok && out.domain && (await linksOf(db, out.domain, await liveContent(db, site))).length)
    await (deps.send ?? ((e) => inngest.send(e)))({ name: OWN_REREAD_EVENT, data: { siteId: site.id } }).catch((err: unknown) => console.warn('[sites] old website not read again:', err instanceof Error ? err.message : err))
  return out
}

export async function removeOwn(db: SupabaseClient, site: CustomerSite, domain: OwnDomain, deps: OwnDeps = {}): Promise<Did> {
  await deleteDomain(db, domain)
  await letGo(db, deps).catch((err: unknown) => console.warn('[sites] name not let go yet:', err instanceof Error ? err.message : err))
  return { ok: true, domain: null }
}

export async function setLink(db: SupabaseClient, site: CustomerSite, domain: OwnDomain, link: { from: string; to: string | null }, deps: OwnDeps = {}): Promise<Did> {
  const content = await liveContent(db, site)
  if (!(await linksOf(db, domain, content)).some((l) => l.from === link.from)) return no('That old page isn’t in the list.')
  if (link.to !== null && !content?.pages.some((p) => p.slug === link.to)) return no('Your website has no such page.')
  const saved = await updateDomain(db, domain, { links: { ...domain.links, [link.from]: link.to } })
  if (!saved || saved === 'taken') return no(MOVED)
  if (saved.toldHost) await syncNames(db, site, saved, deps)
  return { ok: true, domain: saved }
}

/** When to look again: often at first, then less. */
export function nextLook(d: Pick<OwnDomain, 'state' | 'createdAt'>, soon: boolean, now: number): string {
  const age = now - Date.parse(d.createdAt)
  const wait = soon ? (age < 2 * DAY ? 5 * MIN : age < 30 * DAY ? HOUR : DAY) : d.state === 'on' ? DAY : d.state === 'broken' ? 6 * HOUR : age < 2 * DAY ? 10 * MIN : age < 14 * DAY ? HOUR : DAY
  return new Date(now + wait).toISOString()
}
const newCode = () => `native-site=${randomBytes(12).toString('hex')}`
/** Somebody who asked for a name and never pointed it here stops counting. */
const ASKING = 14 * DAY
/** A name that has been away this long may have been sold to somebody else. */
const AWAY = 14 * DAY

/** One look at the lines, and what follows from it. */
export async function checkOwn(db: SupabaseClient, site: CustomerSite, seenDomain: OwnDomain, deps: OwnDeps = {}): Promise<Did> {
  const now = (deps.now ?? Date.now)()
  const at = new Date(now).toISOString()
  const to = (deps.targets ?? targets)()
  const name = nameOf(seenDomain)
  let domain = seenDomain
  const save = (patch: DomainPatch): Promise<OwnDomain | null | 'taken'> => updateDomain(db, domain, patch)
  const keep = async (patch: DomainPatch): Promise<Did> => {
    const kept = await save(patch)
    return kept && kept !== 'taken' ? { ok: true, domain: kept } : no(MOVED)
  }
  const open = () => (deps.open ?? opens)(domain.host, site.id)

  /**
   * A working address looks wrong. What a visitor gets decides, and only when our
   * own address answers, so that a bad line of ours is never taken for theirs.
   */
  const doubt = async (patch: DomainPatch, lines: boolean): Promise<Did> => {
    const hour = new Date(now + HOUR).toISOString()
    if (await open()) return keep({ ...patch, broken_at: null, next_check_at: hour })
    if (!(await (deps.up ?? isUp)(site.address))) return keep({ ...patch, next_check_at: hour })
    const since = domain.brokenAt
    if (!since || now - Date.parse(since) < 50 * MIN) return keep({ ...patch, ...(since ? {} : { broken_at: at }), next_check_at: hour })
    const until = patch.expires_at ?? domain.expiresAt
    const why = until && Date.parse(until) < now ? 'expired' : lines ? 'lines' : 'certificate'
    const kept = await save({ ...patch, state: 'broken', why, next_check_at: new Date(now + 6 * HOUR).toISOString() })
    if (!kept || kept === 'taken') return no(MOVED)
    await syncNames(db, site, kept, deps)
    // One bought here has messages of its own (../buy/held.ts), and its lines are put back by us.
    const bought = await boughtHere(db, domain.host)
    if (bought && why !== 'certificate') return { ok: true, domain: kept }
    const what = { expired: `it ran out${kept.registrar ? ` at ${kept.registrar}` : ''}. Renew it there.`, lines: `its lines${kept.linesAt ? ` at ${kept.linesAt}` : ''} lead somewhere else now. Open the Website page to see what they should be.`, certificate: 'its secure connection doesn’t work. We keep trying to set it up again.' }[why]
    await tellOwner(db, site, `${domain.host} stopped working: ${what} People can still use your free address.`, `own-broken-${site.id}-${at.slice(0, 10)}`, deps)
    return { ok: true, domain: kept }
  }

  let seen
  try {
    seen = await readLines(name, to, deps)
  } catch (err) {
    console.warn(`[sites] ${name.host} not looked up:`, err instanceof Error ? err.message : err)
    return domain.state === 'on' ? doubt({}, true) : keep({ next_check_at: nextLook(domain, true, now) })
  }
  const here = pointsHere(seen, to)
  const first = !domain.seen
  const patch: DomainPatch = { seen, checked_at: at, lines_at: keeperOf(seen.ns) }
  if (first) patch.mail = seen.mx

  // Whose it is. Only the line with the code says so for sure, so that always wins.
  const rivals = (await askedFor(db, domain.host)).filter((d) => d.siteId !== site.id && (d.state !== 'waiting' || now - Date.parse(d.createdAt) < ASKING))
  const away = domain.state === 'broken' && !!domain.brokenAt && now - Date.parse(domain.brokenAt) > AWAY && (!domain.provedAt || Date.parse(domain.provedAt) < Date.parse(domain.brokenAt))
  let proofCode = domain.proofCode
  let provedAt = domain.provedAt
  if (away && provedAt) {
    // What showed it before says nothing about who has it now.
    patch.proof_code = proofCode = newCode()
    patch.proved_at = provedAt = null
  } else if (away && !proofCode) patch.proof_code = proofCode = newCode()
  else if (domain.state === 'waiting' && !proofCode && !provedAt) {
    if ((first && here) || rivals.length) {
      patch.proof_code = proofCode = newCode()
      if (!first) await tellOwner(db, site, `Somebody else asked for ${domain.host} too. To show that it’s yours, add one more line. It’s on the Website page.`, `own-code-${site.id}-${domain.host}`, deps)
    } else if (here) patch.proved_at = provedAt = at // They asked, then it was pointed here, and nobody else was asking.
  }
  const shown = !!proofCode && seen.txt.includes(proofCode)
  if (shown && !provedAt) patch.proved_at = provedAt = at
  const proved = !proofCode || !!provedAt

  const record = domain.state === 'broken' || (domain.state === 'on' && (!here || !domain.expiresAt || Date.parse(domain.expiresAt) - now < 40 * DAY)) ? await readRecord(name.domain, deps) : null
  if (record?.expiresAt) patch.expires_at = record.expiresAt
  if (record?.registrar) patch.registrar = record.registrar

  if (domain.state === 'on' && !here) return doubt(patch, true)
  if (!here || !proved) {
    const kept = await save({ ...patch, ...(domain.state === 'waiting' ? { why: null } : {}), next_check_at: nextLook(domain, false, now) })
    if (!kept || kept === 'taken') return no(MOVED)
    // The host may have been away when it stopped: the free address has to be the website again.
    if (kept.toldHost) await syncNames(db, site, kept, deps)
    return { ok: true, domain: kept }
  }

  const holder = rivals.find((r) => r.state !== 'waiting')
  if (holder && domain.state === 'waiting') {
    if (!proofCode && !provedAt) return keep({ ...patch, next_check_at: nextLook(domain, false, now) })
    // The name has a new owner, who showed it: the website that had it goes back to its free address.
    await deleteDomain(db, holder)
    await letGo(db, deps)
  }
  // The lines are right: the host has to know the name before anyone can get a certificate for it.
  const kept = await save({ ...patch, ...(domain.state === 'on' ? {} : { broken_at: null }) })
  if (!kept || kept === 'taken') return no(MOVED)
  domain = kept
  if (!(await syncNames(db, site, domain, deps))) return { ok: true, domain }
  const service = (deps.certificates ?? certificates)()
  if (service) {
    let ready = false
    try {
      const id = domain.certificateId ?? (await service.add(domain.host))
      if (id !== domain.certificateId) {
        const withId = await save({ certificate_id: id })
        if (!withId || withId === 'taken') {
          await service.remove(id)
          return no(MOVED)
        }
        domain = withId
      }
      const got = await service.ready(id)
      ready = got === true
      // Gone there: asked for again at the next look.
      if (got === null) await save({ certificate_id: null })
    } catch (err) {
      console.error(`[sites] ${domain.host} has no certificate yet:`, err instanceof Error ? err.message : err)
    }
    if (!ready) return domain.state === 'on' ? doubt({ why: 'certificate' }, false) : keep({ why: 'certificate', next_check_at: nextLook(domain, true, now) })
  }
  if (domain.state === 'on') {
    if (!(await open())) return doubt({ why: 'certificate' }, false)
    // Two days on, nobody is sent to the old website any more: also not by the name without www.
    const all = linesFor(name, to, seen, null).every((l) => l.ok)
    const move = all && !domain.saidStopAt && !!domain.onAt && now - Date.parse(domain.onAt) > 2 * DAY && (await linksOf(db, domain, await liveContent(db, site))).length > 0
    if (move) await tellOwner(db, site, `${domain.host} has worked for two days, so you can stop paying for the old website. ${(await boughtHere(db, domain.host)) ? 'The address itself is paid here.' : `Keep paying for the address itself${domain.registrar ? ` at ${domain.registrar}` : ''}.`} If your email is with the same company as the old website, ask them first.`, `own-stop-${site.id}-${domain.host}`, deps)
    return keep({ why: null, broken_at: null, ...(move ? { said_stop_at: at } : {}), next_check_at: all ? nextLook(domain, false, now) : nextLook({ ...domain, state: 'waiting' }, false, now) })
  }
  // Only what a visitor gets counts as working.
  if (!(await open())) return keep({ why: 'certificate', next_check_at: nextLook(domain, true, now) })
  const on = await save({ state: 'on', why: null, on_at: at, broken_at: null, next_check_at: new Date(now + DAY).toISOString() })
  if (on === 'taken') return keep({ next_check_at: nextLook(domain, false, now) })
  if (!on) return no(MOVED)
  // They changed its lines after asking for it here, or added the code: nobody else could.
  if (on.createdBy) await addProof(db, site.id, { domain: name.bare ?? name.host, kind: 'address', userId: on.createdBy })
  await syncNames(db, site, on, deps)
  const left = linesFor(name, to, seen, null).some((l) => !l.ok)
  await tellOwner(db, site, `${on.host} works: https://${on.host}\nYour free address sends people there.${left ? ` ${on.bare} without www doesn’t lead here yet: the Website page shows what’s left to change.` : ''}`, `own-on-${site.id}-${on.host}-${at.slice(0, 10)}`, deps)
  return { ok: true, domain: on }
}

/** Names nobody uses any more: taken off the host and the certificate service, unless another site has them now. */
export async function letGo(db: SupabaseClient, deps: OwnDeps = {}): Promise<number> {
  let done = 0
  for (const gone of await goneNames(db)) {
    try {
      const host = (deps.hosting ?? siteHosting)()
      const site = await getSiteById(db, gone.siteId)
      const still = await askedFor(db, gone.host)
      const free = sitesDomain().replace(/:.*$/, '')
      if (!still.some((d) => d.siteId === gone.siteId)) {
        for (const name of [gone.host, gone.bare]) if (name) await host.dropName({ host: name, siteId: gone.siteId })
        // Back to being the address people see.
        if (site && (await getDomainOf(db, site.id))?.state !== 'on') await host.dropName({ host: `${site.address}.${free}`, siteId: gone.siteId })
      }
      const service = (deps.certificates ?? certificates)()
      if (service && gone.certificateId && !still.some((d) => d.certificateId === gone.certificateId)) await service.remove(gone.certificateId)
      await forgetGone(db, gone)
      done++
    } catch (err) {
      console.error(`[sites] ${gone.host} not let go yet:`, err instanceof Error ? err.message : err)
    }
  }
  return done
}

/** The cron's pass: addresses due for a look, and names to let go of. */
export async function ownPass(db: SupabaseClient, deps: OwnDeps = {}): Promise<{ looked: number; letGo: number }> {
  if (!(deps.ready ?? hostingReady)()) return { looked: 0, letGo: 0 }
  let looked = 0
  for (const id of await domainsDue(db, new Date((deps.now ?? Date.now)()).toISOString())) {
    try {
      const [site, domain] = await Promise.all([getSiteById(db, id), getDomainOf(db, id)])
      if (!site || !domain) continue
      // Closed for visitors: nothing to see there until it is online again.
      if (site.status !== 'online') {
        await updateDomain(db, domain, { next_check_at: new Date((deps.now ?? Date.now)() + HOUR).toISOString() })
        continue
      }
      await checkOwn(db, site, domain, deps)
      looked++
    } catch (err) {
      console.error('[sites] own address not looked at:', err instanceof Error ? err.message : err)
      // It goes to the back of the queue.
      const domain = await getDomainOf(db, id).catch(() => null)
      if (domain) await updateDomain(db, domain, { next_check_at: new Date((deps.now ?? Date.now)() + HOUR).toISOString() }).catch(() => undefined)
    }
  }
  return { looked, letGo: await letGo(db, deps) }
}
