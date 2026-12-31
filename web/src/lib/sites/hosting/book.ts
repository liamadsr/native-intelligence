/**
 * The Book page at the websites' host: GET and POST /book (./serve.ts). The
 * version has the page around it, the app has the times, and
 * ../booking/page.ts puts the two together at each visit.
 *
 * Times are kept 60 seconds for one thing and week, so a busy page asks the
 * app once a minute, whichever day of that week an address names. When the app doesn't answer, old times are never shown:
 * the page asks for days, and a request sent then is kept like any form. A
 * booking is never kept: it is made while the visitor waits, or it isn't.
 *
 * Web standard Request and Response only: no Node import.
 */
import { addDays, dayKey, parseDayKey } from '../../availability/zone'
import { TRAP_FIELD } from '../render'
import { ANSWER_FIELD, answerPage, ASK, askPage, AWAY, NOT_NOW, timesPage, UNSURE, type Typed } from '../booking/page'
import { inShell, readShell, type BookShell } from '../booking/shell'
import type { BookAnswer, BookPost, OpenWeek, TimesAnswer, TimesPost } from '../booking/wire'
import type { LiveLine } from './types'
import { answer, clip, digest, fromElsewhere, missing, reachable, readBody, scramble, takePost, type ServeContext } from './serve'

const KEEP_MS = 60_000
const KEPT_MAX = 20_000
const TIMES_TIMEOUT_MS = 8_000
/** A booking writes to the owner's calendar while the visitor waits. */
const BOOK_TIMEOUT_MS = 45_000
const BODY_MAX = 40_000
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

/** Times as they came, for a minute. In memory only: a host that starts again asks again. Answers, never a question under way: a Worker can't wait for another visitor's. */
const kept = new Map<string, { until: number; times: TimesAnswer }>()
export const forgetTimes = (siteId: string) => {
  for (const key of kept.keys()) if (key.startsWith(`${siteId} `)) kept.delete(key)
}

async function askApp<T>(ctx: ServeContext, path: string, body: unknown, timeout: number): Promise<{ status: number; body: T | null }> {
  const res = await (ctx.fetch ?? fetch)(`${ctx.app}/api/sites/booking/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ctx.key}` },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  })
  const json = res.ok ? ((await res.json().catch(() => null)) as (T & { answer?: unknown }) | null) : null
  return { status: res.status, body: json && typeof json.answer === 'string' ? json : null }
}

/** What the app says is open, or null when it doesn't answer. */
async function timesOf(ctx: ServeContext, versionId: string, post: TimesPost): Promise<TimesAnswer | null> {
  const now = (ctx.now ?? Date.now)()
  const { week } = post
  const base = (what?: string | null) => `${post.siteId} ${versionId} ${what ?? ''} `
  const have = (part: string) => {
    const k = kept.get(base(post.what) + part)
    return k && k.until > now ? k.times : null
  }
  // A week before the first or after the last is that one: the app answers so too.
  const edge = (part: '<' | '>') => {
    const t = week ? have(part) : null
    return t?.answer === 'ok' && (part === '<' ? week! < t.days[0].day : week! > t.days.at(-1)!.day) ? t : null
  }
  const known = have(week ?? '') ?? have('*') ?? edge('<') ?? edge('>')
  if (known) return known
  const times = await askApp<TimesAnswer>(ctx, 'times', post, TIMES_TIMEOUT_MS).then(
    (r) => r.body,
    () => null,
  )
  // No answer isn't kept: the next visitor asks again. The minute counts from the question, as old as its times can be.
  if (times) {
    if (kept.size >= KEPT_MAX) for (const [k, v] of kept) if (v.until <= now) kept.delete(k)
    if (kept.size >= KEPT_MAX) kept.clear()
    const parts = times.answer !== 'ok' ? ['*'] : [...(week ? [] : ['']), ...times.days.map((d) => d.day), ...(times.before ? [] : ['<']), ...(times.after ? [] : ['>'])]
    for (const what of new Set([post.what, ...('what' in times && times.what ? [times.what] : [])])) for (const p of parts) if (p || what === post.what) kept.set(base(what) + p, { until: now + KEEP_MS, times })
  }
  return times
}

const page = (shell: BookShell, main: string, status = 200, extra: Record<string, string> = {}) => answer(status, inShell(shell, main), undefined, extra)
/** A page made for one person: not kept, and not for search engines. */
const PRIVATE = { 'x-robots-tag': 'noindex' }

export async function getBook(url: URL, body: Uint8Array, line: LiveLine, ctx: ServeContext): Promise<Response> {
  const shell = readShell(body)
  if (!shell) return missing()
  const q = (name: string, re: RegExp) => {
    const v = url.searchParams.get(name)
    return v && re.test(v) ? v : undefined
  }
  const asked = q('what', UUID)
  const what = asked && shell.links.includes(asked) ? asked : undefined
  const day = q('day', DAY)
  const at = q('at', AT)
  const week = q('week', DAY) ?? day
  const times = await timesOf(ctx, line.versionId, { siteId: line.siteId, ...(what ? { what } : {}), ...(week ? { week } : {}) })
  // Addresses for one day and time are many, and all the same page to a search engine.
  const extra = url.search ? PRIVATE : undefined
  if (!times) return page(shell, askPage(shell, [], what ?? null, AWAY), 200, PRIVATE)
  const main = timesPage(shell, times, { day, at: at && Number.isFinite(Date.parse(at)) ? at : undefined })
  return main === null ? missing() : page(shell, main, 200, extra)
}

export async function postBook(request: Request, body: Uint8Array, line: LiveLine, ctx: ServeContext): Promise<Response> {
  const shell = readShell(body)
  if (!shell) return missing()
  const elsewhere = fromElsewhere(request)
  if (elsewhere) return elsewhere
  const raw = /^application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? '') ? await readBody(request, BODY_MAX) : null
  const back = () => answer(303, null, undefined, { location: '/book' })
  if (!raw) return back()
  const form = new URLSearchParams(new TextDecoder().decode(raw))
  // The field people never see: a robot is thanked, and nothing is kept.
  if (form.get(TRAP_FIELD)) return answer(303, null, undefined, { location: '/thanks' })
  const chosen = form.get('what') ?? ''
  const what = shell.links.includes(chosen) ? chosen : null
  const sent = form.get('at') ?? ''
  const at = AT.test(sent) && Number.isFinite(Date.parse(sent)) ? new Date(sent).toISOString() : ''
  const answers: Record<string, string> = {}
  for (const [k, v] of form) if (k.startsWith(ANSWER_FIELD) && k.length <= 80 && Object.keys(answers).length < 10) answers[k.slice(ANSWER_FIELD.length)] = clip(v, 2000)
  const typed: Typed = { name: clip(form.get('name'), 120), email: clip(form.get('email'), 200), phone: clip(form.get('phone'), 40), contact: clip(form.get('contact'), 200), days: clip(form.get('days'), 1500), answers }
  if (form.get('do') === 'ask') return askFor(shell, { what, at: at || null, typed }, line, ctx)
  if (!what || !at) return back()

  const post: BookPost = {
    // The same words for the same time are the same booking, whenever they are sent.
    id: await digest(JSON.stringify([line.siteId, what, at, typed.name, typed.email?.toLowerCase(), typed.phone, Object.entries(answers).sort(([a], [b]) => (a < b ? -1 : 1))])),
    siteId: line.siteId,
    visitor: await scramble(ctx),
    what,
    start: at,
    name: typed.name ?? '',
    email: typed.email ?? '',
    phone: typed.phone ?? '',
    answers,
  }
  const said = await askApp<BookAnswer>(ctx, 'book', post, BOOK_TIMEOUT_MS).catch(() => null)
  const out = said?.body
  if (!out) {
    // Refused by the app: not booked. Anything else may have been, also a 502 from what stands in front of an app that stopped halfway: say so, and never guess.
    const not = said && (said.status === 422 || said.status === 429 || said.status === 401)
    return page(shell, askPage(shell, [], what, not ? NOT_NOW : UNSURE, { typed }), 200, PRIVATE)
  }
  // Whatever it was, the times this host kept are old now.
  if (out.answer !== 'fix') forgetTimes(line.siteId)
  let week: TimesAnswer | null = null
  if (out.answer === 'fix') {
    week = await timesOf(ctx, line.versionId, { siteId: line.siteId, what, week: at.slice(0, 10) })
    // The date in UTC is another one than the shop's near midnight: the week beside it has the time.
    const has = (t: TimesAnswer | null): t is OpenWeek => t?.answer === 'ok' && t.days.some((d) => d.starts.some((s) => Date.parse(s) === Date.parse(at)))
    if (week?.answer === 'ok' && !has(week)) {
      const beside = await timesOf(ctx, line.versionId, { siteId: line.siteId, what, week: dayKey(addDays(parseDayKey(at.slice(0, 10))!, -1)) })
      if (has(beside)) week = beside
    }
  }
  const main = answerPage(shell, out, { at, typed }, week)
  return main === null ? missing() : page(shell, main, 200, PRIVATE)
}

/** Which days suit them: a request by the site form's own path, kept when the app is away. */
async function askFor(shell: BookShell, sent: { what: string | null; at: string | null; typed: Typed }, line: LiveLine, ctx: ServeContext): Promise<Response> {
  const { typed, what, at } = sent
  const contact = typed.contact || [typed.phone, typed.email].filter(Boolean).join(', ')
  const words = [typed.days, ...Object.values(typed.answers ?? {}).filter(Boolean)].filter(Boolean).join('\n')
  const lacks = !typed.name ? 'name' : !reachable(contact) ? 'contact' : !words && !at ? 'days' : null
  if (lacks) return page(shell, askPage(shell, [], what, ASK, { typed: { ...typed, contact }, bad: lacks }), 200, PRIVATE)
  return takePost(line, { name: typed.name!, contact: contact.slice(0, 200), message: (words || 'No other days said.').slice(0, 2000) }, ctx, { what, at })
}
