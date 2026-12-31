import { tool } from 'ai'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { businessOwnerUserId } from '@/lib/customers/store'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { plainWords } from '@/lib/sites/check-facts'
import { siteUrl } from '@/lib/sites/hosting'
import { changeBooking } from '@/lib/sites/booking/draft'
import { readBookingView } from '@/lib/sites/booking/view'
import { siteLink } from '@/lib/sites/links'
import { restoreAsDraft, startWork } from '@/lib/sites/make'
import { actOnOld } from '@/lib/sites/old/act'
import type { OldView } from '@/lib/sites/old/types'
import { readFrom, readOldView } from '@/lib/sites/old/view'
import { actOnHeld } from '@/lib/sites/buy/held'
import { heldOf } from '@/lib/sites/buy/store'
import { dayOf, money, SELLER, type HeldView } from '@/lib/sites/buy/types'
import { buyLink, findNames, readBuyView } from '@/lib/sites/buy/view'
import { connectOwn } from '@/lib/sites/own/address'
import type { DomainView } from '@/lib/sites/own/types'
import { readDomainView } from '@/lib/sites/own/view'
import { addTold, businessOf, ensureSite, getSite, isMaking, listVersions } from '@/lib/sites/store'
import { SITE_LIMITS, type CustomerSite } from '@/lib/sites/types'

/**
 * The website we make and host for the business (src/lib/sites, migration
 * 755). ./website.ts is the other kind: a site they have somewhere else.
 *
 *   get_my_website        where it stands, its versions, its address
 *   make_my_website       writes the first version
 *   bring_in_old_website      reads the website they have (757), to make a new one from
 *   choose_from_old_website  what comes over, and which of two answers is right
 *   use_own_website_address  puts the website at an address they own (758), or looks again
 *   find_website_address     names they can buy, with prices, and the page with the button (759)
 *   stop_renewing_website_address  lets a bought address run out
 *   make_website_from_old writes the first version from what has a tick
 *   change_my_website     writes one change
 *   restore_my_website    an earlier version, or its front page, as the change
 *   change_website_booking   lets people book a time on it, or stops that (762)
 *   create_website_photo_link  a page to look at it and add photos, no sign-in
 *
 * None of them puts anything online: the server asks the owner itself, once
 * per version (src/lib/sites/approval.ts). A price or a time is on the page
 * only when the owner said it, so their words are checked against what they
 * really wrote (`personWords`, from the verified turn, never from a model).
 */
export const MY_WEBSITE_TOOL_NAMES = ['get_my_website', 'make_my_website', 'bring_in_old_website', 'choose_from_old_website', 'make_website_from_old', 'use_own_website_address', 'find_website_address', 'stop_renewing_website_address', 'change_my_website', 'restore_my_website', 'change_website_booking', 'create_website_photo_link'] as const
/** The ones that only prepare: the card about putting it online is their hold, so a text turn doesn't hold them a second time. */
export const MY_WEBSITE_PREPARE_TOOLS: ReadonlySet<string> = new Set(['make_my_website', 'bring_in_old_website', 'choose_from_old_website', 'make_website_from_old', 'use_own_website_address', 'change_my_website', 'restore_my_website', 'change_website_booking', 'create_website_photo_link'])

/** The quotes the person didn't write. Pure. */
export function notTheirWords(quotes: readonly string[], personWords: readonly string[]): string[] {
  const said = plainWords(personWords.join('\n'))
  return quotes.filter((q) => q.trim() && !said.includes(plainWords(q)))
}

/** What the agent may read of an old website: our own ids, and the page's words as outside text. */
function oldForModel(old: OldView) {
  const found = old.found
  return {
    address: old.host,
    state: { looked: 'looked at, not read yet', reading: 'being read', found: 'read: waiting for what they want to keep', blocked: 'could not be read', down: 'not answering' }[old.state],
    pages_read: `${old.read} of ${old.total}`,
    shown_to_be_theirs: !!old.proven,
    ...(found
      ? {
          found: wrapUntrusted(
            [
              ...found.items.map((i) => `${i.id} [${i.on ? 'comes over' : 'left out'}] ${i.title}: ${i.line}`),
              ...found.questions.map((q) => `Question ${q.id}: ${q.title}. ${q.line} ${q.options.map((o, n) => `${n} = ${o.text}${n === q.pick ? ' (picked)' : ''}`).join(', ')}`),
              ...found.photos.slice(0, 40).map((p) => `${p.id} [${p.on ? 'comes over' : 'left out'}] photo: ${p.note ?? 'no words'}${p.why ? `, ${p.why}` : ''}`),
              ...found.left.map((l) => `Can't come over: ${l.title}. ${l.line}`),
            ].join('\n'),
            'WEB',
          ),
        }
      : {}),
  }
}

/** Who sells and keeps an address comes from public records: a known place's name, or nothing. */
function addressForModel(d: DomainView) {
  const left = d.lines.filter((l) => !l.ok)
  return {
    own_address: d.host,
    state: d.state === 'on' ? 'works' : d.state === 'broken' ? 'stopped working' : d.certificate ? 'the lines are right, almost there' : 'waiting for the lines',
    ...(!left.length ? {} : { change_at: d.linesAt?.url ? d.linesAt.name : 'the place they bought it', lines: left.map((l) => ({ type: l.type, name: l.name, value: l.value, ...(l.remove ? { remove: true } : {}) })) }),
    ...(d.state !== 'on' && d.linesAt?.name === 'Cloudflare' ? { also: 'At Cloudflare, “Proxy status” has to be “DNS only” for these lines.' } : {}),
    ...(d.move?.changed.length ? { old_website_says_now: wrapUntrusted(d.move.changed.map((c) => `${c.title}: ${c.lines.join(' / ')}`).join('\n'), 'WORKSPACE'), about_that: 'New on their old website since it was read. Show them, and put on the new one only what they tell you to.' } : {}),
    message: d.state === 'on' ? `It works. The free address sends people there.${left.length ? ` ${d.domain} without www doesn’t lead here yet: these lines are left to change.` : ''}` : 'It can take up to a day after they change the lines. It’s checked by itself, and they’re told when it works. Other lines there, such as those for email, stay as they are.',
  }
}

/** An address bought here. Never whose name, street, phone or email it is in. */
function boughtForModel(h: HeldView) {
  return {
    address: h.name,
    runs_out: dayOf(h.expiresAt, true),
    renews: h.renew ? `on ${dayOf(h.renewsAt, true)} for ${money(h.renewCents)}, by itself` : 'no: renewal is off',
    ...(h.confirmBy ? { waits_for_them: `${SELLER} emailed the owner a link. They press it by ${dayOf(h.confirmBy)}, or the address stops.` } : {}),
    ...(h.askedCents ? { waits_for_their_yes: `The next year costs ${money(h.askedCents)}. They say yes to that on the Website page, not here.` } : {}),
    ...(h.renewWhy ? { payment_failed: 'The renewal wasn’t paid. They change the card on the Website page.' } : {}),
    ...(h.lockedUntil ? { can_move_from: dayOf(h.lockedUntil) } : {}),
  }
}

/** What people can book on it. A link's title and place are the owner's own words. */
async function bookingForModel(db: SupabaseClient, site: CustomerSite, userId: string) {
  if (!site.draft) return {}
  const b = await readBookingView(db, site, userId)
  return {
    booking: {
      people_can_book_now: b.live,
      ...(b.on !== b.live ? { waits_for_their_yes: b.on ? 'turning it on' : 'turning it off' } : {}),
      page: b.url,
      calendar: b.calendar ? (b.calendar.state === 'signed_out' ? 'needs signing in again: until then the page asks people which days suit them' : 'connected') : 'none connected: the page asks people which days suit them until one is, in Settings, Connectors',
      can_be_booked: b.things.map((t) => ({ id: t.id, title: t.title, about: t.line, on_the_website: t.on, ...(t.blocked === 'off' ? { note: 'turned off as a booking link: update_booking_link turns it on' } : {}) })),
      ...(b.first ? { would_make: `${b.first.title}, ${b.first.line}, ${b.hours}` } : {}),
      emails_the_owner: b.email.on,
    },
  }
}

const theySaid = z
  .array(z.string().min(1).max(SITE_LIMITS.toldChars))
  .max(3)
  .describe('Everything they wrote about the business in their last messages, copied word for word: what they sell, prices, hours, addresses. Never your own words. Empty when they said nothing new')

export function createMyWebsiteTools(userId: string, db: SupabaseClient, workspaceId: string, opts: { unattended?: boolean; personWords?: readonly string[] } = {}) {
  const unattended = { success: false, error: 'Only on the owner’s own turn: they ask for their website themselves.' }
  const owner = async () => (await businessOwnerUserId(db, workspaceId)) ?? userId
  /** Their words, kept on the site; or the ones they never wrote. */
  const keep = async (quotes: readonly string[]) => {
    if (quotes.length && !opts.personWords?.length) return { ok: false as const, error: 'Their words can’t be checked here. Leave they_said empty: the website is then made from their business profile. Or they tell you in their chat or by text.' }
    const wrong = notTheirWords(quotes, opts.personWords ?? [])
    if (wrong.length) return { ok: false as const, error: `These aren’t their words: ${wrong.map((w) => `"${w.slice(0, 80)}"`).join(', ')}. Copy exactly what they wrote, or leave it out.` }
    if (!quotes.length) return { ok: true as const }
    let site = await ensureSite(db, { workspaceId, ownerUserId: await owner(), name: (await businessOf(db, workspaceId, [])).name })
    for (const q of quotes) site = await addTold(db, site, q)
    return { ok: true as const }
  }
  const mayChange = async (): Promise<string | null> => {
    const { data } = await db.from('member').select('role').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle<{ role: string | null }>()
    return data?.role === 'owner' || data?.role === 'admin' ? null : 'Only the owner or an admin can change the business’s website.'
  }
  const writing = 'It takes about a minute. They’re told here (and by text when away) once it’s ready to look at, and asked then whether to put it online. Don’t ask that yourself, and don’t say it’s online.'
  return {
    get_my_website: tool({
      description: 'Where the website you made for them stands: its address, whether it’s online, what waits for their yes, and its earlier versions with their numbers.',
      inputSchema: z.object({}),
      execute: async () => {
        const site = await getSite(db, workspaceId)
        const old = site ? await readOldView(db, site) : null
        if (!site) return { success: true, website: null, message: 'They have no website from you yet. make_my_website writes one.' }
        const [versions, domain, buy] = await Promise.all([listVersions(db, site.id, 10), readDomainView(db, site), readBuyView(db, site, true)])
        return {
          success: true,
          status: site.status,
          online_at: site.status === 'online' ? (domain?.state === 'on' ? `https://${domain.host}` : siteUrl(site.address)) : null,
          being_written: isMaking(site),
          last_ask_failed: site.making?.error ?? null,
          waiting_for_their_yes: site.liveVersionId ? (site.change?.title ?? null) : site.draft ? 'the first version' : null,
          ...(old ? { old_website: oldForModel(old) } : {}),
          ...(site.draft?.from ? { made_from: site.draft.from.host, shown_to_be_theirs: (await readFrom(db, site))?.proven ?? false } : {}),
          pages: wrapUntrusted((site.draft?.pages ?? []).map((p) => p.title).join(', ') || null, 'WORKSPACE'),
          ...(domain ? { address: addressForModel(domain) } : {}),
          ...(buy.held ? { bought_address: boughtForModel(buy.held) } : {}),
          ...(buy.order && buy.order.state !== 'failed' ? { being_registered: buy.order.name } : {}),
          ...(await bookingForModel(db, site, userId)),
          photos_page: 'create_website_photo_link',
          versions: versions.map((v) => ({ number: v.number, title: v.title, online: v.id === site.liveVersionId, last_online: v.onlineAt })),
        }
      },
    }),
    make_my_website: tool({
      description:
        'Make a website for a business that has none ("I need a website"). It uses the business profile and what they told you. Before the first one, when you don’t know what they sell or what it costs, ask that in one short question, and send create_website_photo_link so they can add photos; then call this. ' +
        'Prices, hours and claims are left off unless they said them. When they have a website already, ask whether they want a new one made from it (bring_in_old_website) or keep it and have it changed where it is (connect_website).',
      inputSchema: z.object({ they_said: theySaid, start_over: z.boolean().optional().describe('Write the whole website again, when they ask for that') }),
      execute: async ({ they_said, start_over }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const have = await getSite(db, workspaceId)
        if (have?.draft && !start_over) return { success: false, error: 'They have a website already. Use change_my_website, or start_over when they ask for a new one.' }
        const kept = await keep(they_said)
        if (!kept.ok) return { success: false, error: kept.error }
        const out = await startWork(db, { workspaceId, userId, ownerUserId: await owner(), again: true })
        return out.ok ? { success: true, message: `Their website is being written. ${writing}` } : { success: false, error: out.error }
      },
    }),
    bring_in_old_website: tool({
      description:
        'Read the website a business already has, to make a new one from it. Give the address as they said it. It only looks: nothing changes there. Reading takes a few minutes; they’re told when it’s done. Then show them what was found (get_my_website) and let them take things out. Never for somebody else’s website: a new one can only be made from their own.',
      inputSchema: z.object({ address: z.string().min(3).max(300) }),
      execute: async ({ address }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const who = { workspaceId, userId, ownerUserId: await owner(), how: 'chat' as const }
        const seen = await actOnOld(db, who, { do: 'look', url: address })
        if (!seen.ok) return { success: false, error: seen.error }
        if (seen.old?.state !== 'looked') return { success: false, error: seen.old?.state === 'down' ? 'That website isn’t answering. It’s tried again every hour, and they’re told when it’s back. Or start without it: make_my_website.' : 'That website keeps out visitors that aren’t people. They can send its pages as files on the Website page, or start without it: make_my_website.' }
        const { pages, posts, madeWith } = seen.old.look
        const out = await actOnOld(db, who, { do: 'read' })
        return out.ok ? { success: true, pages, blog_posts: posts, made_with: madeWith, message: 'It’s being read. They’re told here (and by text when away) when it’s done, with a link to take out what they don’t want.' } : { success: false, error: out.error }
      },
    }),
    choose_from_old_website: tool({
      description: 'Take something out of what comes over from their old website, put it back, or pick the right one of two answers that didn’t match, as they tell you. Ids are in get_my_website.',
      inputSchema: z.object({
        take_out: z.array(z.string().max(60)).max(60).describe('Ids of items or photos that stay behind'),
        put_back: z.array(z.string().max(60)).max(60),
        answers: z.array(z.object({ question: z.string().max(60), option: z.number().int().min(0).max(5) })).max(12),
      }),
      execute: async ({ take_out, put_back, answers }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const who = { workspaceId, userId, ownerUserId: await owner(), how: 'chat' as const }
        const ticks = [...take_out.map((id) => ({ id, on: false })), ...put_back.map((id) => ({ id, on: true }))]
        for (const { id, on } of ticks) {
          const out = await actOnOld(db, who, { do: 'tick', item: id, photo: id, on })
          if (!out.ok) return { success: false, error: out.error }
        }
        for (const a of answers) {
          const out = await actOnOld(db, who, { do: 'answer', question: a.question, pick: a.option })
          if (!out.ok) return { success: false, error: `There’s no such question: ${a.question}.` }
        }
        const site = await getSite(db, workspaceId)
        const old = site && (await readOldView(db, site))
        return old ? { success: true, old_website: oldForModel(old) } : { success: false, error: 'There’s no old website being brought in.' }
      },
    }),
    make_website_from_old: tool({
      description: 'Make the new website from what has a tick, when they say yes to that. Their old website stays as it is. The new one goes online only on their own yes, after they show the old one is theirs on the Website page.',
      inputSchema: z.object({}),
      execute: async () => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const out = await actOnOld(db, { workspaceId, userId, ownerUserId: await owner(), how: 'chat' }, { do: 'make' })
        return out.ok ? { success: true, message: `Their new website is being written. ${writing}` } : { success: false, error: out.error }
      },
    }),
    change_my_website: tool({
      description: 'Change the website you made for them, in their words ("put a line on top that we’re closed on January 1", "peonies are 60 now"). One change at a time. Nothing changes online until they say yes.',
      inputSchema: z.object({ request: z.string().min(1).max(SITE_LIMITS.toldChars).describe('What should change, as they asked it'), they_said: theySaid }),
      execute: async ({ request, they_said }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        if (!(await getSite(db, workspaceId))?.draft) return { success: false, error: 'They have no website from you yet. make_my_website writes one.' }
        const kept = await keep(they_said)
        if (!kept.ok) return { success: false, error: kept.error }
        const out = await startWork(db, { workspaceId, userId, ownerUserId: await owner(), request })
        return out.ok ? { success: true, message: `The change is being written. ${writing}` } : { success: false, error: out.error }
      },
    }),
    use_own_website_address: tool({
      description:
        'Put the website you made for them at an address they already own ("can I use fernhill.com?"), or look again whether it works yet. The address stays where they bought it, and their email with it. It gives the lines they change there: say where, and give each line on a line of its own. You can’t change them yourself. Offer to write the email when somebody else looks after it. For one they don’t have yet, find_website_address.',
      inputSchema: z.object({ address: z.string().min(3).max(300) }),
      execute: async ({ address }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const site = await getSite(db, workspaceId)
        if (!site) return { success: false, error: 'They have no website from you yet. make_my_website writes one.' }
        const out = await connectOwn(db, site, { address, userId })
        if (!out.ok) return { success: false, error: out.error }
        const d = await readDomainView(db, site)
        return d ? { success: true, ...addressForModel(d) } : { success: false, error: 'That changed just now. Try again.' }
      },
    }),
    find_website_address: tool({
      description:
        'Web addresses they can buy for the website you made ("can I get fernhill.com?"): which are free, the price of the first year and of every year after. Leave name empty to start from the business’s name. Always say both prices. You can’t buy one, and neither can a text or a yes to you: they open the link, look it over and press Buy there. Send that link for the one they pick.',
      inputSchema: z.object({ name: z.string().max(253).describe('The name or address they asked for, or empty') }),
      execute: async ({ name }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        if ((await getSite(db, workspaceId))?.status !== 'online') return { success: false, error: 'Their website has to be online first. Then it can get its own address.' }
        const have = await heldOf(db, workspaceId)
        if (have) return { success: false, error: `They bought ${have.name} already.` }
        const out = await findNames(db, workspaceId, name.trim() || null)
        if (!out.ok) return { success: false, error: out.error }
        const { asked, names } = out.value
        return {
          success: true,
          ...(asked && asked.state !== 'free' ? { asked_for: asked.name, that_one_is: asked.state === 'taken' ? 'taken. If they registered it themselves, use_own_website_address connects it' : `sold at a special price, which isn’t offered here. They can buy it at ${SELLER} and connect it` } : {}),
          free: names.map((f) => ({ address: f.name, first_year: money(f.first), each_year_after: money(f.renew), ...(f.pick ? { your_pick: true } : {}), ...(f.steep ? { note: f.note } : {}), page_with_the_button: buyLink(workspaceId, f.name) })),
          message: 'Nothing is bought or kept for them. Only the Buy button on that page buys, after they sign in.',
        }
      },
    }),
    stop_renewing_website_address: tool({
      description: 'Let the web address they bought here run out: "don’t renew it". First say what that means, from get_my_website: the day it stops, and that links, cards and email with it stop too. Call this only after they say yes to that. It can’t turn renewal on or pay for anything: they do that on the Website page.',
      inputSchema: z.object({ address: z.string().min(3).max(253) }),
      execute: async ({ address }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const have = await heldOf(db, workspaceId)
        if (!have || have.name !== address.trim().toLowerCase().replace(/^www\./, '')) return { success: false, error: have ? `The address they bought here is ${have.name}.` : 'They bought no address here.' }
        const out = await actOnHeld(db, have, userId, { do: 'renewal', on: false })
        return out.ok ? { success: true, message: `${have.name} isn’t renewed any more. It works until ${dayOf(have.expiresAt, true)}. They can turn renewal on again until then, on the Website page.` } : { success: false, error: out.error }
      },
    }),
    restore_my_website: tool({
      description: 'Bring back an earlier version of the website you made for them (its number is in get_my_website): all of it, or just the front page. Ask which when they didn’t say. They’re asked for a yes before it goes online.',
      inputSchema: z.object({ version: z.number().int().min(1), front_page_only: z.boolean() }),
      execute: async ({ version, front_page_only }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const out = await restoreAsDraft(db, workspaceId, { number: version, frontOnly: front_page_only })
        return out.ok ? { success: true, message: 'It’s ready for them to look at, and they’re being asked for a yes. Nothing has changed online yet.' } : { success: false, error: out.error }
      },
    }),
    change_website_booking: tool({
      description:
        'Let people book a time on the website you made for them ("can people book on my site?"), stop that, or change which things they can book. It adds a Book page with their free times and a button on every page. What can be booked are their booking links (ids in get_my_website, at most five, in the order given): create_booking_link makes another, update_booking_link changes its length, place, hours or questions, and that needs no change here. Leave links empty to use the ones they have; with none, the first is made from their business profile.',
      inputSchema: z.object({
        on: z.boolean(),
        links: z.array(z.string().uuid()).max(SITE_LIMITS.bookable).describe('Every thing people can book, in order. Empty: as it is, or what they have'),
        button: z.string().max(30).optional().describe('The words on the button, when they ask for other ones. “Book a time” otherwise'),
      }),
      execute: async ({ on, links, button }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const site = await getSite(db, workspaceId)
        if (!site?.draft) return { success: false, error: 'They have no website from you yet. make_my_website writes one.' }
        const out = await changeBooking(db, site, { links: on ? (links.length ? links : undefined) : null, ...(button ? { button } : {}) }, { userId })
        if (!out.ok) return { success: false, error: out.error }
        if (out.site.draftHash === site.draftHash && !out.online) return { success: true, message: 'It was like that already. Nothing changed.' }
        return { success: true, message: `It’s ready to look at. Nothing has changed online yet: they’re being asked for a yes, so don’t ask that yourself.${out.site.stop ? ` It can’t go online as it is: ${out.site.stop.text}` : ''}` }
      },
    }),
    create_website_photo_link: tool({
      description: `A private link where they look at the website you’re making and add photos from their phone. Photos sent by text aren’t kept, so send this. It works for 7 days and can’t put anything online.`,
      inputSchema: z.object({ they_said: theySaid }),
      execute: async ({ they_said }) => {
        if (opts.unattended) return unattended
        const no = await mayChange()
        if (no) return { success: false, error: no }
        const kept = await keep(they_said)
        if (!kept.ok) return { success: false, error: kept.error }
        const site = await ensureSite(db, { workspaceId, ownerUserId: await owner(), name: (await businessOf(db, workspaceId, [])).name })
        return { success: true, link: await siteLink(db, site, userId), message: 'Send them this link and nobody else: whoever has it can see the draft and add photos.' }
      },
    }),
  }
}
