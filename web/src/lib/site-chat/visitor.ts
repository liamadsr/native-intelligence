/**
 * What a visitor's browser may do (POST /api/site-chat/<key>). Public, so
 * everything here is checked, in this order:
 *
 *   1. the key, and that the chat is on for this workspace and this website;
 *   2. the pass (./token.ts), which the website's own page was given because
 *      its address is on the chat's list;
 *   3. blocked visitors: answered as a chat that is closed;
 *   4. the limits, by visitor and by connection;
 *   5. for a first message, the hidden field and the browser's check.
 *
 * A visitor reads and writes their own conversation and nothing else: it is
 * found by the hash of the id their browser keeps. What they get back has no
 * ids of people, no summaries and nothing written for the business. Logs ids
 * and outcomes, never words.
 */
import { nameVisits, touchVisit } from '@/lib/site-visits/link'
import { apiError, badRequest, notFound, rateLimited, serverError } from '@/lib/api-errors'
import { agentMayAnswer, answerThread, putToPeople } from './answer'
import { askForTime } from './booking'
import { cleanWords, cut, readReach, withoutCards } from './guard'
import { isOpen, opensWords, shortHoursWords } from './hours'
import { chatToLeads } from './leads'
import { castOf, peopleNames } from './names'
import { keepPhoto, ownPhoto, photoUrls } from './photos'
import { addMessage, getThread, insertThread, isBlocked, messagesOf, outOfAllowance, siteByKey, take, threadOfVisitor, updateSite, updateThread, type Db } from './store'
import { siteChatOn } from './switch'
import { tellHolder } from './tell'
import { checkPasses, connectionOf, hashConnection, hashVisitor, isKey, isVisitor, makePass, readPass, type Pass } from './token'
import { firstName, inkOn, isHere, LIMITS, type Extra, type Need, type Photo, type SiteChat, type Thread } from './types'
import { cardWords, thanksWords } from './words'

export interface VisitorDeps {
  answer?: typeof answerThread
  /** Runs after the response has gone. */
  later?: (work: () => Promise<unknown>) => void
  on?: (workspaceId: string) => boolean
  now?: () => number
  check?: typeof checkPasses
  paused?: typeof isPaused
  cast?: typeof castOf
}

/** The agent can't answer now: this month's allowance, or today's, is used. */
export async function isPaused(db: Db, site: SiteChat): Promise<boolean> {
  if (site.answers === 'people') return false
  return outOfAllowance(db, site)
}

const CLOSED = () => apiError('This chat isn’t available.', { status: 403, code: 'CLOSED' })
const AGAIN = () => apiError('Open the chat again.', { status: 401, code: 'PASS' })

/** GET: a website's page asks whether there is a chat here, how its button looks, and for its pass. */
export async function bootChat(request: Request, key: string, db: Db, deps: VisitorDeps = {}): Promise<Response> {
  const origin = request.headers.get('origin')?.toLowerCase() ?? null
  const plain = (res: Response) => {
    res.headers.set('Vary', 'Origin')
    res.headers.set('Cache-Control', 'no-store')
    return res
  }
  try {
    const site = isKey(key) ? await siteByKey(db, key) : null
    if (!site || site.state !== 'on' || !(deps.on ?? siteChatOn)(site.workspaceId)) return plain(notFound('Not found'))
    if (!origin || !site.origins.includes(origin)) return plain(apiError('This chat isn’t for this website.', { status: 403, code: 'ORIGIN' }))
    const now = (deps.now ?? Date.now)()
    if (!site.seenAt || site.goneAt || now - Date.parse(site.seenAt) > 3_600_000) await updateSite(db, site.workspaceId, { seen_at: new Date(now).toISOString(), gone_at: null, told_gone_at: null }).catch(() => undefined)
    const res = plain(Response.json({ label: site.look.label, color: site.look.color, ink: inkOn(site.look.color), name: site.look.name, pass: makePass({ site: site.id, origin }) }))
    res.headers.set('Access-Control-Allow-Origin', origin)
    return res
  } catch (err) {
    console.error('[site-chat] the button was not given:', err instanceof Error ? err.message : err)
    return plain(serverError('Not now.'))
  }
}

interface Ctx {
  db: Db
  site: SiteChat
  pass: Pass
  visitor: string
  connection: string
  /** Whether our edge said where they are. Without it, a block covers the browser alone. */
  known: boolean
  now: number
  deps: VisitorDeps
  headers?: Headers
}

/** The body, up to `max` bytes; null when there is more. What the browser says its length is isn't believed: it may say nothing. */
async function bodyOf(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null
  const reader = request.body?.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const next = await reader?.read()
    if (!next || next.done) break
    size += next.value.byteLength
    if (size > max) {
      await reader?.cancel().catch(() => undefined)
      return null
    }
    parts.push(next.value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    whole.set(p, at)
    at += p.byteLength
  }
  return whole
}

export async function visitorCall(request: Request, key: string, db: Db, deps: VisitorDeps = {}): Promise<Response> {
  const now = (deps.now ?? Date.now)()
  try {
    const type = request.headers.get('content-type') ?? ''
    const isPhoto = type.startsWith('multipart/form-data')
    const site = isKey(key) ? await siteByKey(db, key) : null
    if (!site || !(deps.on ?? siteChatOn)(site.workspaceId)) return notFound('Not found')

    const raw = await bodyOf(request, isPhoto ? LIMITS.photoBytes + 100_000 : 60_000)
    if (!raw) return isPhoto ? tooBig() : badRequest('That is too long.')
    let form: FormData | null = null
    let body: Record<string, unknown>
    if (isPhoto) {
      form = await new Response(raw, { headers: { 'content-type': type } }).formData().catch(() => null)
      body = form ? Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string')) : {}
    } else {
      const read: unknown = ((): unknown => { try { return JSON.parse(new TextDecoder().decode(raw)) } catch { return null } })()
      if (!read || typeof read !== 'object' || Array.isArray(read)) return badRequest('Send JSON.')
      body = read as Record<string, unknown>
    }
    const pass = readPass(body.pass, now)
    if (!pass || pass.site !== site.id) return AGAIN()
    // The owner trying it needs no website; everyone else needs it on, from an address still on the list.
    if (!pass.trial && (site.state !== 'on' || !site.origins.includes(pass.origin))) return CLOSED()
    if (!isVisitor(body.visitor)) return badRequest('Open the chat again.')

    const c: Ctx = { db, site, pass, visitor: hashVisitor(site.id, body.visitor), connection: hashConnection(site.id, connectionOf(request.headers)), known: connectionOf(request.headers) !== 'unknown', now, deps, headers: request.headers }
    if (!pass.trial && (await isBlocked(db, site.id, c.visitor, c.connection, now))) return CLOSED()
    if (form) return await photo(c, form)
    switch (body.do) {
      case 'open':
      case 'look':
        return await look(c, body)
      case 'send':
        return await send(c, body)
      case 'details':
        return await details(c, body)
      case 'person':
        return await person(c, body)
      case 'time':
        return await time(c, body)
      case 'leave':
        return await leave(c)
      case 'fresh':
        return await fresh(c)
      default:
        return badRequest('The chat can’t do that.')
    }
  } catch (err) {
    console.error('[site-chat] a visitor’s call failed:', err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now.')
  }
}

const mine = (c: Ctx) => threadOfVisitor(c.db, c.site.id, c.visitor, !!c.pass.trial)
const castNow = (c: Ctx) => (c.deps.cast ?? castOf)(c.db, c.site)

// ── What they see ────────────────────────────────────────────────────────────

async function look(c: Ctx, body: Record<string, unknown>): Promise<Response> {
  if (!(await take(c.db, `l:${c.connection}`, 60, 600))) return rateLimited('Too many at once.')
  const t = await mine(c)
  if (t) {
    const typing = body.typing === true
    // Written at most every ten seconds, unless something changed: a look is not a write.
    if (t.visitorLeftAt || c.now - Date.parse(t.visitorSeenAt) > 10_000 || typing !== (!!t.visitorTypingAt && c.now - Date.parse(t.visitorTypingAt) < 6_000)) {
      await updateThread(c.db, t, { visitor_seen_at: new Date(c.now).toISOString(), visitor_left_at: null, visitor_typing_at: typing ? new Date(c.now).toISOString() : null })
    }
  }
  return Response.json(await view(c, t, typeof body.after === 'number' && Number.isSafeInteger(body.after) && body.after > 0 ? body.after : 0, body.do === 'open'))
}

async function view(c: Ctx, t: Thread | null, after: number, whole: boolean) {
  const { site, now } = c
  const messages = t ? await messagesOf(c.db, t, { after, limit: 200 }) : []
  const shown = messages.filter((m) => m.author !== 'note' || m.extra.note === 'joined' || m.extra.note === 'booked')
  const people = [...new Set([...shown.map((m) => m.personId), t?.personId].filter((v): v is string => !!v))]
  const [names, urls, cast] = await Promise.all([
    people.length ? peopleNames(c.db, site.workspaceId, people) : new Map<string, string>(),
    photoUrls(c.db, shown.flatMap((m) => m.photos.map((p) => p.path))),
    castNow(c),
  ])
  const first = (id: string | null) => firstName(names.get(id ?? '')) || cast.owner
  const open = isOpen(site.hours, site.timeZone, now)
  const recent = (iso: string | null, ms: number) => !!iso && now - Date.parse(iso) < ms
  return {
    ...(whole
      ? {
          name: site.look.name || cast.business,
          color: site.look.color,
          ink: inkOn(site.look.color),
          greeting: site.look.greeting,
          suggestions: site.look.suggestions,
          privacy: site.look.privacyUrl,
          hours: shortHoursWords(site.hours).replace(/^Every/, 'every'),
          // Nobody but people can answer: the chat starts as a form.
          people: site.answers === 'people' || (!c.pass.trial && (await (c.deps.paused ?? isPaused)(c.db, site))),
        }
      : {}),
    state: t?.state ?? (site.answers === 'agent' ? 'agent' : 'waiting'),
    person: t?.state === 'person' ? first(t.personId) : cast.owner,
    since: t?.state === 'waiting' ? t.needSince : null,
    opens: open ? null : opensWords(site.hours, site.timeZone, now),
    known: !!(t?.email || t?.phone),
    typing: t?.state === 'person' ? recent(t.personTypingAt, 6_000) : recent(t?.answeringAt ?? null, 60_000),
    messages: shown.map((m) => ({
      id: m.id,
      by: m.author,
      name: m.author === 'person' || m.extra.note === 'joined' ? first(m.personId) : null,
      text: m.body,
      photos: m.photos.flatMap((p) => (urls.get(p.path) ? [{ url: urls.get(p.path)!, width: p.width, height: p.height }] : [])),
      at: m.at,
      ...pick(m.extra),
      // The owner's own try shows them what would have come to them.
      ...(c.pass.trial && m.extra.asked ? { asked: m.extra.asked } : {}),
    })),
  }
}
/** What of a message's extras a visitor may have: never what was asked of the business about them. */
const pick = (e: Extra) => ({ ...(e.source ? { source: e.source } : {}), ...(e.form ? { form: e.form } : {}), ...(e.times ? { times: e.times } : {}), ...(e.note ? { note: e.note } : {}) })

// ── What they write ──────────────────────────────────────────────────────────

const words = (v: unknown, max: number): string | null => (typeof v === 'string' ? cleanWords(v, max).replace(/\s+/g, ' ') || null : null)
function pageOf(c: Ctx, body: Record<string, unknown>): { page_url?: string; page_title?: string } {
  try {
    const u = new URL(String(body.page))
    // Only the website's own pages, without what may be in the address's end.
    if (!c.pass.trial && !c.site.origins.includes(u.origin.toLowerCase())) return {}
    const title = words(body.title, 300)
    const name = c.site.look.name.toLowerCase()
    const part = title?.split(/\s+[|–—·»-]\s+/).map((p) => p.trim()).find((p) => p && p.toLowerCase() !== name) ?? title
    return { page_url: `${u.origin}${u.pathname}`.slice(0, 500), ...(part ? { page_title: part.slice(0, 160) } : {}) }
  } catch {
    return {}
  }
}

/** Too many, or a script: why not, or null. */
async function limited(c: Ctx, isNew: boolean): Promise<Response | null> {
  if (c.pass.trial) return (await take(c.db, `t:${c.pass.trial}`, 3600, 120)) ? null : rateLimited('That’s a lot of tries. Wait a little.')
  const full = () => apiError('You’ve sent a lot of messages. Try again in a little while, or call us.', { status: 429, code: 'RATE_LIMITED' })
  if (!(await take(c.db, `c:${c.connection}`, 3600, LIMITS.connectionPerHour))) return full()
  if (isNew && !(await take(c.db, `n:${c.connection}`, 3600, LIMITS.newChatsPerConnectionHour))) return full()
  if (!(await take(c.db, `h:${c.visitor}`, 3600, LIMITS.perHour))) return full()
  if (!(await take(c.db, `d:${c.visitor}`, 86_400, LIMITS.perDay))) return full()
  return null
}

/** Their conversation, made with their first message. */
async function startOrGet(c: Ctx, body: Record<string, unknown>): Promise<Thread> {
  const have = await mine(c)
  const at = new Date(c.now).toISOString()
  const page = pageOf(c, body)
  if (have) {
    const back = c.now - Date.parse(have.lastAt) > 6 * 3_600_000
    const again = have.state === 'finished'
    await updateThread(c.db, have, {
      ...page,
      connection_hash: c.known ? c.connection : null,
      visitor_seen_at: at,
      visitor_left_at: null,
      visitor_typing_at: null,
      ...(back ? { is_returning: true } : {}),
      ...(again ? { state: 'agent', person_id: null, person_since: null, need: null, need_since: null, finished_at: null, finished_why: null } : {}),
    })
    return (await getThread(c.db, c.site.workspaceId, have.id))!
  }
  return insertThread(c.db, { workspace_id: c.site.workspaceId, site_id: c.site.id, visitor_hash: c.visitor, connection_hash: c.known ? c.connection : null, trial: !!c.pass.trial, ...page })
}

/** Where a new message goes: to the agent, to whoever has the chat, or to the people first. */
async function route(c: Ctx, t: Thread, text: string, hasPhoto: boolean): Promise<void> {
  const { db, site } = c
  const answer = () => {
    const run = () => (c.deps.answer ?? answerThread)(db, { siteId: site.id, workspaceId: site.workspaceId, threadId: t.id })
    if (c.deps.later) c.deps.later(run)
    else void run()
  }
  if (t.state === 'person') {
    await tellHolder(db, site, t)
    return
  }
  const need: Need = { question: cut(text.replace(/\s+/g, ' '), 200) || (hasPhoto ? 'They sent a photo' : 'They wrote on your website'), note: null, options: [] }
  // Where people go first, the agent goes on by itself once it has stepped in.
  const peopleFirst = site.answers === 'people' || (site.answers === 'people_first' && !(await messagesOf(db, t, { limit: 200 })).some((m) => m.author === 'agent'))
  if (!t.trial && peopleFirst && t.state === 'agent') {
    await putToPeople(db, site, t, need)
    return
  }
  if (agentMayAnswer(site, t, c.now)) answer()
  else await updateThread(db, t, { need }, { state: 'waiting' })
}

/** Their visit on the website, for the Visitors page. Never throws. */
const onVisit = (c: Ctx, body: Record<string, unknown>, t: Thread, again: boolean) => (c.pass.trial || !c.headers ? Promise.resolve() : touchVisit(c.db, c.site, 'chat', c.headers, body.visit, { thread_id: t.id, again }, c.now))

async function send(c: Ctx, body: Record<string, unknown>): Promise<Response> {
  const clientId = typeof body.id === 'string' && /^[A-Za-z0-9_-]{8,60}$/.test(body.id) ? body.id : null
  if (!clientId) return badRequest('That message can’t be sent.')
  // A script filled a field nobody sees: answered as if it went, so it learns nothing.
  if (typeof body.website === 'string' && body.website) return Response.json({ ok: true })
  if (typeof body.text === 'string' && body.text.length > LIMITS.chars) return badRequest(`A message is ${LIMITS.chars.toLocaleString('en-US')} characters at most.`)
  const have = await mine(c)
  const sent = (c.deps.check ?? checkPasses)(c.pass, clientId, body.check)
  if (!have && !c.pass.trial && (!sent || typeof body.after !== 'number' || body.after < 800)) return apiError('One moment.', { status: 428, code: 'CHECK' })

  const { text, had } = withoutCards(cleanWords(typeof body.text === 'string' ? body.text : '', LIMITS.chars))
  const photos = Array.isArray(body.photos) ? body.photos.slice(0, LIMITS.photos + 1) : []
  if (photos.length > LIMITS.photos) return badRequest(`${LIMITS.photos} photos at most in one message.`)
  if (!text && !photos.length) return badRequest('Write a message first.')
  const no = await limited(c, !have)
  if (no) return no

  const t = await startOrGet(c, body)
  const kept: Photo[] = photos.flatMap((p: unknown) => {
    const o = p as Partial<Photo> | null
    return o && ownPhoto(t, o.path) && Number.isInteger(o.width) && Number.isInteger(o.height) ? [{ path: o.path, width: o.width!, height: o.height! }] : []
  })
  if (!text && !kept.length) return badRequest('That photo didn’t go. Add it again.')
  const made = await addMessage(c.db, t, { author: 'visitor', body: text, photos: kept, clientId })
  // The same message again, because its answer was lost on the way. What didn't get as far as anybody the first time does now.
  if (!made && c.site.answers !== 'agent' && t.state === 'agent' && (await messagesOf(c.db, t, { limit: 1 }))[0]?.author === 'visitor') await route(c, t, text, kept.length > 0)
  if (!made) return Response.json({ ok: true, ...(await view(c, t, 0, false)) })
  const at = new Date(c.now).toISOString()
  await updateThread(c.db, t, { last_at: at, last_text: cut(text || 'Sent a photo', 200) })
  const now = { ...t, lastText: text || 'Sent a photo' }
  if (had) {
    await addMessage(c.db, t, { author: 'agent', body: cardWords, clientId: `card:${made.id}` })
    if (t.state === 'person') await tellHolder(c.db, c.site, now)
  } else await route(c, now, text, kept.length > 0)
  if (t.contactId) await chatToLeads(c.db, c.site, now, String(made.id), at)
  await onVisit(c, body, t, !!have)
  if (t.contactId) await nameVisits(c.db, c.site.workspaceId)
  console.info(`[site-chat] thread=${t.id} message=${made.id}`)
  return Response.json({ ok: true, ...(await view(c, await getThread(c.db, c.site.workspaceId, t.id), typeof body.seen === 'number' ? body.seen : 0, false)) })
}

/** Their name and how to reach them; with `text`, the whole form of a chat where people answer. With `start`, the time they picked. */
async function details(c: Ctx, body: Record<string, unknown>): Promise<Response> {
  if (typeof body.website === 'string' && body.website) return Response.json({ ok: true })
  const name = words(body.name, 120)
  const reach = typeof body.reach === 'string' ? readReach(body.reach) : null
  if (!name) return apiError('Tell us your name.', { status: 400, code: 'NAME' })
  if (!reach) return apiError('That doesn’t look like an email address or a phone number.', { status: 400, code: 'REACH' })
  const have = await mine(c)
  const text = withoutCards(cleanWords(typeof body.text === 'string' ? body.text : '', LIMITS.chars)).text
  const clientId = typeof body.id === 'string' && /^[A-Za-z0-9_-]{8,60}$/.test(body.id) ? body.id : null
  if (!have && !text) return badRequest('Write a message first.')
  if (!have && !c.pass.trial && (!clientId || !(c.deps.check ?? checkPasses)(c.pass, clientId, body.check))) return apiError('One moment.', { status: 428, code: 'CHECK' })
  const no = await limited(c, !have)
  if (no) return no

  const t = await startOrGet(c, body)
  await updateThread(c.db, t, { visitor_name: name, visitor_email: reach.email ?? t.email, visitor_phone: reach.phone ?? t.phone })
  const known: Thread = { ...t, name, email: reach.email ?? t.email, phone: reach.phone ?? t.phone }
  const at = new Date(c.now).toISOString()
  const cast = await castNow(c)
  const line = await addMessage(c.db, t, { author: 'visitor', body: `${name}, ${typeof body.reach === 'string' ? body.reach.trim().slice(0, 320) : ''}`, extra: { note: 'contact' }, clientId: clientId ? `${clientId}-who` : null })
  const wrote = text ? await addMessage(c.db, t, { author: 'visitor', body: text, clientId }) : null
  await updateThread(c.db, t, { last_at: at, ...(text ? { last_text: cut(text, 200) } : {}) })
  const now = { ...known, lastText: text || known.lastText }
  if (wrote) await route(c, now, text, false)
  else if (typeof body.start === 'string' && (await offeredTime(c, t, body.start))) await picked(c, now, body.start, cast.owner)
  else if (t.state !== 'person') await addMessage(c.db, t, { author: 'agent', body: thanksWords(firstName(name), known, cast.owner, t.state === 'waiting'), clientId: line ? `thanks:${line.id}` : null })
  await chatToLeads(c.db, c.site, (await getThread(c.db, c.site.workspaceId, t.id)) ?? now, String(wrote?.id ?? line?.id ?? t.id), at)
  if (!c.pass.trial) {
    await onVisit(c, body, t, !!have)
    await nameVisits(c.db, c.site.workspaceId)
  }
  return Response.json({ ok: true, ...(await view(c, await getThread(c.db, c.site.workspaceId, t.id), typeof body.seen === 'number' ? body.seen : 0, false)) })
}

/** "Talk to a person". */
async function person(c: Ctx, body: Record<string, unknown>): Promise<Response> {
  const res = await send(c, { ...body, text: 'I’d like to talk to a person.' })
  return res
}

async function picked(c: Ctx, t: Thread, start: string, owner: string): Promise<void> {
  const out = t.trial ? { ok: false, text: 'In the real chat I’d ask for this time now. Nothing was asked: this is only a try.' } : await askForTime(c.db, c.site, t, start, owner)
  await addMessage(c.db, t, { author: 'agent', body: out.text, clientId: `time:${start}:${out.ok ? 'asked' : c.now}` })
}
/** Only a time we offered them. */
const offeredTime = async (c: Ctx, t: Thread, start: string) => (await messagesOf(c.db, t, { limit: 60 })).flatMap((m) => m.extra.times ?? []).find((o) => o.start === start)
async function time(c: Ctx, body: Record<string, unknown>): Promise<Response> {
  const t = await mine(c)
  if (!t || typeof body.start !== 'string') return badRequest('Pick a time first.')
  const offered = await offeredTime(c, t, body.start)
  if (!offered) return badRequest('Pick one of the times above.')
  if (!t.name || (!t.email && !t.phone)) return Response.json({ ok: true, needs: 'details' })
  const no = await limited(c, false)
  if (no) return no
  await addMessage(c.db, t, { author: 'visitor', body: offered.label, clientId: typeof body.id === 'string' ? body.id.slice(0, 60) : null })
  await picked(c, t, offered.start, (await castNow(c)).owner)
  return Response.json({ ok: true, ...(await view(c, await getThread(c.db, c.site.workspaceId, t.id), typeof body.seen === 'number' ? body.seen : 0, false)) })
}

async function leave(c: Ctx): Promise<Response> {
  const t = await mine(c)
  if (t && isHere(t, c.now)) await updateThread(c.db, t, { visitor_left_at: new Date(c.now).toISOString(), visitor_typing_at: null })
  return new Response(null, { status: 204 })
}

/** The owner starts the trial over. */
async function fresh(c: Ctx): Promise<Response> {
  if (!c.pass.trial) return badRequest('The chat can’t do that.')
  const { deleteThreads } = await import('./store')
  const t = await mine(c)
  if (t) await deleteThreads(c.db, [t])
  return Response.json(await view(c, null, 0, true))
}

const tooBig = () => apiError('That photo is over 10 MB. Try a smaller one.', { status: 413, code: 'PHOTO_SIZE' })
async function photo(c: Ctx, form: FormData): Promise<Response> {
  const file = form.get('photo')
  if (!(file instanceof Blob)) return badRequest('Pick a photo first.')
  if (file.size > LIMITS.photoBytes) return tooBig()
  // A photo may be how a chat starts; it then costs what a first message does.
  const have = await mine(c)
  const id = form.get('id')
  if (!have && !c.pass.trial && (typeof id !== 'string' || !(c.deps.check ?? checkPasses)(c.pass, id, form.get('check')))) return apiError('One moment.', { status: 428, code: 'CHECK' })
  if (!(await take(c.db, `p:${c.visitor}`, 3600, LIMITS.photosPerHour)) || !(await take(c.db, `pc:${c.connection}`, 3600, LIMITS.photosPerHour * 4))) return rateLimited('That’s a lot of photos. Try again in a little while.')
  if (!have) {
    const no = await limited(c, true)
    if (no) return no
  }
  const t = have ?? (await startOrGet(c, Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string'))))
  const kept = await keepPhoto(c.db, t, Buffer.from(await file.arrayBuffer()))
  if (!kept.ok) return kept.why === 'size' ? tooBig() : apiError('That file isn’t a photo we can open. Try a JPEG or PNG.', { status: 415, code: 'PHOTO_TYPE' })
  return Response.json({ ok: true, photo: kept.photo })
}

