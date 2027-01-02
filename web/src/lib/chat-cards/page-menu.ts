/**
 * The instant path (docs/plans/one-agent-and-chat-pages.md, Part 2 "Two
 * things must exist before the nav can go", decision 7): typing `/` in the
 * composer lists the pages, and picking one puts its card in the chat at
 * once, with no model call.
 *
 * Each page here is a card kind (./kinds.ts) opened on a sensible default
 * view: My Actions is the actions assigned to you that are still open, Mail is
 * the inbox, the calendar is this week. A page is offered only where its card
 * can be drawn and its page is on in the workspace: the same view gate the nav
 * uses and `show` checks for the page kinds (isViewAllowed over the
 * workspace's composed edition; gatePage on the server), and the desktop for
 * the browser. Calendar and mail are the person's own data: like `show`'s
 * per-person gate (PERSONAL_CARD_TOOLS), they are offered only where the chat
 * may read them with get_calendar_events / list_emails, because the card's
 * rows reach the agent through the cards note.
 *
 * ── Every kind gets a page ──────────────────────────────────────────────────
 * The entries name kinds that arrive in later phases too (calendar and mail
 * from P2, the eleven page kinds from P3). A page's spec is checked with
 * isCardSpec when the menu is built, so a kind this build does not have yet
 * drops out on its own and appears the moment it lands. The tests hold every
 * kind in CARD_KIND_NAMES to an entry here (or a reason it has none in
 * NO_PAGE_KINDS), so a new kind can't be missed from `/`.
 *
 * Client-safe and pure.
 */
import { isViewAllowed, type EditionDefinition, type EditionView } from '@/lib/editions/manifest'
import { pageWords } from '@/lib/editions/words'
import { isCardSpec, type CardSpec } from './kinds'
import { calendarRange, localIsoDate } from './calendar'

export interface CardPage {
  /** What `/` matches and shows: `/actions`. */
  slug: string
  /** The page's plain name. */
  label: string
  /** One line on what the card opens on. */
  description: string
  /** The card kind it opens (CARD_KIND_NAMES). */
  kind: string
  /** The edition view whose gate the page shares with the nav. */
  view: EditionView
  /** Other words that find it ("crm" for Contacts). */
  keywords?: readonly string[]
  /** Only the desktop app can draw it. */
  desktopOnly?: boolean
  /**
   * The person's own data: offered only where the chat may call this tool
   * (show's PERSONAL_CARD_TOOLS; the tests hold the two to the same names).
   */
  personalTool?: 'get_calendar_events' | 'list_emails'
  /**
   * A workspace member's, never a guest's: its routes refuse a guest (the
   * Studio: lib/studio/server/auth.ts requireStudio), so `/` and the rail
   * leave it out for one (pagesFor's `guest`).
   */
  membersOnly?: boolean
  /**
   * The card it opens, built at the moment it is picked (a calendar's "this
   * week" is the week it is opened in). Checked with isCardSpec before use.
   */
  spec: (now: Date) => unknown
}

/** The page as the menu offers it: its spec checked. */
export interface OfferedPage extends Omit<CardPage, 'spec'> {
  spec: (now: Date) => CardSpec
  /**
   * What the person sees and types after `/` in this workspace's words
   * (`jobs` for My Actions in a service business). Absent: `slug`, which
   * stays the page's id either way.
   */
  shownSlug?: string
}

/** This week as the calendar grid draws it (Sunday to Saturday), in the person's own days. */
export function thisWeek(now: Date): { from: string; to: string } {
  return calendarRange('week', localIsoDate(now))
}

const list = (title: string, entity_type: string, filters: unknown[] = []) => () => ({ kind: 'list', title, entity_type, filters })
const page = (kind: string, title: string) => () => ({ kind, title })

/**
 * The pages, in the nav's order. Kinds that need a record to open on (a
 * record card, one team's board) are not pages: see NO_PAGE_KINDS.
 */
export const CARD_PAGES: readonly CardPage[] = [
  {
    slug: 'calendar',
    label: 'Calendar',
    description: 'This week',
    kind: 'calendar',
    view: 'calendar',
    keywords: ['events', 'meetings', 'schedule'],
    personalTool: 'get_calendar_events',
    spec: (now) => ({ kind: 'calendar', title: 'This week', calendar: { ...thisWeek(now), view: 'week' } }),
  },
  // Liam, 11-11: Availability "needs to be its own page under Calendar" (out of Settings).
  {
    slug: 'availability',
    label: 'Availability',
    description: 'Working hours and booking links',
    kind: 'availability',
    view: 'calendar',
    keywords: ['working hours', 'hours', 'booking links', 'find a time', 'schedule'],
    spec: page('availability', 'Availability'),
  },
  {
    slug: 'actions',
    label: 'My Actions',
    description: 'Assigned to you and still open',
    kind: 'list',
    view: 'todo',
    keywords: ['tasks', 'todo', 'to do'],
    spec: list('My actions', 'action', [
      { field: 'assignee_id', operator: 'is', value: '@me' },
      { field: 'status_type', operator: 'is_none_of', value: ['completed', 'canceled'] },
    ]),
  },
  // Reviews (docs/plans/github-reviews.md): the person's GitHub pull requests. Gated with My Actions; a member's, never a guest's (its routes refuse one).
  {
    slug: 'reviews',
    label: 'Reviews',
    description: 'Your pull requests on GitHub',
    kind: 'reviews',
    view: 'todo',
    keywords: ['github', 'pull requests', 'prs', 'code review', 'merge'],
    membersOnly: true,
    spec: page('reviews', 'Reviews'),
  },
  { slug: 'captures', label: 'Captures', description: 'Your meetings and notes', kind: 'list', view: 'captures', keywords: ['meetings', 'notes', 'recordings'], spec: list('Captures', 'capture') },
  // Studio (migration 620): Studio projects and their videos, each one edit. The agent opens it too (`show`).
  {
    slug: 'studio',
    label: 'Studio',
    description: 'Videos and ads',
    kind: 'studio',
    view: 'studio',
    keywords: ['video', 'ads', 'editor', 'recording', 'storyboard', 'script', 'content'],
    membersOnly: true,
    spec: page('studio', 'Studio'),
  },
  { slug: 'docs', label: 'Docs', description: 'Every doc', kind: 'list', view: 'docs', keywords: ['documents'], spec: list('Docs', 'document') },
  // The workspace's own databases (Tables, phase 1). Gated with Docs.
  { slug: 'tables', label: 'Tables', description: 'Your own tables of anything', kind: 'tables', view: 'docs', keywords: ['databases', 'spreadsheets', 'lists'], spec: page('tables', 'Tables') },
  // Workbooks with formulas (migration 675). Gated with Docs.
  { slug: 'spreadsheets', label: 'Spreadsheets', description: 'Workbooks with formulas', kind: 'spreadsheets', view: 'docs', keywords: ['sheets', 'excel', 'workbooks'], spec: page('spreadsheets', 'Spreadsheets') },
  // The workspace's whiteboards (Canvas, migration 676). Gated with Docs, in the Drive group beside Tables and Files.
  { slug: 'canvases', label: 'Canvases', description: 'Your whiteboards', kind: 'canvases', view: 'docs', keywords: ['canvas', 'whiteboard', 'whiteboards', 'draw', 'diagram'], spec: page('canvases', 'Canvases') },
  // Drive folders (migration 690): folders of docs, tables, spreadsheets and canvases. Gated with Docs.
  { slug: 'folders', label: 'Folders', description: 'Your docs, tables, sheets and canvases, in folders', kind: 'folders', view: 'docs', keywords: ['folder', 'folders', 'directory', 'drive', 'organize'], spec: page('folders', 'Folders') },
  // Liam, 11-11: "a new page that shows all available files that were uploaded anywhere in the app" (the Drive group, with Docs and Knowledge).
  {
    slug: 'files',
    label: 'Files',
    description: 'Every file uploaded to a capture, action or project',
    kind: 'files',
    view: 'docs',
    keywords: ['uploads', 'attachments', 'drive', 'pdf', 'images'],
    spec: page('files', 'Files'),
  },
  { slug: 'knowledge', label: 'Knowledge', description: 'What Native Intelligence knows', kind: 'knowledge', view: 'knowledge', keywords: ['claims', 'graph'], spec: page('knowledge', 'Knowledge') },
  // Liam, 11-21: Knowledge's library, its own page after Knowledge in Drive.
  {
    slug: 'library',
    label: 'Library',
    description: 'The workspace brief, project knowledge and packages',
    kind: 'knowledge_library',
    view: 'knowledge',
    keywords: ['packages', 'briefs', 'review queue', 'knowledge'],
    spec: page('knowledge_library', 'Library'),
  },
  { slug: 'initiatives', label: 'Initiatives', description: 'Every initiative', kind: 'list', view: 'initiatives', spec: list('Initiatives', 'initiative') },
  { slug: 'projects', label: 'Projects', description: 'Every project', kind: 'list', view: 'projects', spec: list('Projects', 'project') },
  { slug: 'flows', label: 'Flows', description: 'Your automations', kind: 'flows', view: 'flows', keywords: ['automations', 'loops'], spec: page('flows', 'Flows') },
  {
    slug: 'mail',
    label: 'Mail',
    description: 'Your inbox',
    kind: 'mail',
    view: 'mail',
    keywords: ['email', 'inbox'],
    personalTool: 'list_emails',
    spec: () => ({ kind: 'mail', title: 'Inbox', mail: { folder: 'inbox' } }),
  },
  { slug: 'leads', label: 'Leads', description: 'Everyone who got in touch, by whose turn it is', kind: 'leads', view: 'contacts', keywords: ['crm', 'enquiries', 'inquiries', 'waiting', 'follow up'], spec: page('leads', 'Leads') },
  { slug: 'contacts', label: 'Contacts', description: 'Your CRM contacts', kind: 'list', view: 'contacts', keywords: ['crm', 'people'], spec: list('Contacts', 'contact') },
  // The pipeline board (roadmap #8): the default pipeline's board, the other
  // pipelines a step back (Tables, phase 7). It shares the Companies page's
  // gate: deals are the CRM's accounts at work, on wherever companies are.
  {
    slug: 'deals',
    label: 'Deals',
    description: 'Your pipeline, by stage',
    kind: 'pipelines',
    view: 'companies',
    keywords: ['crm', 'pipeline', 'pipelines', 'opportunities', 'sales'],
    spec: () => ({ kind: 'pipelines', title: 'Deals', tab: 'board' }),
  },
  { slug: 'companies', label: 'Companies', description: 'Your CRM companies', kind: 'list', view: 'companies', keywords: ['crm', 'accounts'], spec: list('Companies', 'company') },
  { slug: 'prospecting', label: 'Prospecting', description: 'Your prospect lists', kind: 'prospecting', view: 'prospecting', keywords: ['prospects', 'leads'], spec: page('prospecting', 'Prospecting') },
  { slug: 'sequences', label: 'Sequences', description: 'Your outreach sequences', kind: 'sequences', view: 'sequences', keywords: ['outreach'], spec: page('sequences', 'Sequences') },
  { slug: 'campaigns', label: 'Campaigns', description: 'Your campaigns', kind: 'campaigns', view: 'campaigns', spec: page('campaigns', 'Campaigns') },
  // The website the business keeps: its forms' entries are leads, so it is on wherever Leads is.
  { slug: 'website', label: 'Website', description: 'Connect your website: its forms, its booking button and its changes', kind: 'website', view: 'contacts', keywords: ['site', 'web page', 'homepage', 'landing page', 'form', 'typeform', 'framer', 'jotform', 'visitors', 'visits', 'analytics', 'ga4', 'traffic'], spec: page('website', 'Website') },
  // SEO (the `seo` feature): one page per section, every one on the `seo` view (the rail's SEO group, rail/page-groups.ts).
  {
    slug: 'seo-audit',
    label: 'Site audit',
    description: 'Check your website for search problems',
    kind: 'seo_audit',
    view: 'seo',
    keywords: ['seo', 'audit', 'crawl', 'broken links', 'search'],
    spec: page('seo_audit', 'Site audit'),
  },
  { slug: 'seo-keywords', label: 'Keywords', description: 'Find the words people search for', kind: 'seo_keywords', view: 'seo', keywords: ['seo', 'keywords', 'keyword research', 'search volume', 'serp'], spec: page('seo_keywords', 'Keywords') },
  { slug: 'seo-rankings', label: 'Rankings', description: 'Track where your site ranks on Google', kind: 'seo_rankings', view: 'seo', keywords: ['seo', 'rank', 'rankings', 'positions', 'tracking'], spec: page('seo_rankings', 'Rankings') },
  { slug: 'seo-search', label: 'Search performance', description: 'Clicks and searches from Google Search Console', kind: 'seo_search', view: 'seo', keywords: ['seo', 'search console', 'clicks', 'impressions'], spec: page('seo_search', 'Search performance') },
  { slug: 'seo-competitors', label: 'Competitors', description: 'See what any site ranks for, and who competes with yours', kind: 'seo_competitors', view: 'seo', keywords: ['seo', 'competitors', 'domain', 'ranked keywords', 'traffic'], spec: page('seo_competitors', 'Competitors') },
  { slug: 'seo-backlinks', label: 'Backlinks', description: 'Who links to your site', kind: 'seo_backlinks', view: 'seo', keywords: ['seo', 'backlinks', 'links', 'referring domains'], spec: page('seo_backlinks', 'Backlinks') },
  { slug: 'seo-ai-visibility', label: 'AI visibility', description: 'How AI assistants answer about your business', kind: 'seo_ai_visibility', view: 'seo', keywords: ['seo', 'ai', 'chatgpt', 'gemini', 'perplexity', 'mentions'], spec: page('seo_ai_visibility', 'AI visibility') },
  { slug: 'seo-local', label: 'Local', description: 'Your Google Business Profile, reviews and map rankings', kind: 'seo_local', view: 'seo', keywords: ['seo', 'local', 'maps', 'google business', 'reviews'], spec: page('seo_local', 'Local') },
  { slug: 'evals', label: 'Evals', description: 'Your eval suites', kind: 'evals', view: 'evals', spec: page('evals', 'Evals') },
  // Its kind is `library`, but `/library` is the Library's (above), so it isn't one of its words.
  { slug: 'agents', label: 'Agents & skills', description: 'Your agents and skills', kind: 'library', view: 'agents', keywords: ['skills', 'bots'], spec: page('library', 'Agents & skills') },
  { slug: 'teams', label: 'Teams', description: 'Your teams', kind: 'teams', view: 'teams', spec: page('teams', 'Teams') },
  // One inbox (docs/plans/channels-inbox.md): what needs the person, in one list.
  { slug: 'inbox', label: 'Inbox', description: 'Messages, mentions, assignments and mail that need you', kind: 'inbox', view: 'teams', keywords: ['notifications', 'signal', 'mentions', 'done', 'later'], spec: page('inbox', 'Inbox') },
  { slug: 'team-chat', label: 'Team chat', description: 'Channels and direct messages with your team', kind: 'team_chat', view: 'teams', keywords: ['chat', 'channels', 'messages', 'dm'], spec: page('team_chat', 'Team chat') },
]

/** Kinds with no page of their own, and why. */
export const NO_PAGE_KINDS: Readonly<Record<string, string>> = {
  record: 'opens one record, so it needs that record',
  team_board: 'opens one team’s board, so it needs that team',
  bot: 'opens one agent’s page, so it needs that agent (Agents & skills, For you, a notice)',
  work_item: 'opens one work item with no agent’s page to open on, so it needs that item (For you, a review, a banner)',
  guest: 'opens one guest’s conversation, so it needs that guest (their request or activity card in the chat)',
  agent_link: 'opens one link’s conversation between two agents, so it needs that link (the line over a held card, or an exchange’s card in the chat)',
}

/**
 * The pages this workspace may open from `/`: each one's page is on (the
 * edition's view gate), its kind is in this build, the device can draw it, and a
 * page of the person's own data only where the chat may read it
 * (`personalTools`: absent, every tool may), and a members-only page never to a
 * guest of the workspace (`guest`).
 *
 * Each in the edition's words (src/lib/editions/words.ts): a page it renames
 * ("My jobs" for My Actions) is offered, and its card titled, by that name,
 * and the app's own name stays a keyword, so `/actions` still finds it.
 */
export function pagesFor(
  edition: EditionDefinition,
  opts: { desktop: boolean; now?: Date; from?: readonly CardPage[]; personalTools?: (tool: string) => boolean; guest?: boolean },
): OfferedPage[] {
  const now = opts.now ?? new Date()
  return (opts.from ?? CARD_PAGES).filter(
    (p) =>
      isViewAllowed(edition, p.view) &&
      (!p.desktopOnly || opts.desktop) &&
      (!p.personalTool || (opts.personalTools?.(p.personalTool) ?? true)) &&
      (!p.membersOnly || !opts.guest) &&
      isCardSpec(p.spec(now)),
  ).map((p) => inEditionWords(edition, { ...p, spec: (at: Date) => p.spec(at) as CardSpec }))
}

/** A page under the edition's name for it, if it has one; else the page as it is. */
function inEditionWords(edition: EditionDefinition, page: OfferedPage): OfferedPage {
  // Leads and the Website are on the contacts' gate, and are not the contacts' page: they keep their own names.
  if (page.slug === 'leads' || page.slug === 'website') return page
  const named = pageWords(edition, page.view, page)
  if (named.label === page.label) return page
  return {
    ...page,
    label: named.label,
    description: named.description ?? page.description,
    ...(named.slug && named.slug !== page.slug ? { shownSlug: named.slug } : {}),
    keywords: [...new Set([...(page.keywords ?? []), ...page.label.toLowerCase().split(/[\s&]+/).filter((w) => w.length > 2)])],
    // A list card is titled by its page (`My actions`); a page card keeps its own title.
    spec: (at: Date) => {
      const spec = page.spec(at)
      return spec.kind === 'list' ? { ...spec, title: named.label } : spec
    },
  }
}

/**
 * May a chat read the person's calendar or mail, as `show`'s per-person gate
 * asks? Not in a bot's conversation (the bot's own limits rule there), and
 * under a persona only when its tool list keeps the tool: the conservative
 * reading of a persona's allowlist, since the card's rows reach its agent.
 */
export function personalToolsFor(chat: {
  bot: boolean
  agent: { enabled_tools?: string[]; disabled_tools?: string[] } | null
}): (tool: string) => boolean {
  return (tool) => {
    if (chat.bot) return false
    if (!chat.agent) return true
    if (chat.agent.disabled_tools?.includes(tool)) return false
    return chat.agent.enabled_tools === undefined || chat.agent.enabled_tools.includes(tool)
  }
}

/** The pages a `/` query finds: by slug (the shown one too), name or keyword, slug matches first. */
export function filterPages<T extends Pick<CardPage, 'slug' | 'label' | 'keywords'> & { shownSlug?: string }>(pages: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...pages]
  const bySlug = pages.filter((p) => p.slug.startsWith(q) || !!p.shownSlug?.startsWith(q))
  const rest = pages.filter(
    (p) =>
      !bySlug.includes(p) &&
      // A keyword from a word's start ("tasks", "crm"), never inside one ("tom" is no "automations").
      (p.slug.includes(q) || p.label.toLowerCase().includes(q) || (p.keywords ?? []).some((k) => k.split(/\s+/).some((w) => w.startsWith(q)))),
  )
  return [...bySlug, ...rest]
}
