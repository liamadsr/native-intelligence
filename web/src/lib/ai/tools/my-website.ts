import { tool } from 'ai'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { businessOwnerUserId } from '@/lib/customers/store'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { plainWords } from '@/lib/sites/check-facts'
import { siteUrl } from '@/lib/sites/hosting'
import { siteLink } from '@/lib/sites/links'
import { restoreAsDraft, startWork } from '@/lib/sites/make'
import { addTold, businessOf, ensureSite, getSite, isMaking, listVersions } from '@/lib/sites/store'
import { SITE_LIMITS } from '@/lib/sites/types'

/**
 * The website we make and host for the business (src/lib/sites, migration
 * 755). ./website.ts is the other kind: a site they have somewhere else.
 *
 *   get_my_website        where it stands, its versions, its address
 *   make_my_website       writes the first version
 *   change_my_website     writes one change
 *   restore_my_website    an earlier version, or its front page, as the change
 *   create_website_photo_link  a page to look at it and add photos, no sign-in
 *
 * None of them puts anything online: the server asks the owner itself, once
 * per version (src/lib/sites/approval.ts). A price or a time is on the page
 * only when the owner said it, so their words are checked against what they
 * really wrote (`personWords`, from the verified turn, never from a model).
 */
export const MY_WEBSITE_TOOL_NAMES = ['get_my_website', 'make_my_website', 'change_my_website', 'restore_my_website', 'create_website_photo_link'] as const
/** The ones that only prepare: the card about putting it online is their hold, so a text turn doesn't hold them a second time. */
export const MY_WEBSITE_PREPARE_TOOLS: ReadonlySet<string> = new Set(['make_my_website', 'change_my_website', 'restore_my_website', 'create_website_photo_link'])

/** The quotes the person didn't write. Pure. */
export function notTheirWords(quotes: readonly string[], personWords: readonly string[]): string[] {
  const said = plainWords(personWords.join('\n'))
  return quotes.filter((q) => q.trim() && !said.includes(plainWords(q)))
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
        if (!site) return { success: true, website: null, message: 'They have no website from you yet. make_my_website writes one.' }
        const versions = await listVersions(db, site.id, 10)
        return {
          success: true,
          status: site.status,
          online_at: site.status === 'online' ? siteUrl(site.address) : null,
          being_written: isMaking(site),
          last_ask_failed: site.making?.error ?? null,
          waiting_for_their_yes: site.liveVersionId ? (site.change?.title ?? null) : site.draft ? 'the first version' : null,
          pages: wrapUntrusted((site.draft?.pages ?? []).map((p) => p.title).join(', ') || null, 'WORKSPACE'),
          photos_page: 'create_website_photo_link',
          versions: versions.map((v) => ({ number: v.number, title: v.title, online: v.id === site.liveVersionId, last_online: v.onlineAt })),
        }
      },
    }),
    make_my_website: tool({
      description:
        'Make a website for a business that has none ("I need a website"). It uses the business profile and what they told you. Before the first one, when you don’t know what they sell or what it costs, ask that in one short question, and send create_website_photo_link so they can add photos; then call this. ' +
        'Prices, hours and claims are left off unless they said them. For a site they already have somewhere else, use connect_website instead.',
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
