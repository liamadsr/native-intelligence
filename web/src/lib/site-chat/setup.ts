/**
 * The chat's part of the Website page: what it shows, and what its buttons
 * do. An owner or admin of the workspace sets it up; putting it on a website
 * whose code is on GitHub is a change of that website's own (src/lib/website),
 * which waits for their yes like every other. Server only.
 */
import { z } from 'zod'
import { businessName, getBusinessProfile, upsertBusinessProfile } from '@/lib/customers/store'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { getKeep } from '@/lib/website-forms/store'
import { MANAGES_SITE, roleOf, startEdit, type Outcome, type StartDeps } from '@/lib/website/start'
import { getLiveSite } from '@/lib/website/store'
import { putOnRequest, siteLine, takeOffRequest } from './code'
import { cleanWords } from './guard'
import { hoursWords } from './hours'
import { castOf, peopleNames } from './names'
import { readSite } from './pages'
import { insertSite, pagesOf, savePages, siteOf, updateSite, type Db } from './store'
import { siteChatOn } from './switch'
import { makePass, newKey } from './token'
import { ANSWERS, DEFAULT_LOOK, DEFAULT_WAITS, type Look, type SiteChat } from './types'

type Who = { userId: string; workspaceId: string }

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const text = (max: number) => z.string().transform((v) => cleanWords(v, max).replace(/\s+/g, ' ')).pipe(z.string().min(1))
export const SetupAction = z.discriminatedUnion('do', [
  /** Made from what is known already: the website, its color, the hours. */
  z.object({ do: z.literal('begin') }),
  z.object({
    do: z.literal('save'),
    answers: z.enum(ANSWERS).optional(),
    askContact: z.enum(['needed', 'always']).optional(),
    offerTimes: z.boolean().optional(),
    waits: z.array(text(80)).max(20).optional(),
    hours: z.object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), start: Time, end: Time }).refine((h) => h.start < h.end).optional(),
    look: z.object({ name: text(60), label: text(30), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), greeting: text(160), suggestions: z.array(text(60)).max(3), privacyUrl: z.string().url().startsWith('https://').max(300).nullable() }).partial().optional(),
    tell: z.array(z.string().uuid()).min(1).max(50).optional(),
    agentDailyCap: z.number().int().min(1).max(5000).optional(),
    keepDays: z.number().int().min(30).max(365).optional(),
  }),
  z.object({ do: z.literal('read') }),
  z.object({ do: z.literal('notes'), notes: z.string().max(4000) }),
  /** The website's code is on GitHub: its own change, with the other chat coming off. */
  z.object({ do: z.literal('put_on') }),
  /** They put the line on themselves (WordPress and the rest). */
  z.object({ do: z.literal('line') }),
  z.object({ do: z.literal('on') }),
  z.object({ do: z.literal('off') }),
  z.object({ do: z.literal('take_off') }),
])
export type SetupAction = z.infer<typeof SetupAction>

export interface SetupView {
  /** The workspace may have a website chat at all. */
  on: boolean
  canChange: boolean
  agent: string
  owner: string
  website: string | null
  site: null | {
    state: SiteChat['state']
    /** The website asks for its button. */
    live: boolean
    gone: string | null
    answers: SiteChat['answers']
    askContact: SiteChat['askContact']
    offerTimes: boolean
    waits: string[]
    hours: SiteChat['hours']
    hoursWords: string
    look: Look
    tell: Array<{ id: string; name: string; on: boolean }>
    agentDailyCap: number
    keepDays: number
    pages: Array<{ title: string; url: string }>
    pagesReadAt: string | null
    notes: string
    otherChat: string | null
    github: boolean
    line: string
    key: string
    /** Opens the real chat as its owner's try. */
    trial: string
    lastAt: string | null
    /** In the last seven days; `leads`: of them, the ones in Leads. */
    thisWeek: number
    leads: number
  }
}

async function websiteOf(db: Db, workspaceId: string) {
  const [keep, code] = await Promise.all([getKeep(db, workspaceId), getLiveSite(db, workspaceId)])
  const github = !!code && (!code.provider || code.provider === 'github')
  return { url: keep?.url ?? code?.siteUrl ?? null, name: keep?.look.name ?? null, github }
}

async function counts(db: Db, workspaceId: string, now: number): Promise<{ lastAt: string | null; thisWeek: number; leads: number }> {
  const since = new Date(now - 7 * 86_400_000).toISOString()
  const base = () => db.from('site_chat_thread').select('last_at, contact_id', { count: 'exact' }).eq('workspace_id', workspaceId).eq('trial', false)
  const [last, week, leads] = await Promise.all([base().order('last_at', { ascending: false }).limit(1), base().gte('created_at', since).limit(1), base().gte('created_at', since).not('contact_id', 'is', null).limit(1)])
  const error = last.error ?? week.error ?? leads.error
  if (error) throw new Error(`site_chat_thread count failed: ${error.message}`)
  return { lastAt: ((last.data ?? []) as Array<{ last_at: string }>)[0]?.last_at ?? null, thisWeek: week.count ?? 0, leads: leads.count ?? 0 }
}

export async function setupView(db: Db, who: Who, opts: { on?: boolean; now?: number } = {}): Promise<SetupView> {
  const now = opts.now ?? Date.now()
  const on = opts.on ?? siteChatOn(who.workspaceId)
  const none: SetupView = { on, canChange: false, agent: 'Your agent', owner: 'You', website: null, site: null }
  if (!on) return none
  const [role, site, web] = await Promise.all([roleOf(db, who), siteOf(db, who.workspaceId), websiteOf(db, who.workspaceId)])
  const canChange = MANAGES_SITE.has(role ?? '')
  const cast = await castOf(db, site ?? { workspaceId: who.workspaceId, createdBy: who.userId, look: DEFAULT_LOOK })
  const base = { ...none, canChange, agent: cast.agent, owner: cast.owner, website: web.url }
  if (!site || !canChange) return base
  const [pages, names, n] = await Promise.all([pagesOf(db, site.id), peopleNames(db, who.workspaceId), counts(db, who.workspaceId, now)])
  return {
    ...base,
    site: {
      state: site.state,
      live: site.state === 'on' && !!site.seenAt,
      gone: site.toldGoneAt ? site.goneAt : null,
      answers: site.answers,
      askContact: site.askContact,
      offerTimes: site.offerTimes,
      waits: site.waits,
      hours: site.hours,
      hoursWords: hoursWords(site.hours),
      look: site.look,
      tell: [...names].map(([id, name]) => ({ id, name, on: site.tell.includes(id) })),
      agentDailyCap: site.agentDailyCap,
      keepDays: site.keepDays,
      pages: pages.map((p) => ({ title: p.title, url: p.url })),
      pagesReadAt: site.pagesReadAt,
      notes: cast.facts ?? '',
      otherChat: site.otherChat,
      github: web.github,
      line: siteLine(site.key),
      key: site.key,
      trial: makePass({ site: site.id, origin: 'trial', trial: who.userId }, now),
      ...n,
    },
  }
}

/** The address and its twin with or without www, which most websites answer on too. Pure. */
export function originsOf(url: string): string[] {
  const u = new URL(url)
  const host = u.host.toLowerCase()
  const bare = host.replace(/^www\./, '')
  return [`https://${host}`, ...(bare.split('.').length === 2 ? [host === bare ? `https://www.${bare}` : `https://${bare}`] : [])]
}

/** The three questions the chat opens with, from the pages it has. Pure. */
export function suggestionsFrom(pages: ReadonlyArray<{ title: string; body: string }>): string[] {
  const all = pages.map((p) => `${p.title} ${p.body}`).join(' ')
  return [
    /\bdeliver/i.test(all) ? 'Do you deliver?' : /\b(?:area|serve|service area|pick ?up)\b/i.test(all) ? 'Do you come to my area?' : null,
    /[$€£]\s?\d|\bpric/i.test(all) ? 'What does it cost?' : null,
    /\b(?:open|hours|mon(?:day)?\b.*\d)/i.test(all) ? 'When are you open?' : null,
  ].filter((v): v is string => !!v)
}

export type SetupOutcome = { ok: true } | { ok: false; status: number; words: string } | { ok: false; outcome: Outcome }
const no = (status: number, words: string): SetupOutcome => ({ ok: false, status, words })

export async function setupAct(db: Db, who: Who, action: SetupAction, deps: { start?: StartDeps; read?: typeof readSite; on?: boolean; now?: () => number } = {}): Promise<SetupOutcome> {
  if (!(deps.on ?? siteChatOn(who.workspaceId))) return no(404, 'Website chat isn’t on for this workspace.')
  if (!MANAGES_SITE.has((await roleOf(db, who)) ?? '')) return no(403, 'Only an owner or admin of the workspace sets up its website chat.')
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  const have = await siteOf(db, who.workspaceId)
  const web = await websiteOf(db, who.workspaceId)
  const read = async (site: SiteChat, url: string) => {
    const got = await (deps.read ?? readSite)(url)
    if (!got) return null
    await savePages(db, site, got.pages, at)
    await updateSite(db, who.workspaceId, { other_chat: got.otherChat })
    return got
  }
  if (action.do === 'begin') {
    if (have) return { ok: true }
    if (!web.url) return no(409, 'Tell your agent your website’s address first.')
    const [profile, name, zone] = await Promise.all([getBusinessProfile(db, who.workspaceId), businessName(db, who.workspaceId), readMemberTimeZone(db, who)])
    const site = await insertSite(db, {
      workspace_id: who.workspaceId,
      key: newKey(),
      origins: originsOf(web.url),
      waits: [...DEFAULT_WAITS],
      ...(profile?.bookingDays.length ? { hours: { days: profile.bookingDays, start: profile.bookingStart, end: profile.bookingEnd } } : {}),
      time_zone: profile?.timeZone ?? zone.timeZone,
      look: { ...DEFAULT_LOOK, name: (web.name || profile?.businessName || name).slice(0, 60) },
      tell: [who.userId],
      created_by: who.userId,
    })
    const got = await read(site, web.url).catch(() => null)
    // A website that didn't open just now is read again from the page, or on the next daily pass.
    if (got) await updateSite(db, who.workspaceId, { look: { ...site.look, ...(got.color ? { color: got.color } : {}), suggestions: suggestionsFrom(got.pages), privacyUrl: got.privacyUrl?.startsWith('https://') ? got.privacyUrl.slice(0, 300) : null } })
    return { ok: true }
  }
  if (!have) return no(409, 'Set up the chat first.')
  switch (action.do) {
    case 'save': {
      if (action.tell) {
        const members = await peopleNames(db, who.workspaceId, action.tell)
        if (action.tell.some((id) => !members.has(id))) return no(400, 'Pick people from this workspace.')
      }
      const look = action.look && { ...have.look, ...action.look }
      await updateSite(db, who.workspaceId, {
        ...(action.answers ? { answers: action.answers } : {}),
        ...(action.askContact ? { ask_contact: action.askContact } : {}),
        ...(action.offerTimes !== undefined ? { offer_times: action.offerTimes } : {}),
        ...(action.waits ? { waits: [...new Set(action.waits)] } : {}),
        ...(action.hours ? { hours: { ...action.hours, days: [...new Set(action.hours.days)].sort() } } : {}),
        ...(look ? { look: { ...look, color: look.color.toLowerCase() } } : {}),
        ...(action.tell ? { tell: [...new Set(action.tell)] } : {}),
        ...(action.agentDailyCap ? { agent_daily_cap: action.agentDailyCap } : {}),
        ...(action.keepDays ? { keep_days: action.keepDays } : {}),
      })
      return { ok: true }
    }
    case 'read':
      if (!web.url) return no(409, 'Tell your agent your website’s address first.')
      return (await read(have, web.url)) ? { ok: true } : no(422, 'Your website didn’t open just now. Try again in a minute.')
    case 'notes': {
      const profile = await getBusinessProfile(db, who.workspaceId)
      const wrote = await upsertBusinessProfile(db, { workspaceId: who.workspaceId, ownerUserId: profile?.ownerUserId ?? who.userId }, { customerFacts: cleanWords(action.notes, 4000) || null, ...(profile ? {} : { businessName: have.look.name }) })
      return wrote.ok ? { ok: true } : no(400, 'Those notes couldn’t be saved.')
    }
    case 'put_on': {
      if (!web.github) return no(409, 'Your website’s code isn’t connected, so put the line on yourself.')
      const out = await startEdit(db, who, { request: putOnRequest(have.key, have.otherChat) }, deps.start)
      if (!out.success) return { ok: false, outcome: out }
      // It shows once the line is on the website, which waits for their yes.
      await updateSite(db, who.workspaceId, { state: 'on', put_on_at: at, origins: web.url ? [...new Set([...have.origins, ...originsOf(web.url)])].slice(0, 10) : have.origins })
      return { ok: true }
    }
    case 'line':
    case 'on':
      await updateSite(db, who.workspaceId, { state: 'on', put_on_at: have.putOnAt ?? at, gone_at: null, told_gone_at: null, origins: web.url ? [...new Set([...have.origins, ...originsOf(web.url)])].slice(0, 10) : have.origins })
      return { ok: true }
    case 'off':
      // At once, whatever the website's code says: the button asks us first.
      await updateSite(db, who.workspaceId, { state: 'off' })
      return { ok: true }
    case 'take_off': {
      await updateSite(db, who.workspaceId, { state: 'off', seen_at: null, gone_at: null, told_gone_at: null })
      if (!web.github) return { ok: true }
      const out = await startEdit(db, who, { request: takeOffRequest(have.key) }, deps.start)
      return out.success ? { ok: true } : { ok: false, outcome: out }
    }
  }
}
