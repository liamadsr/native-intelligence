/**
 * Every other page as a card (docs/plans/one-agent-and-chat-pages.md, Part 1
 * "Every page as a card", phase P3): the team boards, sequences, prospecting,
 * flows, evals, campaigns, knowledge and its library, agents & skills, teams
 * and the browser; and (P5) a bot's page and a work item with no bot's page to open
 * on, and (guest access) a guest's conversation, and (agent links) a linked
 * person's agent's conversation with theirs, which only the person opens.
 *
 * These pages are not one filtered list the way a `list` card is. Each is its
 * own page with places inside it: the sequences list and one sequence, the
 * prospect lists and one list's entries, an eval suite and its cases. So a
 * page card says only which page, where in it to open (`target`) and, for a
 * page with sub-views, which one (`tab`). The team board is the one that
 * takes filters too: it is a list of actions, scoped to one team.
 *
 * What the person does inside a page card (opening a sequence, switching a
 * suite's tab, filtering the list they are on) is kept with the card, and the
 * agent hears about it through the same cards note and read_card as a list
 * card (./context.ts, ./page-server.ts).
 *
 * One entry per kind in PAGE_KINDS below; the server half is
 * ./page-server.ts and the client half src/components/chat-cards/pages/.
 *
 * Client-safe: no server imports.
 */
import type { EditionView } from '@/lib/editions/manifest'
import type { ViewEntityType } from '@/lib/views/types'
import type { CardFilter, CardQuery } from './kinds'

export const PAGE_KIND_NAMES = [
  'team_board',
  'sequences',
  'prospecting',
  'flows',
  'evals',
  'campaigns',
  'tables',
  'spreadsheets',
  'pipelines',
  'canvases',
  'folders',
  'knowledge',
  'knowledge_library',
  'library',
  'teams',
  'team_chat',
  'inbox',
  'availability',
  'files',
  'reviews',
  'leads',
  'website',
  'studio',
  'seo_audit',
  'seo_keywords',
  'seo_rankings',
  'seo_search',
  'seo_competitors',
  'seo_backlinks',
  'seo_ai_visibility',
  'seo_local',
  'bot',
  'work_item',
  'guest',
  'agent_link',
] as const
export type PageKind = (typeof PAGE_KIND_NAMES)[number]

/** The places inside a page a card can open on, or the person can open. */
export const PAGE_PLACE_TYPES = [
  'team',
  'sequence',
  'prospect_list',
  'eval_suite',
  'eval_case',
  'eval_run',
  'package',
  'agent',
  'skill',
  'bot',
  'work_item',
  'guest',
  'guest_message',
  'agent_link',
  'agent_link_exchange',
  'team_chat_channel',
  'team_chat_message',
  // A chat from the business's website (766), or `all`: every one of them.
  'website_chat',
  // One visit to the business's website (768), on the Website page.
  'website_visit',
  'data_table',
  'data_row',
  'spreadsheet',
  'canvas',
  'drive_folder',
  'studio_project',
  'studio_video',
  'seo_audit',
  'seo_rank_tracker',
  'seo_ai_tracker',
  'seo_local_business',
  // One pull request on the Reviews page (`owner/name#12`): a GitHub notice opens it there.
  'github_pr',
] as const
export type PagePlaceType = (typeof PAGE_PLACE_TYPES)[number]

/** One place inside a page: a team, a sequence, a prospect list… */
export interface PagePlace {
  type: PagePlaceType
  id: string
  /** Its name, for the card and the note. */
  label?: string
  /** The place it is inside, by id: a row's table. */
  in?: string
}

/** What a page card shows. */
export interface PageCardSpec {
  kind: PageKind
  title: string
  /** The one thing it opens on. Absent: the page's top level. */
  target?: PagePlace
  /** A sub-view of the page (see each kind's `tabs`). Absent: its default. */
  tab?: string
  /** team_board only: the board's actions, filtered (all must match). */
  filters?: CardFilter[]
}

export interface PageKindDef {
  /** The page's name, as the card's header and pill say it. */
  label: string
  /** What the card's rows are, plural, at the page's top level ("sequences"). */
  rows: string
  /**
   * The edition view whose gate the page shares (isViewAllowed). Absent: the
   * page is never gated (a bot's page is the person's own teammate's).
   */
  view?: EditionView
  /** What `target` may name, and whether the page needs one. */
  target?: { types: readonly PagePlaceType[]; required?: boolean }
  /** Its sub-views, the first being the default. */
  tabs?: readonly string[]
  /**
   * The views-system list the page draws at its top level, if any: what
   * read_card re-runs (with the person's filters) and the note diffs.
   */
  rootEntity?: ViewEntityType
  /**
   * A views list the page draws at its top level whose rows the SERVER still
   * reads the page's own way (docs/plans/views-everywhere.md): Canvases,
   * Spreadsheets and Tables. The card's list reports what it shows and keeps
   * the header's search, as a `rootEntity` list does, but `show` and
   * read_card never re-run it: they read as the service role, where RLS
   * doesn't hide another member's private canvas, table or workbook, so they
   * keep the page's fenced reads (page-server.ts readPageRows).
   */
  drawsEntity?: ViewEntityType
  /** The list drawn inside a place, by `type:tab` first, then `type`. */
  placeEntity?: Partial<Record<string, ViewEntityType>>
  /** Only the desktop app can draw it. */
  desktopOnly?: boolean
  /**
   * Only the person opens it (a click on a bot, a work item): `show` doesn't
   * offer it (SHOW_PAGE_KIND_NAMES), and read_card says where to look instead.
   */
  personOnly?: boolean
}

/**
 * The kinds. Each `view` is the nav's own gate for that page (the rail's
 * visibleNavItems reads the same composed edition surface), so a page that is
 * off in a workspace is off as a card too.
 */
export const PAGE_KINDS: Record<PageKind, PageKindDef> = {
  team_board: {
    label: 'Team board',
    rows: 'actions',
    view: 'team-actions',
    target: { types: ['team'], required: true },
    placeEntity: { team: 'action' },
  },
  sequences: {
    label: 'Sequences',
    rows: 'sequences',
    view: 'sequences',
    target: { types: ['sequence'] },
    rootEntity: 'sequence',
  },
  prospecting: {
    label: 'Prospecting',
    rows: 'prospect lists',
    view: 'prospecting',
    target: { types: ['prospect_list'] },
    rootEntity: 'prospect_list',
    placeEntity: { prospect_list: 'prospect_list_entry' },
  },
  flows: {
    label: 'Flows',
    rows: 'flows',
    view: 'flows',
    rootEntity: 'flow',
  },
  evals: {
    label: 'Evals',
    rows: 'eval suites',
    view: 'evals',
    target: { types: ['eval_suite'] },
    tabs: ['overview', 'cases', 'runs'],
    rootEntity: 'eval_suite',
    placeEntity: { 'eval_suite:cases': 'eval_case', 'eval_suite:runs': 'eval_run' },
  },
  campaigns: {
    label: 'Campaigns',
    rows: 'campaigns',
    view: 'campaigns',
    // A views list (docs/plans/views-everywhere.md); the server keeps the page's own read.
    drawsEntity: 'campaign',
  },
  // Tables (phase 1, migration 520): the workspace's own databases. Gated with
  // Docs, where a workspace keeps what it writes down. `show` opens it on a
  // table (phase 5), in a layout (`tab`), or on one row: a row's record card
  // (`in` names its table).
  tables: {
    label: 'Tables',
    rows: 'tables',
    view: 'docs',
    target: { types: ['data_table', 'data_row'] },
    tabs: ['grid', 'board', 'calendar', 'gallery'],
    // Its top level is a views list of tables (docs/plans/views-everywhere.md).
    drawsEntity: 'data_table',
  },
  // Spreadsheets (migration 675): workbooks with formulas. Gated with Docs,
  // as Tables are. `target` is one spreadsheet: the card opens on its editor.
  spreadsheets: {
    label: 'Spreadsheets',
    rows: 'spreadsheets',
    view: 'docs',
    target: { types: ['spreadsheet'] },
    drawsEntity: 'spreadsheet',
  },
  // Deals (Tables, phase 7): the pipelines, each a table whose rows are
  // deals. It opens on the default pipeline's board; `target` is a pipeline,
  // or one deal (`in` names its pipeline). It shares the Companies page's
  // gate, as the deals list did.
  pipelines: {
    label: 'Deals',
    rows: 'pipelines',
    view: 'companies',
    target: { types: ['data_table', 'data_row'] },
    tabs: ['board', 'grid', 'calendar', 'gallery'],
  },
  // Canvas (migration 676): the workspace's whiteboards. Gated with Docs, in
  // the Drive group beside Tables and Files. `show` opens it on one canvas
  // (`target`), or the list at the top level; a canvas has no sub-views, and
  // holds nothing the agent reads back (read_card points at read_canvas).
  canvases: {
    label: 'Canvases',
    rows: 'canvases',
    view: 'docs',
    target: { types: ['canvas'] },
    drawsEntity: 'canvas',
  },
  // Drive folders (migration 690; docs/plans/create-everything.md): the top
  // folders, or one folder (`target`) with its subfolders and the docs,
  // tables, spreadsheets and canvases filed in it. Gated with Docs, in the
  // Drive group.
  folders: {
    label: 'Folders',
    rows: 'folders',
    view: 'docs',
    target: { types: ['drive_folder'] },
  },
  // Knowledge is the claims alone (Liam, 11-21: "split the Knowledge page
  // into two pages"): the graph, its list and board, and Promote. What its
  // library tab showed is the Library page, next.
  knowledge: {
    label: 'Knowledge',
    rows: 'claims',
    view: 'knowledge',
    rootEntity: 'claim',
  },
  // The Library (Liam, 11-21): the workspace brief, the projects' knowledge
  // and the packages, once Knowledge's library tab. Its own kind, since
  // `library` is Agents & skills. Gated with Knowledge (the same view), so it
  // is off exactly when Knowledge is. `target` is one package, open in its
  // panel; a package Promote makes on Knowledge is found here.
  knowledge_library: {
    label: 'Library',
    rows: 'knowledge packages',
    view: 'knowledge',
    target: { types: ['package'] },
  },
  library: {
    label: 'Agents & skills',
    rows: 'agents',
    view: 'agents',
    target: { types: ['agent', 'skill'] },
    tabs: ['agents', 'skills'],
  },
  teams: {
    label: 'Teams',
    rows: 'teams',
    view: 'teams',
    target: { types: ['team'] },
  },
  // Team chat (roadmap #7, migration 474): the workspace's channels and DMs.
  // Gated with Teams (always allowed): it is the team talking. The person
  // opens it (from `/`); `show` doesn't offer it, so the agent's tools don't change.
  // `at` (never `target`, so there is one team chat card): a channel, or one
  // message to open on (a notification, a search hit), in its channel or thread.
  team_chat: {
    label: 'Team chat',
    rows: 'channels',
    view: 'teams',
    personOnly: true,
  },
  // One inbox (docs/plans/channels-inbox.md, phase 2): the person's own
  // notifications (Signal channels, DMs, mentions, assignments, …) by
  // conversation, and their mail that needs them, marked done or held there.
  // Gated with Teams (always allowed). The person opens it (the rail, `/`);
  // `show` doesn't offer it, so the agent's tools don't change
  // (get_notifications already reads what happened for them).
  inbox: {
    label: 'Inbox',
    rows: 'items',
    view: 'teams',
    personOnly: true,
  },
  // Availability (Liam, 11-11: "Availability (Right now it's in the settings
  // but it needs to be it's own page under Calendar)"): the person's working
  // hours, the calendars that make them busy, sharing busy times with
  // teammates, and their booking links, the view Settings had. Gated with the
  // calendar, in whose rail group it sits. The person opens it (`/`, the
  // Calendar sub-nav, a link); `show` doesn't offer it, so the agent's tools
  // don't change, and it has no rows for the agent's note.
  availability: {
    label: 'Availability',
    rows: 'booking links',
    view: 'calendar',
    personOnly: true,
  },
  // Files (Liam, 11-11: "Drive: Docs, Knowledge, and a new page that shows
  // all available files that were uploaded anywhere in the app, uploaded to
  // captures or action items or projects"): every attachment in the workspace
  // the person may see (GET /api/account/files, fenced twice). Gated with
  // Docs, beside which it sits in the Drive group. The person opens it (`/`,
  // the Drive sub-nav); `show` doesn't offer it, and read_card points the
  // agent at list_attachments.
  files: {
    label: 'Files',
    rows: 'files',
    view: 'docs',
    personOnly: true,
  },
  // Leads (migration 743): everyone who got in touch, by whose turn it is to
  // answer. A row opens the contact's page. The person opens it; `show`
  // doesn't offer it, and read_card says how to read a lead.
  leads: {
    label: 'Leads',
    rows: 'leads',
    view: 'contacts',
    personOnly: true,
  },
  // The website the business keeps (migration 763): its forms, its booking
  // button and its changes. The tabs are the steps of connecting it.
  website: { label: 'Website', rows: 'forms', view: 'contacts', tabs: ['home', 'connect', 'link', 'test', 'code', 'email', 'chat', 'try', 'line', 'visitors', 'now', 'visits', 'touched', 'from', 'counted', 'google'], personOnly: true },
  // Reviews (docs/plans/github-reviews.md): the person's GitHub pull requests,
  // read live with their own token (review requests, authored, assigned,
  // involving them), as a list or a board, with a pull request's panel and a
  // merge that confirms first. Gated with My Actions. The person's own GitHub
  // data: `show` doesn't offer it, and it has no rows for the agent's note.
  reviews: {
    label: 'Reviews',
    rows: 'pull requests',
    view: 'todo',
    // A GitHub notice (migration 695) opens one pull request's panel: `owner/name#12`.
    target: { types: ['github_pr'] },
    personOnly: true,
  },
  // Studio (migration 620): making videos and ads. A Studio project groups
  // videos; each video is one edit. Unlike Files, the agent opens it with
  // `show`, on one video or one Studio project (`target`, checked to be the
  // workspace's), and a video's tabs are its views in the editor. One of
  // Outreach's pages on the rail (rail/page-groups.ts); its own pages are its
  // pages rail inside the card (components/studio/ui/AppRail.tsx).
  studio: {
    label: 'Studio',
    rows: 'Studio projects',
    view: 'studio',
    target: { types: ['studio_video', 'studio_project'] },
    tabs: ['overview', 'storyboard', 'cast', 'edit'],
  },
  // SEO's Site audit (the `seo` feature): the workspace's site audits, one
  // audit's findings and crawled pages (GET /api/account/seo/audits). The
  // first page of the SEO rail group; every SEO page shares the `seo` view,
  // as Files shares `docs`. The person opens it (`/`, the rail); `show`
  // doesn't offer it, and read_card points the agent at the audit tools.
  // `at` is one audit (`seo_audit`); its tabs are that audit's sub-views.
  seo_audit: {
    label: 'Site audit',
    rows: 'audits',
    view: 'seo',
    // `change`: the fixes being worked on, a place of its own (audit-detail.tsx).
    tabs: ['fixes', 'readers', 'questions', 'pages', 'change'],
    personOnly: true,
  },
  // The rest of the SEO group, one page per section, all on the `seo` view and
  // all the person's to open (read_card points the agent at each section's
  // own tools). A page with a place opens one tracker or business in it.
  seo_keywords: { label: 'Keywords', rows: 'keywords', view: 'seo', tabs: ['research', 'saved'], personOnly: true },
  seo_rankings: { label: 'Rankings', rows: 'rank trackers', view: 'seo', tabs: ['positions', 'history'], personOnly: true },
  seo_search: { label: 'Search performance', rows: 'queries', view: 'seo', tabs: ['queries', 'pages', 'opportunities'], personOnly: true },
  seo_competitors: { label: 'Competitors', rows: 'sites', view: 'seo', tabs: ['overview', 'keywords', 'competitors'], personOnly: true },
  seo_backlinks: { label: 'Backlinks', rows: 'backlinks', view: 'seo', tabs: ['overview', 'links', 'domains', 'pages'], personOnly: true },
  seo_ai_visibility: { label: 'AI visibility', rows: 'trackers', view: 'seo', tabs: ['results', 'prompts', 'sources'], personOnly: true },
  seo_local: { label: 'Local', rows: 'businesses', view: 'seo', tabs: ['grid', 'profile', 'reviews'], personOnly: true },
  // One AI teammate's page (bots-v4.md "A bot's page"): its chat and its work.
  // `target` is the teammate; `at` a work item of its open on the page.
  bot: {
    label: 'Agent page',
    rows: 'work items',
    target: { types: ['bot'], required: true },
    personOnly: true,
  },
  // A work item with no bot's page to open on (a sequence send, a workspace
  // with no Assistant known): its panel, on its own. It used to open over the
  // inbox card, which went with the notifications page
  // (docs/plans/retire-notifications-page.md). `target` is the item.
  work_item: {
    label: 'Work item',
    rows: 'work items',
    target: { types: ['work_item'], required: true },
    personOnly: true,
  },
  // One guest's conversation with the agent the owner made for them (guest
  // access): read-only, opened from their request or activity card in the
  // chat. `target` is the guest; `at` a message of theirs to open on.
  guest: {
    label: 'Conversation',
    rows: 'messages',
    target: { types: ['guest'], required: true },
    personOnly: true,
  },
  // The conversation between the person's agent and one linked person's
  // agent (agent links): every exchange, read-only, opened from the line over
  // a held card or an exchange's log line in the chat. `target` is the link;
  // `at` an exchange to open on.
  agent_link: {
    label: 'Agents',
    rows: 'messages',
    target: { types: ['agent_link'], required: true },
    personOnly: true,
  },
}

/** The page kinds `show` offers: every one the person alone doesn't open. */
export const SHOW_PAGE_KIND_NAMES = PAGE_KIND_NAMES.filter((k) => !PAGE_KINDS[k].personOnly) as Exclude<PageKind, 'bot' | 'work_item' | 'guest' | 'agent_link' | 'team_chat' | 'inbox' | 'availability' | 'files' | 'reviews' | 'website' | 'seo_audit' | 'seo_keywords' | 'seo_rankings' | 'seo_search' | 'seo_competitors' | 'seo_backlinks' | 'seo_ai_visibility' | 'seo_local'>[]

/** What each place is called, in the note and in refusals. */
export const PLACE_NOUN: Record<PagePlaceType, string> = {
  team: 'team',
  sequence: 'sequence',
  prospect_list: 'prospect list',
  eval_suite: 'eval suite',
  eval_case: 'eval case',
  eval_run: 'eval run',
  package: 'knowledge package',
  agent: 'agent',
  skill: 'skill',
  bot: 'bot',
  work_item: 'work item',
  guest: 'person',
  guest_message: 'message',
  agent_link: 'link',
  agent_link_exchange: 'conversation',
  team_chat_channel: 'channel',
  team_chat_message: 'message',
  website_chat: 'website chat',
  website_visit: 'website visit',
  data_table: 'table',
  data_row: 'row',
  spreadsheet: 'spreadsheet',
  canvas: 'canvas',
  drive_folder: 'folder',
  studio_project: 'Studio project',
  studio_video: 'video',
  seo_audit: 'site audit',
  seo_rank_tracker: 'rank tracker',
  seo_ai_tracker: 'AI visibility tracker',
  seo_local_business: 'business',
  github_pr: 'pull request',
}

export function isPageKind(value: unknown): value is PageKind {
  return typeof value === 'string' && (PAGE_KIND_NAMES as readonly string[]).includes(value)
}

export function isPagePlace(value: unknown): value is PagePlace {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    (PAGE_PLACE_TYPES as readonly string[]).includes(v.type as string) &&
    typeof v.id === 'string' &&
    !!v.id &&
    (v.in === undefined || typeof v.in === 'string')
  )
}

/** The tab a page card is on: the one asked for, else the kind's default. */
export function pageTab(kind: PageKind, tab: string | undefined): string | undefined {
  const tabs = PAGE_KINDS[kind].tabs
  if (!tabs) return undefined
  return tab && tabs.includes(tab) ? tab : tabs[0]
}

/**
 * The views-system list a page shows at a place (null: its top level), on a
 * tab, if it shows one there. The Library is not a list of claims, so it has
 * none; neither has one sequence or one team.
 */
export function pageListEntity(kind: PageKind, place: PagePlace | null, tab: string | undefined): ViewEntityType | null {
  const def = PAGE_KINDS[kind]
  if (!place) return def.rootEntity ?? null
  const entities = def.placeEntity ?? {}
  return entities[`${place.type}:${tab ?? ''}`] ?? entities[place.type] ?? null
}

/** Every views-system list a page kind shows, at its top level or inside a place. */
export function pageEntities(kind: PageKind): Set<ViewEntityType> {
  const def = PAGE_KINDS[kind]
  const out = new Set<ViewEntityType>(Object.values(def.placeEntity ?? {}).filter((x): x is ViewEntityType => !!x))
  if (def.rootEntity) out.add(def.rootEntity)
  if (def.drawsEntity) out.add(def.drawsEntity)
  return out
}

/** The query the agent asked for on a page card: a team board's filters, drawn as a board. */
export function pageBaseQuery(spec: PageCardSpec): CardQuery {
  return { filters: spec.filters ?? [], ...(spec.kind === 'team_board' ? { layout: 'board' as const } : {}) }
}

/**
 * A Studio card saved with a video's or a Studio project's name is titled
 * "Studio", as every Studio card is now. A card saved before Knowledge split
 * in two (Liam, 11-21), in a chat's show result or opened card: on Knowledge's old library tab, or on a package,
 * it is the Library's now, and opens there; on its old claims tab, it is
 * Knowledge, which has no tabs. Every other value comes back as it is, for
 * the checks to judge.
 */
export function upgradeSavedPageSpec(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  const v = value as Record<string, unknown>
  // The Studio's card is "Studio" wherever it opens (its header names the project and video after it): one saved
  // with a video's or a project's name is too.
  if (v.kind === 'studio' && typeof v.title === 'string' && v.title !== PAGE_KINDS.studio.label) return { ...v, title: PAGE_KINDS.studio.label }
  if (v.kind !== 'knowledge' || (v.tab === undefined && v.target === undefined)) return value
  const { tab, ...rest } = v
  const onPackage = (v.target as { type?: unknown } | undefined)?.type === 'package'
  if (tab !== 'library' && !onPackage) return tab === 'claims' ? rest : value
  return { ...rest, kind: 'knowledge_library', title: v.title === 'Knowledge' ? PAGE_KINDS.knowledge_library.label : v.title }
}

/** True for a page card spec the client can draw. */
export function isPageCardSpec(value: unknown): value is PageCardSpec {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (!isPageKind(v.kind) || typeof v.title !== 'string') return false
  const def = PAGE_KINDS[v.kind]
  if (v.target !== undefined && (!isPagePlace(v.target) || !def.target?.types.includes(v.target.type))) return false
  if (def.target?.required && v.target === undefined) return false
  if (v.tab !== undefined && (typeof v.tab !== 'string' || !def.tabs?.includes(v.tab))) return false
  if (v.filters !== undefined && !Array.isArray(v.filters)) return false
  return true
}
