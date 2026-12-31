/**
 * The two model calls a website needs, both on the utility agent: the first
 * version (`site_write`) and one change (`site_change`). The model fills
 * ./types.ts's shapes and nothing else. What it says is then checked in code
 * (./check-facts.ts), and only what has a source stays.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { usageOnPlan } from '@/lib/chatgpt/plan-route'
import { canonicalJson } from '@/lib/safety/approvals'
import { checkName, checkPages, checkPhone, keepKnown, type Known, plainWords } from './check-facts'
import { accentFrom } from './looks'
import { todayIn } from './store'
import { BOOK_SLUG, PRODUCT_LINE, SITE_LIMITS, SiteChangeDraft, SiteDraft, type DraftPage, type Fact, type SiteChange, type SiteContent, type SiteNotice, type SitePage, type SitePhoto } from './types'

export interface WriteArgs {
  userId: string
  workspaceId: string
  name: string
  /** Set by the owner; a name that isn't (the workspace's) gives way to the one they say. */
  nameKnown?: boolean
  known: Known
  photos: readonly SitePhoto[]
  timeZone: string
  now?: Date
}
export interface WriteDeps {
  run?: typeof runUtilityTask
  onPlan?: typeof usageOnPlan
  onUsage?: (usage: UtilityUsageReport) => void
}

/** Pages a visitor can't get by a name of their own: the host's paths. */
const TAKEN_SLUGS = new Set([BOOK_SLUG, 'thanks', 'try-again', 'send', 'p', 'f', 'robots', 'sitemap', 'report'])

/** Of an old website's words, at most this much reaches the writer. */
const OLD_CHARS = 40_000
const refs = (photos: readonly SitePhoto[]) => new Map(photos.map((p, i) => [`p${i + 1}`, p]))
const refOf = (photos: readonly SitePhoto[]) => new Map(photos.map((p, i) => [p.id, `p${i + 1}`]))

function knownText(args: WriteArgs): string {
  const list = [...refs(args.photos)].map(([ref, p]) => `${ref}: ${p.note ?? 'no note'} (${p.width >= p.height ? 'wide' : 'tall'})`)
  return [
    `The business: ${args.name}${args.nameKnown ? '' : ' (the name of their account; the owner may have said its real name)'}`,
    `Today: ${todayIn(args.timeZone, args.now)}`,
    `WHAT WE KNOW\n\nFrom its profile:\n${args.known.profile || 'nothing'}\n\nFrom the owner, oldest first (the newest is right when two differ):\n${args.known.owner || 'nothing'}`,
    ...(args.known.old ? [`From the website they had, what the owner chose to keep. \n${wrapUntrusted(args.known.old.slice(0, OLD_CHARS), 'WEB')}`] : []),
    `PHOTOS\n${list.length ? list.join('\n') : 'none'}`,
  ].join('\n\n')
}

/** One model call about a site, on the owner's plan or their own agent. */
export async function run<T>(db: SupabaseClient, kind: 'site_write' | 'site_change' | 'site_read', args: Pick<WriteArgs, 'userId' | 'workspaceId'>, schema: { parse(v: unknown): T }, message: string, deps: WriteDeps): Promise<T> {
  const chatgptPlan = await (deps.onPlan ?? usageOnPlan)(args.userId, undefined, args.workspaceId, { ownAgent: 'drafts' })
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind,
      supabase: db,
      workspaceId: args.workspaceId,
      userId: args.userId,
      ...(chatgptPlan ? { chatgptPlan: true } : {}),
      outputSchema: schema as never,
      message,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
        deps.onUsage?.(usage)
      },
    })
  } finally {
    await logRunUsage(args.userId, kind, report, result, started, { workspace_id: args.workspaceId })
  }
  return schema.parse((result as unknown as { object: unknown }).object)
}

const slugOf = (page: { slug: string; title: string }) => (page.slug || page.title).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)

/** Every page with an address of its own; the first is the home page. */
/** A model that runs into a field's end stops there, inside a word: back to its last full sentence, or its last whole word with "…". Never to a comma, which can drop a condition. */
export function whole(text: string, max: number): string {
  const s = text.trim()
  if (s.length < max - 1 || /[.!?…)"”]$/.test(s)) return s
  const sentence = /^[\s\S]*[.!?](?=\s)/.exec(s)?.[0]
  return sentence ?? `${s.replace(/\s+\S*$/, '').replace(/[\s,;:–-]+$/, '')}…`
}
function wholeLines(pages: DraftPage[]): DraftPage[] {
  return pages.map((p) => ({
    ...p,
    description: whole(p.description, 155),
    blocks: p.blocks.map((b) => {
      if (b.type === 'top') return { ...b, sub: whole(b.sub, 150) }
      if (b.type === 'products') return { ...b, items: b.items.map((i) => ({ ...i, line: whole(i.line, PRODUCT_LINE) })) }
      if (b.type === 'about') return { ...b, text: whole(b.text, 600) }
      if (b.type === 'questions') return { ...b, items: b.items.map((i) => ({ ...i, answer: whole(i.answer, 260) })) }
      return b.type === 'form' ? { ...b, intro: whole(b.intro, 160) } : b
    }),
  }))
}
function withSlugs(pages: readonly DraftPage[]): DraftPage[] {
  const used = new Set<string>()
  return pages.slice(0, SITE_LIMITS.pages).map((p, i) => {
    let slug = i === 0 ? '' : slugOf(p) || `page-${i + 1}`
    if (TAKEN_SLUGS.has(slug)) slug = `${slug}-page`
    while (used.has(slug)) slug = `${slug}-${i + 1}`
    used.add(slug)
    return { ...p, slug }
  })
}

const words = (s: string) => (s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map((w) => w.replace(/(?:ies|es|s|y)$/, ''))
/** A photo stands beside a thing for sale only when the owner said it shows it. */
function photosThatFit(pages: SitePage[], photos: readonly SitePhoto[]): SitePage[] {
  const byId = new Map(photos.map((p) => [p.id, p]))
  const fits = (id: string | null, name: string) => {
    const note = words(byId.get(id ?? '')?.note ?? '')
    return words(name).some((w) => note.includes(w))
  }
  return pages.map((p) => ({ ...p, blocks: p.blocks.map((b) => (b.type === 'products' ? { ...b, items: b.items.map((i) => (i.photo && !fits(i.photo, i.name) ? { ...i, photo: null } : i)) } : b)) }))
}

/** What every site has, whatever the model left out: a top first, one form, the widest photo at the top. */
function complete(pages: SitePage[], name: string, photos: readonly SitePhoto[]): SitePage[] {
  const [home, ...rest] = pages.length ? pages : [{ slug: '', title: 'Home', description: name, blocks: [] } as SitePage]
  const top = home.blocks.find((b) => b.type === 'top') ?? { type: 'top' as const, headline: name, sub: '', button: { label: 'Write to us', to: 'form' as const }, photo: null }
  const photo = (top.type === 'top' ? top.photo : null) ?? photos.find((p) => p.width >= p.height)?.id ?? photos[0]?.id ?? null
  const blocks = [{ ...top, photo } as SitePage['blocks'][number], ...home.blocks.filter((b) => b !== top && b.type !== 'top')]
  const all = [{ ...home, slug: '', title: home.title || 'Home', blocks }, ...rest]
  let forms = 0
  const single = all.map((p) => ({ ...p, blocks: p.blocks.filter((b) => b.type !== 'form' || ++forms === 1) })).filter((p) => p.blocks.length)
  if (!forms) single[0].blocks.push({ type: 'form', title: 'Write to us', intro: 'Tell us what you need.', button: 'Send', messageLabel: 'What do you need?', askDate: false, dateLabel: 'For which day?' })
  return single
}

/** The number to call: the one the model found, else the only one a place on the page has. */
function phoneOf(draft: { text: string; quote: string } | null, known: Known, pages: readonly SitePage[]): Fact | null {
  return checkPhone(draft, known) ?? pages.flatMap((p) => p.blocks).flatMap((b) => (b.type === 'places' ? b.items : [])).find((i) => i.phone)?.phone ?? null
}

export interface Written {
  content: SiteContent
  /** Taken off because nobody told us: the agent can ask for it. */
  removed: string[]
}

/** The model's first version as the site keeps it. Pure. */
export function siteFrom(draft: SiteDraft, args: Pick<WriteArgs, 'name' | 'nameKnown' | 'known' | 'photos'>): Written {
  const name = (args.nameKnown ? null : checkName(draft.business, args.known)) ?? args.name
  const byRef = refs(args.photos)
  const quick = checkPhone(draft.phone, args.known)
  const hasPhone = !!quick || draft.pages.some((p) => p.blocks.some((b) => b.type === 'places' && b.items.some((i) => checkPhone(i.phone, args.known))))
  const { pages, removed } = checkPages(wholeLines(withSlugs(draft.pages)), { known: args.known, name, photo: (r) => byRef.get(r ?? '')?.id ?? null, hasPhone })
  const done = complete(photosThatFit(pages, args.photos), name, args.photos)
  return {
    content: { v: 1, name, look: draft.look, accent: accentFrom(args.photos.map((p) => p.color)), phone: phoneOf(draft.phone, args.known, done), notice: null, pages: done },
    removed,
  }
}

export async function writeSite(db: SupabaseClient, args: WriteArgs, deps: WriteDeps = {}): Promise<Written> {
  return siteFrom(await run(db, 'site_write', args, SiteDraft, knownText(args), deps), args)
}

/** A page as the model writes one, for a change to start from. */
function toDraft(page: SitePage, photos: Map<string, string>): DraftPage {
  const ref = (id: string | null) => (id ? (photos.get(id) ?? null) : null)
  const f = (x: Fact | null) => (x ? { text: x.text, quote: x.source.quote } : null)
  return {
    ...page,
    blocks: page.blocks.map((b) => {
      if (b.type === 'top' || b.type === 'about') return { ...b, photo: ref(b.photo) }
      if (b.type === 'products') return { ...b, items: b.items.map((i) => ({ ...i, price: f(i.price), photo: ref(i.photo) })) }
      if (b.type === 'places') return { ...b, items: b.items.map((i) => ({ ...i, address: f(i.address), hours: f(i.hours), phone: f(i.phone) })) }
      return b
    }),
  }
}

export type Changed = { ok: true; content: SiteContent; change: SiteChange; removed: string[] } | { ok: false; ask: string }

const DAY_MS = 86_400_000
/** The line on top, when what it says is known; its last day only when it is a real day still ahead. */
function noticeFrom(draft: { text: string | null; until: string | null }, known: Known, today: string, removed: string[]): SiteNotice | null {
  if (!draft.text?.trim()) return null
  const at = draft.until && /^\d{4}-\d{2}-\d{2}$/.test(draft.until) ? Date.parse(`${draft.until}T00:00:00Z`) : NaN
  const until = Number.isFinite(at) && draft.until! >= today && at < Date.parse(`${today}T00:00:00Z`) + 366 * DAY_MS ? draft.until : null
  // "We're back on January 2" follows from the last day being the 1st.
  const allow = new Set(until ? [at, at + DAY_MS].map((ms) => String(new Date(ms).getUTCDate())) : [])
  const text = keepKnown(draft.text, known, removed, allow)
  return text ? { text, until } : null
}

const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })

/** Every price, time, address and phone number on a site, by what it is of. */
function factsOf(content: Pick<SiteContent, 'pages' | 'phone'>): Map<string, string> {
  const out = new Map<string, string>()
  if (content.phone) out.set('Phone', content.phone.text)
  for (const block of content.pages.flatMap((p) => p.blocks)) {
    if (block.type === 'products') for (const i of block.items) if (i.price) out.set(i.name, i.price.text)
    if (block.type === 'places')
      for (const i of block.items)
        for (const [what, fact] of [['address', i.address], ['hours', i.hours], ['phone', i.phone]] as const) if (fact) out.set(`${i.name}, ${what}`, fact.text)
  }
  return out
}

/** What a reader sees of it, to compare two versions: not where a fact came from, nor the order the database gives fields back in. */
const seen = (value: unknown, without: readonly string[] = []): string =>
  canonicalJson(JSON.parse(JSON.stringify(value ?? null, (key, v) => (key === 'source' || without.includes(key) ? undefined : v))))

const LINES_ON_A_CARD = 6

/** What a yes would change among them, from the two versions themselves: the card never leaves out a price because the model's summary did. */
export function factChanges(before: Pick<SiteContent, 'pages' | 'phone'>, after: Pick<SiteContent, 'pages' | 'phone'>): string[] {
  const was = factsOf(before)
  const is = factsOf(after)
  const lines = [
    ...[...is].filter(([k, v]) => was.get(k) !== v).map(([k, v]) => (was.has(k) ? `${k}: ${v} (was ${was.get(k)})` : `${k}: ${v}`)),
    ...[...was].filter(([k]) => !is.has(k)).map(([k, v]) => `${k}: taken off (was ${v})`),
  ]
  return lines.length > LINES_ON_A_CARD ? [...lines.slice(0, LINES_ON_A_CARD), `and ${lines.length - LINES_ON_A_CARD} more: look at the preview`] : lines
}

/** A change as the site keeps it, or what to ask instead. Pure. */
export function changeFrom(draft: SiteChangeDraft, current: SiteContent, args: Pick<WriteArgs, 'known' | 'photos' | 'timeZone' | 'now'>): Changed {
  if (!draft.understood) return { ok: false, ask: draft.ask?.trim() || 'What should the page say?' }
  const byRef = refs(args.photos)
  const name = checkName(draft.business, args.known) ?? current.name
  const removed: string[] = []
  const gone = new Set(draft.removePages.filter((s) => s !== ''))
  const slugs = new Set(current.pages.map((p) => p.slug))
  const home = current.pages.find((p) => p.slug === '')
  // Only an edit of the home page has no address: a new page left without one gets its own, and never takes another page's.
  const isHome = (p: DraftPage) => ['home', plainWords(home?.title ?? '')].includes(plainWords(p.title)) || p.blocks.some((b) => b.type === 'top')
  const edited = new Set<string>()
  const used = new Set([...slugs, ...TAKEN_SLUGS])
  const edits = draft.pages.map((p, i) => {
    if (slugs.has(p.slug) && !edited.has(p.slug) && (p.slug !== '' || isHome(p))) {
      edited.add(p.slug)
      return p
    }
    const wanted = slugOf({ title: p.title, slug: slugs.has(p.slug) ? '' : p.slug }) || 'page'
    let slug = wanted
    for (let n = 2; used.has(slug); n++) slug = `${wanted}-${n + i}`
    used.add(slug)
    return { ...p, slug }
  })
  const phone = draft.phone.set ? checkPhone(draft.phone.fact, args.known) : current.phone
  const checked = checkPages(wholeLines(edits), { known: args.known, name, photo: (r) => byRef.get(r ?? '')?.id ?? null, hasPhone: !!phone })
  removed.push(...checked.removed)
  const bySlug = new Map(checked.pages.map((p) => [p.slug, p]))
  const merged = [...current.pages.filter((p) => !gone.has(p.slug)).map((p) => bySlug.get(p.slug) ?? p), ...checked.pages.filter((p) => !slugs.has(p.slug))]
  if (merged.length > SITE_LIMITS.pages) return { ok: false, ask: `A website here has at most ${SITE_LIMITS.pages} pages. Which one should go?` }
  const notice = draft.notice.set ? noticeFrom(draft.notice, args.known, todayIn(args.timeZone, args.now), removed) : current.notice
  const pages = complete(photosThatFit(merged, args.photos), name, args.photos)
  const content: SiteContent = { ...current, name, phone, notice, pages }
  const everywhere = seen([current.notice, current.phone, current.name]) !== seen([notice, phone, name])
  const before = new Map(current.pages.map((p) => [p.slug, seen(p)]))
  const touched = pages.filter((p) => everywhere || before.get(p.slug) !== seen(p)).map((p) => p.slug)
  if (!touched.length && !gone.size) {
    return { ok: false, ask: removed.length ? `I don’t have that from you yet: ${removed[0]}. Can you tell me?` : 'The page says that already. What should be different?' }
  }
  const facts = factChanges(current, content)
  // Its own words are needed only for what the lines don't say: other wording, a new page.
  const factFields = ['price', 'address', 'hours', 'phone']
  const saidByLines = (facts.length > 0 || (draft.notice.set && !!notice)) && seen([current.pages, current.name], factFields) === seen([pages, name], factFields)
  const next = [draft.notice.set ? notice?.text : '', saidByLines ? '' : draft.next.trim(), ...facts].filter(Boolean).join(' · ')
  return {
    ok: true,
    content,
    removed: [...new Set(removed)],
    change: { title: draft.title.trim() || 'A change', explain: `${draft.explain.trim()}${draft.notice.set && notice?.until ? ` Your agent takes it down on ${dayAfter(notice.until)}.` : ''}`.trim(), now: draft.now.trim(), next, pages: touched },
  }
}

export async function writeChange(db: SupabaseClient, args: WriteArgs & { current: SiteContent; request: string }, deps: WriteDeps = {}): Promise<Changed> {
  const photos = refOf(args.photos)
  const site = { phone: args.current.phone?.text ?? null, notice: args.current.notice, pages: args.current.pages.map((p) => toDraft(p, photos)) }
  const message = [knownText(args), `THE WEBSITE NOW\n${JSON.stringify(site)}`, `THE OWNER ASKS\n${args.request.slice(0, SITE_LIMITS.toldChars)}`].join('\n\n')
  return changeFrom(await run(db, 'site_change', args, SiteChangeDraft, message, deps), args.current, args)
}
