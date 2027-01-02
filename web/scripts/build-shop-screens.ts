/**
 * Writes the home page's eight kinds of business, as the app shows each
 * (src/lib/demo/snapshots/app/<screen>.json): a hair salon's calendar, a
 * repair shop's jobs, a gym's booking links, a plumber's mail, a restaurant's
 * team chat, a flower shop's wedding plan, a dry cleaner's tickets and a rug
 * cleaner's flows. With them, the three screens further down the same page:
 * the repair shop's chat, the dry cleaner's customer and the rug cleaner's
 * to-do list.
 *
 * EACH BUSINESS IS ITS OWN SMALL WORKSPACE: its name, its people and its
 * ids are its own, so a page that shows several frames each by itself
 * (components/landing/shop-tabs.tsx) and never mixes two. The shell around a
 * screen comes from a recording, with the studio's names and ids replaced
 * and everything that tells the studio's story left out. The answers are in
 * the shape the app's own routes give, as in scripts/build-demo-screens.ts.
 *
 * Every business, person, address and number is made up: addresses are at
 * `.example` and phones in the 555-01xx range. The words name weekdays, not
 * dates, because only whole values are moved to the present
 * (src/lib/demo/demo-dates.ts).
 *
 * Run it after changing anything here, then retake the pictures (they are
 * taken on AS_OF, SHOPS_DAY in components/demo/demo-screens.ts):
 *   node node_modules/.bin/tsx scripts/build-shop-screens.ts
 *   node node_modules/.bin/tsx scripts/shoot-demo-screens.ts salonCalendar autoJobs …
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHOPS_DAY as AS_OF, type DemoScreen } from '../src/components/demo/demo-screens'
import { seededUuid } from '../src/lib/demo/seed'

const DIR = 'src/lib/demo/snapshots/app'
type Answers = Record<string, unknown>
type Row = Record<string, unknown>
interface Recording {
  open?: unknown
  target?: unknown
  scroll?: string
  weeks?: boolean
  answers: Answers
}
const read = (name: string) => JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as { answers: Answers }

/** `days` from AS_OF at a time of day, as the reader's own clock says it. */
function at(days: number, time = '12:00'): string {
  const d = new Date(`${AS_OF}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return `${d.toISOString().slice(0, 10)}T${time}:00`
}
const day = (days: number) => at(days).slice(0, 10)

// ── A business, as a workspace ──────────────────────────────────────────────

const recorded = read('chat').answers
const studio = recorded['/api/account/workspace'] as { workspace: { id: string; slug: string }; members: Row[]; currentMemberId: string }
const studioTeam = (recorded['/api/account/teams'] as { teams: { id: string }[] }).teams[0].id
/** What of the recording is the app's own and nobody's story. The rest is the studio's, and each business writes its own. */
const SHELL = ['sky', 'email/agent-drafts', 'integrations/slack', 'mcp-servers', 'messages', 'phone', 'voice-profile', 'profile', 'workspace/list', 'workspace', 'teams', 'team-calls', 'environments/chat', 'environments', 'onboarding', 'notifications', 'chat/feedback', 'chat/reactions'].map((path) => `/api/account/${path}`)
const shell = Object.fromEntries([...SHELL, '/api/local-agent/environment'].filter((path) => path in recorded).map((path) => [path, recorded[path]]))

interface Person extends Row {
  id: string
  user_id: string
  display_name: string
  email: string
}

/** A business: its workspace with the first person as its owner, whose app the screen shows. */
function business(key: string, name: string, staff: string[]) {
  const workspace = seededUuid(studio.workspace.id, `shop:${key}`)
  const id = (what: string) => seededUuid(workspace, what)
  const address = (who: string) => `${who.split(' ')[0].toLowerCase()}@${key}.example`
  const members = staff.map((who, i): Person => ({ ...studio.members[0], id: id(`member:${who}`), user_id: id(`user:${who}`), display_name: who, role: i ? 'member' : 'owner', email: address(who) }))
  const [me] = members
  const team = id('team')
  const own = [
    [studio.workspace.id, workspace],
    [studio.currentMemberId, me.id],
    [String(studio.members[0].user_id), me.user_id],
    [studioTeam, team],
    [studio.workspace.slug, key],
    ['Fernhill Studio', name],
    ['Jordan Ellery', me.display_name],
    ['demo@native-intelligence.test', me.email],
  ].reduce((text, [from, to]) => text.replaceAll(from, to), JSON.stringify(shell))
  const answers = JSON.parse(own) as Answers
  const home = id('chat:home')
  const mailbox = { id: id('mailbox'), account_email: me.email, display_name: 'Work', color: '#3b82f6' }
  const base: Answers = {
    ...answers,
    '/api/account/workspace': { ...(answers['/api/account/workspace'] as Row), members },
    '/api/account/workspace/members': { members },
    '/api/account/search': { query: '', results: { contact: [] } },
    '/api/account/skills/commands': { commands: [] },
    '/api/account/labels': { labels: [] },
    '/api/account/vocabulary': { terms: [] },
    '/api/account/agent-work': { light: true, items: [] },
    '/api/account/inbox': { items: [] },
    '/api/account/recents': { recents: [], items: [] },
    '/api/account/feed': { entries: [], items: [], next_cursor: null },
    '/api/account/attention-items': { items: [], asks: [] },
    '/api/account/views': { views: [], total: 0 },
    '/api/calendar/calendars': { calendars: [] },
    '/api/oauth/status': { accounts: [{ ...mailbox, provider: 'google', email_enabled: true, calendar_enabled: true, status: 'connected', is_default: true, scopes: [] }] },
    'POST /api/account/chat-history/home': { conversationId: home, created: false, workspaceId: workspace },
    [`/api/account/chat-history/${home}`]: { messages: [], hasMore: false, title: 'Home', captureId: null, recipeId: null, agentTeammateKnown: true, eveSessionId: null, focusArea: null },
  }
  return { key, name, workspace, id, members, me, team, mailbox, home, base }
}
type Business = ReturnType<typeof business>

const screens = {} as Record<DemoScreen, Recording>

// ── Hair salon: the week ────────────────────────────────────────────────────

const salon = business('marigoldhair', 'Marigold Hair', ['Nadia Cole', 'Theo Cole'])
const COLORS = { Nadia: '#3b82f6', Theo: '#10b981', Color: '#a855f7', Shop: '#f59e0b' }
/** The week's bookings: days from Monday, and the chair (each its own calendar). */
const BOOKINGS: [days: number, start: string, end: string, title: string, chair: keyof typeof COLORS][] = [
  [0, '09:00', '10:00', 'Joan, cut', 'Nadia'],
  [0, '10:00', '11:30', 'Lena, color', 'Color'],
  [0, '13:00', '15:00', 'Faye, color', 'Color'],
  [0, '15:00', '16:00', 'Nell, cut', 'Nadia'],
  [0, '16:00', '17:00', 'Sam, cut', 'Theo'],
  [1, '09:30', '10:30', 'Marcus, cut', 'Nadia'],
  [1, '11:00', '12:00', 'Ruth, blow-dry', 'Theo'],
  [1, '13:00', '14:00', 'Color supplier', 'Shop'],
  [1, '14:30', '16:30', 'Amira, color', 'Color'],
  [2, '10:00', '11:00', 'Ines, cut', 'Nadia'],
  [2, '11:30', '12:30', 'Owen, cut', 'Theo'],
  [2, '14:00', '15:30', 'Lena, trim', 'Nadia'],
  [2, '16:00', '17:00', 'Theo’s walk-ins', 'Theo'],
  [3, '09:00', '11:00', 'Bea, color', 'Color'],
  [3, '12:00', '13:00', 'Joel, cut', 'Theo'],
  [3, '13:30', '14:30', 'Kim, cut', 'Nadia'],
  [3, '15:00', '17:00', 'Rosa, color', 'Color'],
  [4, '09:00', '10:00', 'Tess, cut', 'Nadia'],
  [4, '10:30', '11:30', 'Ray, beard', 'Theo'],
  [4, '12:00', '13:00', 'Nora, cut', 'Nadia'],
  [4, '14:00', '16:00', 'Elena, color', 'Color'],
  [4, '16:30', '17:30', 'Ana, cut', 'Theo'],
  [5, '09:00', '10:00', 'Jun, cut', 'Theo'],
  [5, '10:00', '12:00', 'Wedding, 3 people', 'Shop'],
  [5, '13:00', '14:00', 'Gus, cut', 'Theo'],
  [5, '14:00', '15:00', 'Mia, cut', 'Nadia'],
  [5, '16:30', '17:30', 'Priya, cut', 'Nadia'],
]
screens.salonCalendar = {
  target: { type: 'page', slug: 'calendar' },
  weeks: true,
  answers: {
    ...salon.base,
    '/api/calendar/events': {
      provider: 'google',
      events: BOOKINGS.map(([days, start, end, title, chair], i) => ({
        id: `salon-${i}`, title, start: at(days, start), end: at(days, end), attendees: [], attendeeDetails: [], isAllDay: false, status: 'confirmed', organizer: salon.me.email,
        calendarName: chair, accountId: salon.mailbox.id, accountEmail: salon.me.email, accountColor: COLORS[chair],
      })),
    },
    '/api/account/actions': { actions: [] },
  },
}

// ── Tables, for the jobs and the tickets ────────────────────────────────────

function tableOf(shop: Business, key: string, name: string, more: Row = {}) {
  const id = shop.id(`table:${key}`)
  const table = {
    id, workspace_id: shop.workspace, name, icon: null, description: null, owner_member_id: shop.me.id, visibility: 'workspace', kind: 'table', is_default: false, record_kind: null, version: 8, position: 0,
    archived_at: null, created_at: at(-90), updated_at: at(0, '09:10'), can_edit: true, ...more,
  }
  const columns = (list: [key: string, label: string, type: string, options?: string[], more?: Row][]) =>
    list.map(([column, label, field_type, options = [], rest = {}], i) => ({ id: shop.id(`column:${key}:${column}`), table_id: id, key: column, label, field_type, options, config: {}, position: i, deleted_at: null, ...rest }))
  const rows = (list: [title: string, fields: Row][]) =>
    list.map(([title, custom_fields], i) => ({ id: shop.id(`row:${key}:${i}`), table_id: id, title, custom_fields, position: i + 1, archived_at: null, created_at: at(-20 + i), updated_at: at(-1, '15:00'), stage_changed_at: at(-1), closed_at: null }))
  const answers = (columnList: Row[], rowList: Row[], labels: Record<string, string>): Answers => {
    const read = { rows: rowList, has_more: false, labels }
    return {
      '/api/account/tables': { tables: [table] },
      [`/api/account/tables/${id}`]: { table: { ...table, columns: columnList } },
      [`/api/account/tables/${id}/rows`]: read,
      [`POST /api/account/tables/${id}/rows`]: read,
      [`/api/account/tables/${id}/changes`]: { changes: [] },
    }
  }
  return { table, columns, rows, answers }
}

// ── Auto repair: the jobs ───────────────────────────────────────────────────

const auto = business('tildenauto', 'Tilden Auto', ['Ray Tilden', 'Nora Blake'])
const JOB_STAGES = [
  { name: 'New', outcome: 'open' },
  { name: 'Estimate sent', outcome: 'open' },
  { name: 'Approved', outcome: 'open' },
  { name: 'Picked up', outcome: 'won' },
]
const jobs = tableOf(auto, 'jobs', 'Jobs', { kind: 'pipeline', is_default: true })
const jobColumns = jobs.columns([
  ['stage', 'Stage', 'select', JOB_STAGES.map((s) => s.name), { system: true, config: { outcomes: { 'Picked up': 'won' } } }],
  ['value', 'Value', 'currency', [], { system: true, config: { currency: 'USD' } }],
  ['company', 'Company', 'relation', [], { system: true, config: { target: 'company' } }],
  ['contacts', 'Contacts', 'relation', [], { system: true, config: { target: 'contact', multiple: true } }],
  ['expected_close', 'Expected close', 'date', [], { system: true }],
  ['owner', 'Owner', 'person', [], { system: true }],
])
const JOB_COMPANIES = ['Lark Street Cleaners', 'Northside Fitness', 'Harbor Hotel']
const JOBS: [job: string, stage: string, amount: number, customer: string, close: number][] = [
  ['Check engine light', 'New', 140, 'Joan Mercer', 0],
  ['Two tires', 'New', 380, 'Sam Patel', 1],
  ['Van, oil and filters', 'New', 520, 'Lark Street Cleaners', 2],
  ['Timing belt', 'Estimate sent', 1150, 'Owen Brooks', 4],
  ['Brakes, all four', 'Estimate sent', 860, 'Kim Reyes', 4],
  ['Shuttle, suspension', 'Estimate sent', 1200, 'Northside Fitness', 7],
  ['Brakes, front', 'Approved', 640, 'Nell Foster', 2],
  ['Alternator', 'Approved', 850, 'Elena Ruiz', 2],
  ['Battery', 'Picked up', 265, 'Marcus Webb', -2],
  ['Shuttle, oil and tires', 'Picked up', 1000, 'Harbor Hotel', -1],
]
const jobRows = jobs.rows(
  JOBS.map(([job, stage, amount, customer, close]) => {
    const company = JOB_COMPANIES.includes(customer)
    return [job, { stage, value: { amount, currency: 'USD' }, company: company ? [auto.id(`customer:${customer}`)] : [], contacts: company ? [] : [auto.id(`customer:${customer}`)], expected_close: day(close), owner: auto.me.id }]
  }),
)
const jobLabels = Object.fromEntries([...JOBS.map(([, , , customer]) => [auto.id(`customer:${customer}`), customer]), ...auto.members.map((m) => [m.id, m.display_name])])
screens.autoJobs = {
  open: { spec: { kind: 'pipelines', title: 'Jobs', target: { type: 'data_table', id: jobs.table.id, label: 'Jobs' }, tab: 'board' }, from: 'demo' },
  answers: {
    ...auto.base,
    '/api/account/pipelines': {
      pipelines: [{ id: jobs.table.id, name: 'Jobs', is_default: true, visibility: 'workspace', stages: JOB_STAGES.map((s, position) => ({ name: s.name, kind: s.outcome, position })) }],
      default_id: jobs.table.id,
    },
    ...jobs.answers(jobColumns, jobRows, jobLabels),
  },
}

// ── Auto repair: the chat ───────────────────────────────────────────────────

screens.autoChat = {
  answers: {
    ...auto.base,
    [`/api/account/chat-history/${auto.home}`]: {
      ...(auto.base[`/api/account/chat-history/${auto.home}`] as Row),
      messages: [
        { id: 'quote-1', role: 'user', parts: [{ type: 'text', text: 'What did I quote Nell for the brakes?' }], metadata: { createdAt: at(0, '11:10') } },
        {
          id: 'quote-2',
          role: 'assistant',
          parts: [
            {
              type: 'text',
              text: [
                '**$640 for the front brakes, parts and labor.** You sent it two days ago, in the email *Estimate: front brakes*, and Nell said yes this morning.',
                '',
                '- **Includes:** front pads and both rotors.',
                '- **Doesn’t include:** the rear pads. You told Nell they have about six months left.',
                '- **Nell’s ask:** have it ready by Wednesday at 5.',
              ].join('\n'),
            },
          ],
          metadata: { createdAt: at(0, '11:11') },
        },
      ],
    },
  },
}

// ── Gym: the booking links ──────────────────────────────────────────────────

const gym = business('northsidefitness', 'Northside Fitness', ['Carla Mendes', 'Ben Osei'])
const [CARLA, BEN] = gym.members
const GYM_ADDRESS = 'northside-fitness'
const GYM_DAY = [{ start: '07:00', end: '19:00' }]
const gymLink = (slug: string, title: string, duration_minutes: number, hosts: Person[], more: Row = {}) => ({
  id: gym.id(`booking:${slug}`), url: `https://nativeintelligence.dev/book/${GYM_ADDRESS}/${slug}`, profile: GYM_ADDRESS, slug, purpose: 'meeting', title, description: null, duration_minutes, buffer_before_minutes: 0, buffer_after_minutes: 10,
  notice_minutes: 240, window_days: 30, daily_cap: null, weekly_hours: null, time_zone: null, date_overrides: null, form_id: null, form_rule: null, form_refusal: null, questions: [], video: false, call_here: false, location: 'Northside Fitness', ask_first: false,
  host_mode: hosts.length > 1 ? 'any' : 'one', hosts: hosts.map((h) => h.user_id), active: true, can_edit: true, ...more,
})
screens.gymBooking = {
  target: { type: 'page', slug: 'availability' },
  scroll: '#booking-handle',
  answers: {
    ...gym.base,
    '/api/account/availability': { hours: { time_zone: 'America/New_York', follows_you: true, weekly: [[], GYM_DAY, GYM_DAY, GYM_DAY, GYM_DAY, GYM_DAY, [{ start: '08:00', end: '13:00' }]], overrides: {}, saved: true }, sharing: 'busy_only' },
    '/api/account/availability/calendars': {
      accounts: [{ id: gym.mailbox.id, provider: 'google', account_email: gym.me.email, error: null, calendars: ['Front desk', 'Training'].map((name, i) => ({ id: `cal-${i}`, name, color: null, primary: i === 0, counts: true, counts_by_default: true })) }],
    },
    '/api/account/booking-links': {
      links: [
        gymLink('tour', 'Gym tour', 20, [CARLA, BEN]),
        gymLink('first-session', 'First session', 45, [BEN]),
        gymLink('training', 'Personal training', 60, [CARLA]),
        gymLink('check-in', 'Progress check-in', 15, [BEN]),
        gymLink('groups', 'Group visit', 60, [CARLA, BEN], { ask_first: true, host_mode: 'all' }),
      ],
      handles: { me: GYM_ADDRESS, workspace: GYM_ADDRESS }, can_manage: true, user_id: gym.me.user_id,
    },
  },
}

// ── Plumber: the reply ──────────────────────────────────────────────────────

const plumber = business('ortegaplumbing', 'Ortega Plumbing', ['Luis Ortega'])
const HELEN = { name: 'Helen Holt', email: 'helen@elmstreetapartments.example' }
const LUIS = { name: 'Luis Ortega', email: plumber.me.email }
interface Mail { key: string; from: [string, string]; subject: string; snippet: string; when: string; unread?: boolean; reply?: boolean; count?: number }
const INBOX: Mail[] = [
  { key: 'heater', from: [HELEN.name, HELEN.email], subject: 'Re: Water heater, 14 Elm Street', snippet: 'Could we do Friday instead? The tenant is away Thursday and I’d rather someone is home.', when: at(0, '09:42'), unread: true, reply: true, count: 3 },
  { key: 'parts', from: ['Pine Street Supply', 'orders@pinestreetsupply.example'], subject: 'Your order is ready', snippet: 'The 50-gallon heater and the fittings are at the counter.', when: at(0, '08:05') },
  { key: 'sink', from: ['Joan Mercer', 'joan@mercer.example'], subject: 'Kitchen sink', snippet: 'It drains now, thank you. Please send the bill here.', when: at(-1, '16:20'), count: 2 },
]
const mailRow = (m: Mail) => ({
  id: plumber.id(`thread:${m.key}`), user_id: plumber.me.user_id, workspace_id: plumber.workspace, provider: 'google', provider_thread_id: m.key, provider_message_id: `${m.key}-last`, account_id: plumber.mailbox.id, connected_account: plumber.mailbox,
  subject: m.subject, snippet: m.snippet, from_name: m.from[0], from_email: m.from[1], is_unread: Boolean(m.unread), is_starred: false, has_attachments: false, needs_reply: Boolean(m.reply),
  message_count: m.count ?? 1, last_message_at: m.when, folder: 'inbox', labels: [], live: true, indexed: true,
})
const [heater] = INBOX
const email = (id: string, from: typeof HELEN, to: typeof HELEN, when: string, paragraphs: string[], isDraft = false) => ({
  id, threadId: heater.key, from, to: [to], cc: [], bcc: [], subject: heater.subject, date: when, bodyHtml: paragraphs.map((p) => `<p>${p}</p>`).join(''), bodyText: paragraphs.join('\n\n'), isUnread: false, isStarred: false, isDraft, hasAttachments: false, attachments: [],
})
const laneOf = (m: Mail) => (m.reply ? 'needs' : m.key === 'sink' ? 'customers' : 'other')
screens.plumberMail = {
  target: { type: 'mail', folder: 'inbox', threadId: heater.key, title: 'Inbox' },
  answers: {
    ...plumber.base,
    '/api/account/email/threads': { threads: INBOX.map(mailRow), total: INBOX.length, page: 1, per_page: 50, has_more: false },
    '/api/account/email/lanes': {
      lanes: ([['needs', 'Needs you'], ['customers', 'Customers'], ['team', 'Team'], ['other', 'Everything else']] as const).map(([lane, name]) => ({ id: lane, name, own: false, count: INBOX.filter((m) => laneOf(m) === lane).length })),
      threads: INBOX.map((m) => ({ ...mailRow(m), lane: laneOf(m), group: laneOf(m) === 'other' ? 'mail' : null, ask: m.reply ? 'Asks for Friday instead of Thursday' : null })),
      more: false, unread_asks: 0, settings: { tidy: true, junk: true, followup_days: 3, keep_open: false },
    },
    'POST /api/account/email/threads/headers': { headers: Object.fromEntries(INBOX.map((m) => [plumber.id(`thread:${m.key}`), { subject: m.subject, snippet: m.snippet, from_name: m.from[0] }])) },
    [`/api/account/email/threads/${heater.key}`]: {
      threadId: heater.key, accountId: plumber.mailbox.id, mailboxEmail: plumber.me.email, indexId: plumber.id(`thread:${heater.key}`), subject: heater.subject,
      messages: [
        email('heater-1', LUIS, HELEN, at(-2, '15:10'), ['Hi Helen,', 'I can put the new heater in on Thursday morning. It takes about three hours, and the price is $1,450 with the old one taken away.', 'Luis']),
        email('heater-last', HELEN, LUIS, at(0, '09:42'), ['Hi Luis,', 'Could we do Friday instead? The tenant is away Thursday and I’d rather someone is home.', 'Helen']),
        email('heater-draft', LUIS, HELEN, at(0, '09:44'), ['Hi Helen,', 'Friday works. I’ll be there at 9, and the water will be off for about three hours, so please let the tenant know.', 'The price stays at the $1,450 I quoted.', 'Luis'], true),
      ],
      drafts: [],
      contact: { id: plumber.id('contact:helen'), full_name: HELEN.name, email: HELEN.email, job_title: 'Landlord', company: { id: plumber.id('company:elm'), name: 'Elm Street Apartments' } },
      metadata: { needs_reply: true, auto_classified: null, linked_capture_id: null },
    },
    [`/api/account/email/threads/${heater.key}/labels`]: { labels: [] },
    '/api/account/email/scheduled': { scheduled: [] },
    '/api/account/email/shares': { shares: [] },
    '/api/account/email/thread-shares/mine': { share: null },
    '/api/account/email/counts': { inbox_unread: 1, inbox_total: 3, starred: 0, sent: 31, drafts: 1, spam: 0, trash: 0, needs_reply: 1, review: 0 },
  },
}

// ── Restaurant: the team chat ───────────────────────────────────────────────

const restaurant = business('junipertable', 'Juniper Table', ['Sam Park', 'Marco Diaz', 'Ana Silva'])
const [SAM, MARCO, ANA] = restaurant.members
const channel = (key: string, name: string | null, more: Row = {}) => ({
  id: restaurant.id(`channel:${key}`), kind: 'channel', name, topic: null, team_id: null, dm_member_id: null, last_message_at: at(0, '10:18'), archived_at: null, unread: 0, mentions: 0, thread_unread: 0, thread_mentions: 0, notify: 'mentions', muted_until: null, can_manage: true, ...more,
})
const CHANNELS = [
  channel('general', 'general', { last_message_at: at(0, '09:20') }),
  channel('kitchen', 'kitchen', { last_message_at: at(0, '08:40') }),
  channel('parties', 'private-parties', { topic: 'Saturdays and big tables' }),
  channel('dm-marco', null, { kind: 'dm', dm_member_id: MARCO.id, last_message_at: at(-1, '18:02'), can_manage: false }),
  channel('dm-ana', null, { kind: 'dm', dm_member_id: ANA.id, last_message_at: at(-1, '17:10'), can_manage: false }),
]
const PARTIES = CHANNELS[2].id
const said = (key: string, by: Person, time: string, body: string, more: Row = {}) => ({
  id: restaurant.id(`message:${key}`), channel_id: PARTIES, author_kind: 'member', author_member_id: by.id, agent_for_member_id: null, agent_name: null, in_reply_to: null, thread_root_id: null, client_id: null, body,
  mentions: [], mentions_agent: false, record_mentions: [], attachments: [], link_preview: null, created_at: at(0, time), edited_at: null, deleted_at: null, kind: 'message', call_id: null, email_share_id: null, guest_id: null, guest_name: null, poll_id: null,
  support_user_id: null, support_name: null, support_avatar_url: null, ...more,
})
/** What the agent says, for the person it answers. */
const answered = (key: string, to: string, by: Person, time: string, body: string) => said(key, by, time, body, { author_kind: 'agent', author_member_id: null, agent_for_member_id: by.id, agent_name: 'Joseph', in_reply_to: restaurant.id(`message:${to}`) })
screens.restaurantChat = {
  target: { type: 'team_chat', channelId: PARTIES },
  answers: {
    ...restaurant.base,
    '/api/account/team-chat/channels': { channels: CHANNELS, threads: [], memberId: SAM.id, support: null },
    [`/api/account/team-chat/channels/${PARTIES}/messages`]: {
      messages: [
        said('1', MARCO, '09:53', 'The Reyes party is this Saturday, right? I have it down as 24.'),
        said('2', SAM, '10:04', '@Joseph what’s left before Saturday?', { mentions_agent: true }),
        answered('3', '2', SAM, '10:05', ['It’s 28 people now. Kim emailed this morning. Three things are open:', '', '1. Order 8 more wine glasses: Marco, by Wednesday', '2. Send Kim the two menus: you, today', '3. Ask about the nut allergy at table two: Ana'].join('\n')),
        said('4', MARCO, '10:11', '@Joseph I’ll order the glasses this afternoon.', { mentions_agent: true }),
        answered('5', '4', MARCO, '10:11', 'That’s on your list, Marco, due Wednesday.'),
        said('6', ANA, '10:18', 'I’ll call Kim about the allergy after lunch.'),
      ],
      threads: [], reactions: [], calls: [],
    },
  },
}

// ── Flower shop: the wedding plan ───────────────────────────────────────────

const flowers = business('fernhillflowers', 'Fernhill Flowers', ['Rosa Delgado', 'Marco Diaz'])
const PLAN = flowers.id('document:wedding')
screens.flowerDoc = {
  target: { type: 'document', id: PLAN, title: 'Henderson wedding' },
  answers: {
    ...flowers.base,
    [`/api/account/documents/${PLAN}`]: {
      document: {
        id: PLAN, title: 'Henderson wedding', slug: 'henderson-wedding', type: 'doc', tags: [], frontmatter: {}, project_id: null, project_name: null, team_id: null, status: 'active', published_status: 'published', published_at: at(-20), is_pinned: true, sort_order: 0,
        revision: 9, canon_key: null, visibility: 'workspace', kind: null, created_at: at(-20), updated_at: at(0, '10:02'), content_json: null, created_by: flowers.me.id, created_by_name: flowers.me.display_name, created_by_avatar: null, comment_count: 0,
        can_edit: true, can_delete: true, can_set_project: true, is_system: false, stale_sections: [],
        content: `Changed from this morning’s call with Ruth Henderson.

## The day

| What | Plan | Who |
| --- | --- | --- |
| Date | ~~June 5~~ Saturday, June 12 | Rosa |
| Delivery | Before 10 AM, side entrance | Marco |
| Quote | $2,400, sent to Ruth | Rosa |

## Still to do

- [ ] Send Ruth three centerpiece photos by Thursday
- [ ] Order peonies for June 10
- [ ] Book the van for June 12
- [x] Agree the ribbon color

## What Ruth said

White and pale pink, nothing tall on the tables, and no lilies.
`,
      },
      draft: null,
    },
    [`/api/account/documents/${PLAN}/comments`]: { comments: [] },
    [`/api/account/documents/${PLAN}/actions`]: { actions: [] },
    [`/api/account/documents/${PLAN}/backlinks`]: { backlinks: [] },
    '/api/account/suggestions': { suggestions: [] },
    '/api/account/projects': { projects: [] },
    '/api/account/actions': { actions: [] },
  },
}

// ── Dry cleaner: the tickets ────────────────────────────────────────────────

const cleaner = business('larkstreetcleaners', 'Lark Street Cleaners', ['Elena Ruiz', 'Marco Diaz'])
const tickets = tableOf(cleaner, 'tickets', 'Tickets')
const ticketColumns = tickets.columns([
  ['customer', 'Customer', 'text'],
  ['items', 'Items', 'text'],
  ['notes', 'Notes', 'text'],
  ['due', 'Due', 'date'],
  ['status', 'Status', 'select', ['Waiting', 'Cleaning', 'Ready', 'Picked up']],
])
const TICKETS: [ticket: string, customer: string, items: string, notes: string, due: number, status: string][] = [
  ['1048', 'Dana Whitfield', '5 shirts', 'No starch', 0, 'Ready'],
  ['1047', 'Harbor Hotel', '22 uniforms', 'Weekly account', 1, 'Cleaning'],
  ['1046', 'Owen Brooks', 'Blue wool coat', 'Loose button fixed', 1, 'Ready'],
  ['1045', 'Ruth Henderson', 'Wedding dress', 'Box it, don’t fold', 3, 'Cleaning'],
  ['1044', 'Sam Park', '2 suits', 'Needs them by 4 PM', 1, 'Cleaning'],
  ['1043', 'Juniper Table', '40 napkins', 'Pick up Mondays', 2, 'Waiting'],
  ['1042', 'Kim Reyes', 'Silk blouse', 'Asked about a stain', 2, 'Waiting'],
  ['1041', 'Marcus Webb', '3 shirts', 'Light starch', 0, 'Picked up'],
  ['1040', 'Joan Mercer', 'Down jacket', '', 0, 'Picked up'],
  ['1039', 'Ana Silva', '2 dresses', '', -2, 'Picked up'],
]
const ticketRows = tickets.rows(TICKETS.map(([ticket, customer, items, notes, due, status]) => [ticket, { customer, items, ...(notes ? { notes } : {}), due: day(due), status }]))
screens.cleanerTickets = {
  open: { spec: { kind: 'tables', title: 'Tables', target: { type: 'data_table', id: tickets.table.id, label: 'Tickets' } }, from: 'demo' },
  answers: { ...cleaner.base, ...tickets.answers(ticketColumns, ticketRows, {}) },
}

// ── Dry cleaner: a customer ─────────────────────────────────────────────────

const DANA = cleaner.id('contact:dana')
const HOTEL = { id: cleaner.id('company:hotel'), name: 'Harbor Hotel', domain: 'harborhotel.example' }
const DANA_NOTES = [
  'Runs the front desk at Harbor Hotel. Sends the staff uniforms every Monday and pays by the month.',
  '',
  '- **Wants:** uniforms back by Thursday, on hangers.',
  '- **Decided:** 22 a week from January, up from 18.',
  '- **Parking:** use the loading door on Pine Street. The front is for guests.',
  '- **Own shirts:** no starch.',
].join('\n')
// The start of each day, not an hour in it: the record words these by whole days gone by.
const DANA_TIMELINE = [
  { type: 'email_received', title: 'Re: Uniforms, 22 from this week', summary: 'Dana confirmed 22 uniforms a week.', when: at(0, '00:00') },
  { type: 'capture', title: 'Call with Dana about the January price', summary: 'Agreed on 22 uniforms a week from January.', when: at(-1, '00:00') },
  { type: 'email_received', title: 'Loading door is open again', summary: 'Park on Pine Street, at the loading door.', when: at(-6, '00:00') },
]
const JANUARY_CALL = cleaner.id('capture:january')
const danaRecord = `/api/account/contacts/${DANA}`
const danaAction = (title: string, number: number, due: number) => ({ id: cleaner.id(`action:${title}`), title, identifier: `GEN-${number}`, priority: 'medium', due_at: at(due, '17:00'), status_name: 'Todo', status_category: 'unstarted', status_color: '#3b82f6' })
const danaActions = [danaAction('Have Harbor Hotel’s 22 uniforms ready', 12, 3), danaAction('Send Dana the January bill', 13, 4)]
screens.cleanerContact = {
  target: { type: 'contact', id: DANA, title: 'Dana Whitfield' },
  answers: {
    ...cleaner.base,
    '/api/account/companies': { companies: [{ ...HOTEL, logo_url: null, industry: 'Hotels', contact_count: 1, capture_count: 1, last_interaction_at: at(0, '00:00') }] },
    [`/api/account/sequences/enrollments/by-contact/${DANA}`]: { enrollments: [] },
    [`${danaRecord}/comments`]: { comments: [] },
    [danaRecord]: {
      contact: {
        id: DANA, workspace_id: cleaner.workspace, member_id: null, company_id: HOTEL.id, first_name: 'Dana', last_name: 'Whitfield', full_name: 'Dana Whitfield', email: 'dana@harborhotel.example', secondary_emails: [], phone: '(503) 555-0142', avatar_url: null,
        job_title: 'Front desk manager', department: null, linkedin_url: null, relationship_type: 'customer', relationship_strength: 'strong', last_interaction_at: DANA_TIMELINE[0].when, interaction_count: DANA_TIMELINE.length, next_followup_at: null, source: 'email',
        source_provider: null, provider_contact_id: null, notes: DANA_NOTES, tags: [], metadata: {}, created_at: at(-200), updated_at: at(0, '00:00'), created_by_member_id: cleaner.me.id, visibility: 'workspace', merged_into_contact_id: null, enrichment_status: null,
        enriched_at: null, prospect_list_ids: [], address: null, custom_fields: {},
        company: { ...HOTEL, city: 'Portland', state: 'OR', country: 'US', tags: [], phone: null, address: null, website: 'https://harborhotel.example', industry: 'Hotels', logo_url: null, metadata: {}, description: null, workspace_id: cleaner.workspace, custom_fields: {}, prospect_list_ids: [], is_workspace_company: false },
        interactions: DANA_TIMELINE.map((t, i) => ({
          id: cleaner.id(`interaction:${i}`), workspace_id: cleaner.workspace, contact_id: DANA, interaction_type: t.type, reference_type: t.type === 'capture' ? 'capture' : null, reference_id: t.type === 'capture' ? JANUARY_CALL : null,
          title: t.title, summary: t.summary, occurred_at: t.when, metadata: {}, created_at: t.when,
        })),
        captures: [{ id: JANUARY_CALL, title: DANA_TIMELINE[1].title, status: 'active', ai_summary: null, started_at: at(-1, '00:00'), ended_at: at(-1, '00:12') }],
        email_threads: DANA_TIMELINE.filter((t) => t.type !== 'capture').map((t, i) => ({ id: cleaner.id(`dana-thread:${i}`), provider_thread_id: `dana-${i}`, subject: t.title, snippet: t.summary, last_message_at: t.when, needs_reply: false })),
        actions: danaActions, open_actions: danaActions,
      },
    },
    '/api/account/knowledge/entity-context': { type: 'contact', claims: [] },
  },
}

// ── Rug cleaner: the regular jobs ───────────────────────────────────────────

const rugs = business('aydinrugcare', 'Aydin Rug Care', ['Ben Aydin', 'Rosa Delgado', 'Marco Diaz'])
const ZONE = 'America/Los_Angeles'
const weekly = (weekday: number, time: string) => ['schedule', { kind: 'schedule', cadence: 'weekly', weekday, time, timezone: ZONE }] as const
const flow = (key: string, name: string, description: string, [trigger_type, trigger_config]: readonly [string, Row], ran: [days: number, time: string]) => ({
  id: rugs.id(`flow:${key}`), workspace_id: rugs.workspace, name, description, enabled: true, trigger_type, trigger_config, actions: [{ type: 'run_skill', config: { mode: 'report' } }], team_id: null, team: null, bot: null,
  created_by: rugs.me.id, created_at: at(-60), updated_at: at(-6), flow_run: [{ id: rugs.id(`run:${key}`), status: 'success', fired_at: at(...ran) }],
})
const FLOWS = [
  flow('pickups', 'Monday pickup list', 'The week’s pickups and drop-offs, by street', weekly(1, '07:00'), [0, '07:00']),
  flow('requests', 'New quote request', 'Adds the customer and drafts a reply', ['email_received', { kind: 'email_received' }], [-1, '16:12']),
  flow('quiet', 'Quotes with no answer', 'Drafts a short note for each one', weekly(5, '15:00'), [-3, '15:00']),
  flow('invoice', 'Hotel invoice reminder', 'Puts the invoice on your list', ['schedule', { kind: 'schedule', cadence: 'monthly', day_of_month: 1, time: '09:00', timezone: ZONE }], [-3, '09:00']),
  flow('review', 'Week in review', 'What came in, what went out and what’s owed', weekly(5, '17:00'), [-3, '17:00']),
]
screens.rugFlows = {
  target: { type: 'page', slug: 'flows' },
  // A flow that runs on Mondays ran on a Monday, whichever day it is seen.
  weeks: true,
  answers: { ...rugs.base, '/api/account/flows/paused': { paused_flows: [] }, 'POST /api/account/views/query': { data: FLOWS, total: FLOWS.length, page: 1, per_page: 50, has_more: false } },
}

// ── Rug cleaner: the to-do list ─────────────────────────────────────────────

const [BEN_AYDIN, ROSA, MARCO_RUGS] = rugs.members
const STATES = [
  { key: 'backlog', name: 'Backlog', color: '#6b7280' },
  { key: 'unstarted', name: 'Todo', color: '#3b82f6' },
  { key: 'started', name: 'In Progress', color: '#a855f7' },
  { key: 'completed', name: 'Done', color: '#22c55e' },
  { key: 'canceled', name: 'Canceled', color: '#6b7280' },
].map(({ key, name, color }, sort_order) => ({ id: rugs.id(`state:${key}`), team_id: rugs.team, name, category: key, color, sort_order, is_default: sort_order === 1, description: null, created_at: at(-90) }))
const KINDS: Record<string, string> = { Delivery: '#3b82f6', Customer: '#f59e0b', Quote: '#a855f7', Pickup: '#10b981', Workshop: '#ec4899', Supplies: '#14b8a6', Office: '#6b7280' }
const TODOS: [title: string, kind: string, who: Person, due: number, started?: boolean][] = [
  ['Bring both rugs back to Elm Street', 'Delivery', ROSA, 1],
  ['Call Harbor Hotel about the eight runners', 'Customer', BEN_AYDIN, 0],
  ['Send Ruth Henderson the price for the fringe', 'Quote', BEN_AYDIN, 1],
  ['Pick up the wool rug on Pine Street', 'Pickup', MARCO_RUGS, 1],
  ['Ask Owen Brooks when the dog stain happened', 'Customer', ROSA, 2],
  ['Dry the two silk rugs flat', 'Workshop', MARCO_RUGS, 2, true],
  ['Photos of the finished runner for Kim', 'Customer', ROSA, 2, true],
  ['Order rug pads, six feet by nine', 'Supplies', BEN_AYDIN, 3],
  ['Price list for hotels', 'Quote', BEN_AYDIN, 4],
  ['Renew the van insurance', 'Office', BEN_AYDIN, 8],
]
const todoRows = TODOS.map(([title, kind, who, due, started], i) => {
  const state = STATES[started ? 2 : 1]
  const assignee = { id: who.id, avatar_url: null, display_name: who.display_name }
  return {
    id: rugs.id(`action:${i}`), identifier: `GEN-${41 - i}`, title, description: null, status_id: state.id, team_id: rugs.team, confirmation: 'confirmed', priority: i < 2 ? 'high' : 'medium', due_at: at(due, '17:00'), all_day: true, assignee_id: who.id,
    parent_id: null, estimate: null, project_id: null, milestone_id: null, cycle_id: null, source_capture_id: null, custom_fields: {}, created_at: at(-1 - i), updated_at: at(-1 - i), user_id: rugs.me.user_id, workspace_id: rugs.workspace,
    workflow_state: { id: state.id, name: state.name, color: state.color, category: state.category, sort_order: state.sort_order }, labels: [{ label: { id: rugs.id(`label:${kind}`), name: kind, color: KINDS[kind] } }], external_links: [], assignee, assignees: [{ member: assignee }],
    project: null, milestone: null, cycle: null, team: { id: rugs.team, name: 'General' }, workspace: { id: rugs.workspace, name: rugs.name, slug: rugs.key, logo_url: null }, has_children: false,
  }
})
screens.rugList = {
  open: { spec: { kind: 'list', title: 'My actions', entity_type: 'action', filters: [{ field: 'status_type', operator: 'is_none_of', value: ['completed', 'canceled'] }] }, from: 'rail' },
  answers: {
    ...rugs.base,
    '/api/account/labels': { labels: Object.entries(KINDS).map(([name, color]) => ({ id: rugs.id(`label:${name}`), name, color, group_name: null, scopes: null, created_at: at(-90) })) },
    '/api/account/projects': { projects: [], total: 0 },
    '/api/account/flows': { flows: [] },
    '/api/account/workflow-states': { states: STATES },
    'POST /api/account/views/query': { data: todoRows, total: todoRows.length, page: 1, per_page: 50, display_properties: ['labels', 'due_at', 'assignee', 'status', 'identifier'] },
  },
}

// ── Written out ─────────────────────────────────────────────────────────────

const only = process.argv.slice(2)
for (const [name, { open = null, target = null, scroll, weeks, answers }] of Object.entries(screens)) {
  if (only.length && !only.includes(name)) continue
  const out = JSON.stringify({ open, target, ...(scroll ? { scroll } : {}), ...(weeks ? { weeks } : {}), asOf: AS_OF, answers })
  const real = [...new Set(out.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [])].filter((e) => !/\.(test|example)$/i.test(e))
  if (real.length) throw new Error(`${name}: refusing to save, it holds ${real.length} address(es) outside .test/.example`)
  const left = ['Fernhill Studio', 'Jordan Ellery', studio.workspace.id, String(studio.currentMemberId)].filter((studioOwn) => out.includes(studioOwn))
  if (left.length) throw new Error(`${name}: the studio is still in it: ${left.join(', ')}`)
  writeFileSync(join(DIR, `${name}.json`), out)
  console.log(`${name}: ${out.length} bytes`)
}
