/**
 * Writes the website demo's screens that no recording was made of: the
 * customer's record with a real history, the inbox, team chat, a document,
 * the calendar, a table, the deals board, a folder, the flows, the skills,
 * booking links and search rankings
 * (src/lib/demo/snapshots/app/<screen>.json).
 *
 * The recordings (scripts/record-demo-screens.ts) hold what the seeded demo
 * workspace answers, and that workspace has no mailbox, no calendar account
 * and one person in it. These screens need all three, so their answers are
 * written here, in the shape the app's own routes give, around the same
 * made-up studio and clients (src/lib/demo/seed.ts). The app itself draws
 * them: nothing here is a picture. No database and nobody signed in.
 *
 * Every person, company, address and number is made up: addresses are at
 * `.example` and phones in the 555-01xx range.
 *
 * DATES are written as they read on AS_OF, in the reader's own time (no
 * zone), and moved to the present when the demo runs (src/lib/demo/demo-dates.ts).
 *
 * Run it after changing anything here, then retake the pictures:
 *   node node_modules/.bin/tsx scripts/build-demo-screens.ts
 *   node node_modules/.bin/tsx scripts/shoot-demo-screens.ts contact mail …
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { seededUuid } from '../src/lib/demo/seed'

const DIR = 'src/lib/demo/snapshots/app'
type Answers = Record<string, unknown>
type Recording = { open: unknown; target: unknown; then?: string[]; scroll?: string; weeks?: boolean; asOf?: string; answers: Answers }
const read = (name: string) => JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as Recording

/** The day the dates below are written for: a Monday. */
const AS_OF = '2026-12-28'
/** `days` from AS_OF at a time of day, as the reader's own clock says it. */
function at(days: number, time = '12:00'): string {
  const d = new Date(`${AS_OF}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return `${d.toISOString().slice(0, 10)}T${time}:00`
}
const day = (days: number) => at(days).slice(0, 10)

// ── The studio and its clients, as the recordings know them ─────────────────

// The shell's own answers come from a recording this script never writes; of
// the customer's record it writes over, only what stays the same is read back.
const recorded = read('chat')
const record = read('contact').answers
const shell = Object.fromEntries(Object.entries(recorded.answers).filter(([path]) => !/\/feed|\/attention-items/.test(path)))
const workspaceAnswer = recorded.answers['/api/account/workspace'] as { workspace: { id: string }; members: Record<string, unknown>[] }
const WORKSPACE = workspaceAnswer.workspace.id
const JORDAN = workspaceAnswer.members[0] as { id: string; user_id: string }
const TEAM = (recorded.answers['/api/account/teams'] as { teams: { id: string }[] }).teams[0].id
const id = (key: string) => seededUuid(WORKSPACE, `site:${key}`)

const person = (key: string, name: string) => ({ ...workspaceAnswer.members[0], id: id(`member:${key}`), user_id: id(`user:${key}`), display_name: name, role: 'member', email: `${key}@fernhill.example` })
const PRIYA = person('priya', 'Priya Nair')
const OWEN = person('owen', 'Owen Castell')
const NOOR = person('noor', 'Noor Haddad')
const members = [...workspaceAnswer.members, PRIYA, OWEN, NOOR]

const people = new Map(
  (recorded.answers['/api/account/search'] as { results: { contact: { contact: { id: string; full_name: string; email: string } }[] } }).results.contact.map((c) => [c.contact.full_name, c.contact]),
)
const companies = new Map((record['/api/account/companies'] as { companies: { id: string; name: string }[] }).companies.map((c) => [c.name, c.id]))
const contactId = (name: string) => {
  const found = people.get(name)
  if (!found) throw new Error(`no contact "${name}" in the recordings`)
  return found.id
}
const KICKOFF = { id: '1dd2f908-bb40-4c27-b36c-90e4fda307c7', title: 'Kickoff: Larkspur Coffee site relaunch' }

const MAILBOX = { id: id('mailbox'), account_email: 'jordan@fernhill.example', display_name: 'Work', color: '#3b82f6' }
const base: Answers = {
  ...shell,
  '/api/account/workspace': { ...workspaceAnswer, members },
  '/api/account/workspace/members': { members },
  '/api/account/inbox': { items: [] },
  '/api/account/recents': { recents: [], items: [] },
  '/api/account/feed': { items: [] },
  '/api/account/attention-items': { items: [], asks: [] },
  '/api/account/views': { views: [], total: 0 },
  '/api/calendar/calendars': { calendars: [] },
  '/api/oauth/status': {
    accounts: [{ ...MAILBOX, provider: 'google', email_enabled: true, calendar_enabled: true, status: 'connected', is_default: true, scopes: [] }],
  },
}

const screens: Record<string, { open?: unknown; target?: unknown; then?: string[]; scroll?: string; weeks?: boolean; answers: Answers }> = {}

// ── A customer's record ─────────────────────────────────────────────────────

const MAYA = contactId('Maya Okafor')
const mayaPath = `/api/account/contacts/${MAYA}`
const maya = (record[mayaPath] as { contact: Record<string, unknown> }).contact
const timeline = [
  { type: 'email_received', title: 'Re: Homepage wireframes', summary: 'Maya approved the homepage order and asked for a bigger subscription button.', when: at(0, '09:42') },
  { type: 'capture', title: 'Design review: homepage and shop', summary: 'Walked through the wireframes. Launch stays in the first week of the month.', when: at(-3, '14:00') },
  { type: 'email_sent', title: 'Homepage wireframes, desktop and mobile', summary: 'Sent both sizes and the two questions left on the café pages.', when: at(-4, '16:20') },
  { type: 'phone', title: 'Call about the roastery photos', summary: 'The photographer can reshoot the bar on Saturday morning.', when: at(-6, '11:05') },
  { type: 'capture', title: KICKOFF.title, summary: 'Agreed on Shopify for subscriptions and the warm editorial direction.', when: at(-11, '10:00'), ref: KICKOFF.id },
  { type: 'email_sent', title: 'Kickoff agenda', summary: 'Sent the agenda and the three moodboard directions.', when: at(-12, '09:15') },
]
const NOTES = [
  'Owner and head roaster. Has the last word on the brand; Theo handles the day to day.',
  '',
  '- Prefers a short call over a long email. Best before the cafés open at 10.',
  '- Cares most about **bean subscriptions**: the goal is 150 in the first three months.',
  '- Keep wholesale prices off the site. Rosa’s sheet changes every quarter.',
  '- Wants to be live before the holiday blend. Ask about a spring retainer after launch.',
].join('\n')
const claim = (key: string, text: string, excerpt: string, source: 'capture' | 'email', when: string) => ({
  id: id(`claim:${key}`), text, type: 'fact', confirmation: 'confirmed', status: 'active', event_at: when, created_at: when,
  excerpt: { excerpt, source_label: null, source_type: source },
})
screens.contact = {
  target: { type: 'contact', id: MAYA, title: 'Maya Okafor' },
  answers: {
    ...base,
    '/api/account/companies': record['/api/account/companies'],
    [`/api/account/sequences/enrollments/by-contact/${MAYA}`]: { enrollments: [] },
    [`${mayaPath}/comments`]: { comments: [] },
    [mayaPath]: {
      contact: {
        ...maya,
        notes: NOTES,
        tags: ['client', 'decision maker'],
        last_interaction_at: timeline[0].when,
        interaction_count: 14,
        next_followup_at: at(3, '10:00'),
        interactions: timeline.map((t, i) => ({
          id: id(`interaction:${i}`), workspace_id: WORKSPACE, contact_id: MAYA, interaction_type: t.type, reference_type: t.type === 'capture' ? 'capture' : null,
          reference_id: t.type === 'capture' ? (t.ref ?? id('capture:review')) : null, title: t.title, summary: t.summary, occurred_at: t.when, metadata: {}, created_at: t.when,
        })),
        captures: [
          { id: id('capture:review'), title: 'Design review: homepage and shop', status: 'active', started_at: at(-3, '14:00'), ended_at: at(-3, '14:35'), ai_summary: null },
          { id: KICKOFF.id, title: KICKOFF.title, status: 'active', ai_summary: null, started_at: at(-11, '10:00'), ended_at: at(-11, '10:40') },
        ],
        email_threads: ['Homepage wireframes', 'Roastery photos', 'Kickoff agenda', 'Welcome to Fernhill', 'Your proposal'].map((subject, i) => ({
          id: id(`maya-thread:${i}`), provider_thread_id: `maya-${i}`, subject, last_message_at: at(-i * 4, '09:42'), message_count: 3 - (i % 2),
        })),
        actions: (maya.actions as Record<string, unknown>[]).map((a, i) => ({ ...a, due_at: at(1 + i, '17:00') })),
        open_actions: (maya.open_actions as Record<string, unknown>[]).map((a, i) => ({ ...a, due_at: at(1 + i, '17:00') })),
      },
    },
    '/api/account/knowledge/entity-context': {
      type: 'contact',
      claims: [
        claim('order', 'Maya approved the homepage order: subscriptions, then the cafés, then wholesale.', 'The order is right. Subscriptions first.', 'email', at(0, '09:42')),
        claim('photos', 'Maya will send the photos from last month’s roastery shoot.', 'And I’ll send the photos from last month’s roastery shoot.', 'capture', at(-11, '10:38')),
        claim('counter', 'Larkspur customers ask at the counter every day to buy beans online.', 'People ask us every day at the counter.', 'capture', at(-11, '10:04')),
      ],
    },
  },
}

// ── Mail ────────────────────────────────────────────────────────────────────

interface Mail { key: string; from: [string, string]; subject: string; snippet: string; when: string; unread?: boolean; starred?: boolean; reply?: boolean; files?: boolean; count?: number; labels?: [string, string][] }
const CLIENT: [string, string] = ['Client', '#f59e0b']
const INBOX: Mail[] = [
  { key: 'wireframes', from: ['Maya Okafor', 'maya@larkspurcoffee.example'], subject: 'Re: Homepage wireframes', snippet: 'These look great. The order is right: subscriptions first, then the cafés. Could the subscribe button be a bit bigger on phones?', when: at(0, '09:42'), unread: true, reply: true, count: 3, labels: [CLIENT] },
  { key: 'proposal', from: ['Elena Ruiz', 'elena@brightlinedental.example'], subject: 'Proposal: phased or all at once?', snippet: 'Sam and I read it last night. We’re leaning towards the phased option. Can we talk through the dates on Wednesday?', when: at(0, '08:55'), unread: true, reply: true, count: 2, labels: [CLIENT] },
  { key: 'lookbook', from: ['Hannah Brooks', 'hannah@tidewateroutfitters.example'], subject: 'Spring lookbook: final product shots', snippet: 'All six are in the folder, plus the hero video. The green jacket is the one to lead with.', when: at(0, '08:10'), files: true, starred: true, count: 4 },
  { key: 'copy', from: ['Theo Lindqvist', 'theo@larkspurcoffee.example'], subject: 'Menu copy, second draft', snippet: 'Shortened the drinks and added the seasonal page. Wholesale is still with Rosa.', when: at(-1, '17:24'), files: true, count: 2, labels: [CLIENT] },
  { key: 'retainer', from: ['Marcus Webb', 'marcus@tidewateroutfitters.example'], subject: 'Retainer renewal', snippet: 'Happy to go another six months on the same terms. Send the paperwork over when you’re ready.', when: at(-1, '15:02'), starred: true, count: 2, labels: [CLIENT] },
  { key: 'wholesale', from: ['Rosa Delgado', 'rosa@larkspurcoffee.example'], subject: 'Wholesale form questions', snippet: 'Could the form ask for weekly volume and the delivery address? That’s what I always have to write back for.', when: at(-1, '11:37'), count: 1 },
  { key: 'type', from: ['Priya Nair', 'priya@fernhill.example'], subject: 'Type scale and color tokens', snippet: 'Two serif options side by side. I prefer the second one at small sizes.', when: at(-2, '16:48'), files: true, count: 3 },
  { key: 'photographer', from: ['Ines Moreau', 'ines@moreauphoto.example'], subject: 'Saturday at the roastery', snippet: 'I can be there at 7:30, before the first roast. I’ll bring the warm lights again.', when: at(-3, '10:20'), count: 2 },
  { key: 'booking', from: ['Sam Patel', 'sam@brightlinedental.example'], subject: 'Which booking system we use', snippet: 'Here are the details for the first location, and who to ask for a login.', when: at(-4, '13:15'), count: 1, labels: [CLIENT] },
  { key: 'printer', from: ['Harbor Print Co.', 'orders@harborprint.example'], subject: 'Your proofs are ready', snippet: 'Business cards and the menu board. Approve them by Friday to print next week.', when: at(-4, '09:05'), files: true, count: 1 },
]
const threadRow = (m: Mail) => ({
  id: id(`thread:${m.key}`), user_id: JORDAN.user_id, workspace_id: WORKSPACE, provider: 'google', provider_thread_id: m.key, provider_message_id: `${m.key}-last`, account_id: MAILBOX.id, connected_account: MAILBOX,
  subject: m.subject, snippet: m.snippet, from_name: m.from[0], from_email: m.from[1], is_unread: Boolean(m.unread), is_starred: Boolean(m.starred), has_attachments: Boolean(m.files), needs_reply: Boolean(m.reply),
  message_count: m.count ?? 1, last_message_at: m.when, folder: 'inbox', labels: (m.labels ?? []).map(([name, color]) => ({ id: id(`label:${name}`), name, color })), live: true, indexed: true,
})
const [first] = INBOX
const jordanAddress = { name: 'Jordan Ellery', email: MAILBOX.account_email }
const mayaAddress = { name: first.from[0], email: first.from[1] }
const message = (key: string, from: typeof jordanAddress, to: (typeof jordanAddress)[], when: string, paragraphs: string[], more: Record<string, unknown> = {}) => ({
  id: key, threadId: first.key, from, to, cc: [], bcc: [], subject: first.subject, date: when, bodyHtml: paragraphs.map((p) => `<p>${p}</p>`).join(''), bodyText: paragraphs.join('\n\n'),
  isUnread: false, isStarred: false, isDraft: false, hasAttachments: false, attachments: [], ...more,
})
const thread = {
  threadId: first.key, accountId: MAILBOX.id, mailboxEmail: MAILBOX.account_email, indexId: id(`thread:${first.key}`), subject: first.subject,
  messages: [
    message('wf-1', jordanAddress, [mayaAddress], at(-4, '16:20'), [
      'Hi Maya,',
      'Here are the homepage wireframes for desktop and mobile. The page leads with subscriptions, then the two cafés, then wholesale, as we agreed on the kickoff.',
      'Is that order still right for you?',
      'Jordan',
    ]),
    message(`${first.key}-last`, mayaAddress, [jordanAddress], at(0, '09:42'), [
      'Hi Jordan,',
      'These look great. The order is right: subscriptions first, then the cafés, then wholesale.',
      'Could the subscribe button be a bit bigger on phones? Most people find us on Instagram, so that’s the one they’ll tap. And can I see the shop before Thursday?',
      'Maya',
    ]),
    message('wf-draft', jordanAddress, [mayaAddress], at(0, '09:44'), [
      'Hi Maya,',
      'Glad the order works. I’ll make the subscribe button larger on phones and keep it in view as you scroll.',
      'The staging shop will be ready Wednesday afternoon, so you’ll have it before Thursday. I’ll send the link then.',
      'Jordan',
    ], { isDraft: true }),
  ],
  drafts: [],
  contact: { id: MAYA, full_name: 'Maya Okafor', email: first.from[1], job_title: 'Owner & Head Roaster', company: { id: companies.get('Larkspur Coffee'), name: 'Larkspur Coffee' } },
  metadata: { needs_reply: true, auto_classified: null, linked_capture_id: null },
}
screens.mail = {
  target: { type: 'mail', folder: 'inbox', threadId: first.key, title: 'Inbox' },
  answers: {
    ...base,
    '/api/account/email/threads': { threads: INBOX.map(threadRow), total: INBOX.length, page: 1, per_page: 50, has_more: false },
    'POST /api/account/email/threads/headers': { headers: Object.fromEntries(INBOX.map((m) => [id(`thread:${m.key}`), { subject: m.subject, snippet: m.snippet, from_name: m.from[0] }])) },
    [`/api/account/email/threads/${first.key}`]: thread,
    [`/api/account/email/threads/${first.key}/labels`]: { labels: [] },
    '/api/account/email/scheduled': { scheduled: [] },
    '/api/account/email/shares': { shares: [] },
    '/api/account/email/thread-shares/mine': { share: null },
    '/api/account/email/counts': { inbox_unread: 2, inbox_total: 10, starred: 2, sent: 48, drafts: 1, spam: 0, trash: 0, needs_reply: 2, review: 0 },
  },
}

// ── Team chat ───────────────────────────────────────────────────────────────

const channel = (key: string, name: string | null, more: Record<string, unknown> = {}) => ({
  id: id(`channel:${key}`), kind: 'channel', name, topic: null, team_id: null, dm_member_id: null, last_message_at: at(0, '10:18'), archived_at: null, unread: 0, mentions: 0, thread_unread: 0, thread_mentions: 0,
  notify: 'mentions', muted_until: null, can_manage: true, ...more,
})
const CHANNELS = [
  channel('larkspur', 'larkspur-relaunch', { topic: 'Site relaunch: design, shop and launch' }),
  channel('general', 'general', { unread: 3, last_message_at: at(0, '09:50') }),
  channel('design', 'design', { last_message_at: at(-1, '16:12') }),
  channel('tidewater', 'tidewater-lookbook', { unread: 1, last_message_at: at(0, '08:31') }),
  channel('dm-priya', null, { kind: 'dm', dm_member_id: PRIYA.id, last_message_at: at(0, '10:02'), can_manage: false }),
  channel('dm-owen', null, { kind: 'dm', dm_member_id: OWEN.id, unread: 1, last_message_at: at(0, '09:20'), can_manage: false }),
]
const said = (key: string, by: string, when: string, body: string, more: Record<string, unknown> = {}) => ({
  id: id(`message:${key}`), channel_id: CHANNELS[0].id, author_kind: 'member', author_member_id: by, agent_for_member_id: null, agent_name: null, in_reply_to: null, thread_root_id: null, client_id: null, body,
  mentions: [], mentions_agent: false, record_mentions: [], attachments: [], link_preview: null, created_at: when, edited_at: null, deleted_at: null, kind: 'message', call_id: null, email_share_id: null, guest_id: null,
  guest_name: null, poll_id: null, support_user_id: null, support_name: null, support_avatar_url: null, ...more,
})
const CHAT = [
  said('1', PRIYA.id, at(0, '09:51'), 'Maya wrote back on the wireframes. She likes the order and wants a bigger subscribe button on phones.'),
  said('2', OWEN.id, at(0, '09:53'), 'Easy. I can keep it pinned at the bottom of the screen while you scroll.'),
  said('3', JORDAN.id, at(0, '10:04'), 'Perfect. @Joseph what’s left before we can send her the staging shop?', { mentions_agent: true }),
  said('4', JORDAN.id, at(0, '10:05'), [
    'Three things are open on the Larkspur relaunch:',
    '',
    '1. Set up a Shopify staging store: Owen, due Wednesday',
    '2. Collect product photos: waiting on Maya, the reshoot is Saturday',
    '3. Write the menu copy: Theo’s second draft came in yesterday',
    '',
    'Maya asked to see the shop before Thursday, so the staging store comes first.',
  ].join('\n'), { author_kind: 'agent', author_member_id: null, agent_for_member_id: JORDAN.id, agent_name: 'Joseph', in_reply_to: id('message:3') }),
  said('5', OWEN.id, at(0, '10:11'), 'The store is up already, I’m only missing the subscription plans. I’ll have a link by Wednesday lunch.'),
  said('6', PRIYA.id, at(0, '10:18'), 'I’ll drop in placeholder photos so it doesn’t look empty.'),
]
const reaction = (message: string, member: string, emoji: string) => ({ message_id: id(`message:${message}`), member_id: member, emoji, active: true })
screens.teamchat = {
  target: { type: 'team_chat', channelId: CHANNELS[0].id },
  answers: {
    ...base,
    '/api/account/team-chat/channels': { channels: CHANNELS, threads: [], memberId: JORDAN.id, support: null },
    [`/api/account/team-chat/channels/${CHANNELS[0].id}/messages`]: {
      messages: CHAT,
      threads: [{ root_id: id('message:2'), channel_id: CHANNELS[0].id, reply_count: 2, last_reply_at: at(0, '09:58'), participant_ids: [PRIYA.id, JORDAN.id] }],
      reactions: [reaction('2', PRIYA.id, '🙌'), reaction('2', JORDAN.id, '🙌'), reaction('5', JORDAN.id, '🚀'), reaction('6', OWEN.id, '👍')],
      calls: [],
    },
  },
}

// ── A document ──────────────────────────────────────────────────────────────

const DOC = id('document:plan')
const PROJECT = { id: '5d9a1aec-1745-44aa-a684-463eeefc003d', name: 'Larkspur Coffee site relaunch' }
screens.doc = {
  target: { type: 'document', id: DOC, title: 'Larkspur launch plan' },
  answers: {
    ...base,
    [`/api/account/documents/${DOC}`]: {
      document: {
        id: DOC, title: 'Larkspur launch plan', slug: 'larkspur-launch-plan', type: 'doc', tags: [], frontmatter: {}, project_id: PROJECT.id, project_name: PROJECT.name, team_id: null, status: 'active',
        published_status: 'published', published_at: at(-2), is_pinned: true, sort_order: 0, revision: 12, canon_key: null, visibility: 'workspace', kind: null, created_at: at(-10), updated_at: at(0, '10:06'),
        content_json: null, created_by: JORDAN.id, created_by_name: 'Jordan Ellery', created_by_avatar: null, comment_count: 2, can_edit: true, can_delete: true, can_set_project: true, is_system: false, stale_sections: [],
        content: `The new Larkspur site goes live in the first week of the month, ahead of the holiday blend. This is what has to be true before then.

## What we’re launching

- A **home page** that leads with bean subscriptions, then the two cafés, then wholesale
- A **shop** on Shopify for subscriptions and one-off bags
- A short **wholesale form** that asks for weekly volume and location

## Who does what

| Work | Owner | Ready by |
| --- | --- | --- |
| Homepage design | Priya | Tuesday |
| Staging shop | Owen | Wednesday |
| Menu and wholesale copy | Theo | Thursday |
| Roastery photos | Maya | Saturday |

## Decisions

1. Ordering lives on Shopify. The café menus stay on the main site.
2. Wholesale prices stay off the page and go out after the form.

> “The big photos and the serif headlines. It feels like the cafés.” Maya, on the kickoff call

## Before we switch over

- [x] Audit the old site and its top pages
- [x] Agree on the homepage order
- [ ] Redirect the old URLs
- [ ] Test a subscription from start to finish
`,
      },
      draft: null,
    },
    [`/api/account/documents/${DOC}/comments`]: { comments: [] },
    [`/api/account/documents/${DOC}/actions`]: { actions: [] },
    [`/api/account/documents/${DOC}/backlinks`]: { backlinks: [] },
    '/api/account/suggestions': { suggestions: [] },
    '/api/account/projects': { projects: [PROJECT] },
    '/api/account/actions': { actions: [] },
  },
}

// ── The calendar ────────────────────────────────────────────────────────────

const event = (key: string, days: number, start: string, end: string, title: string, attendees: string[] = [], calendarName = 'Clients') => ({
  id: `site-${key}`, title, start: at(days, start), end: at(days, end), attendees, attendeeDetails: attendees.map((email) => ({ email, responseStatus: 'accepted' })), isAllDay: false, status: 'confirmed',
  organizer: MAILBOX.account_email, calendarName, accountId: MAILBOX.id, accountEmail: MAILBOX.account_email, accountColor: MAILBOX.color,
})
const EVENTS = [
  ...[0, 1, 2, 3, 4].map((d) => event(`standup-${d}`, d, '09:00', '09:30', 'Studio standup', [PRIYA.email, OWEN.email], 'Studio')),
  event('review', 0, '11:00', '12:00', 'Larkspur design review', ['maya@larkspurcoffee.example', 'theo@larkspurcoffee.example']),
  event('focus-1', 0, '14:00', '16:00', 'Focus: homepage design', [], 'Focus'),
  event('tidewater', 1, '10:30', '11:30', 'Tidewater lookbook check-in', ['hannah@tidewateroutfitters.example']),
  event('crit', 1, '14:00', '15:00', 'Design crit', [PRIYA.email], 'Studio'),
  event('brightline', 2, '10:00', '11:00', 'Brightline proposal', ['elena@brightlinedental.example', 'sam@brightlinedental.example']),
  event('shop', 2, '13:30', '14:30', 'Staging shop walkthrough', [OWEN.email], 'Studio'),
  event('focus-2', 3, '10:00', '12:00', 'Focus: type and color', [], 'Focus'),
  event('larkspur-2', 3, '13:00', '14:00', 'Larkspur weekly', ['maya@larkspurcoffee.example']),
  event('planning', 4, '11:00', '12:00', 'Plan next week', [PRIYA.email, OWEN.email], 'Studio'),
  event('retainer', 4, '14:00', '14:45', 'Retainer renewal with Marcus', ['marcus@tidewateroutfitters.example']),
]
screens.calendar = {
  target: { type: 'page', slug: 'calendar' },
  weeks: true,
  answers: { ...base, '/api/calendar/events': { events: EVENTS, provider: 'google' }, '/api/account/actions': { actions: [] } },
}

// ── A table and the deals board ─────────────────────────────────────────────

const table = (key: string, name: string, more: Record<string, unknown> = {}) => ({
  id: id(`table:${key}`), workspace_id: WORKSPACE, name, icon: null, description: null, owner_member_id: JORDAN.id, visibility: 'workspace', kind: 'table', is_default: false, record_kind: null, version: 8, position: 0,
  archived_at: null, created_at: at(-40), updated_at: at(0, '09:10'), can_edit: true, ...more,
})
const columnsOf = (tableKey: string, columns: [key: string, label: string, type: string, options?: string[], more?: Record<string, unknown>][]) =>
  columns.map(([key, label, field_type, options = [], more = {}], i) => ({ id: id(`column:${tableKey}:${key}`), table_id: id(`table:${tableKey}`), key, label, field_type, options, config: {}, position: i, deleted_at: null, ...more }))
const rowsOf = (tableKey: string, rows: [title: string, fields: Record<string, unknown>][]) =>
  rows.map(([title, custom_fields], i) => ({ id: id(`row:${tableKey}:${i}`), table_id: id(`table:${tableKey}`), title, custom_fields, position: i + 1, archived_at: null, created_at: at(-20 + i), updated_at: at(-1, '15:00'), stage_changed_at: at(-1 - i), closed_at: null }))

const STATUS = ['Planned', 'Shooting', 'Editing', 'Ready']
const shots = table('shots', 'Photo and content list')
const shotColumns = columnsOf('shots', [
  ['page', 'Page', 'select', ['Home', 'Shop', 'Cafés', 'Wholesale', 'About']],
  ['status', 'Status', 'select', STATUS],
  ['owner', 'Owner', 'person'],
  ['due', 'Due', 'date'],
  ['pieces', 'Pieces', 'number'],
  ['approved', 'Approved', 'checkbox'],
])
const shotRows = rowsOf('shots', [
  ['Hero: first pour of the day', { page: 'Home', status: 'Ready', owner: PRIYA.id, due: day(-1), pieces: 3, approved: true }],
  ['Subscription box, open', { page: 'Shop', status: 'Editing', owner: PRIYA.id, due: day(1), pieces: 4, approved: false }],
  ['Six bags, front and back', { page: 'Shop', status: 'Ready', owner: OWEN.id, due: day(0), pieces: 12, approved: true }],
  ['The bar at Alder Street', { page: 'Cafés', status: 'Shooting', owner: PRIYA.id, due: day(5), pieces: 6, approved: false }],
  ['The bar at Pier 9', { page: 'Cafés', status: 'Shooting', owner: PRIYA.id, due: day(5), pieces: 6, approved: false }],
  ['Maya at the roaster', { page: 'About', status: 'Ready', owner: JORDAN.id, due: day(-2), pieces: 5, approved: true }],
  ['Seasonal menu copy', { page: 'Cafés', status: 'Editing', owner: NOOR.id, due: day(2), pieces: 2, approved: false }],
  ['Wholesale page copy', { page: 'Wholesale', status: 'Editing', owner: NOOR.id, due: day(3), pieces: 1, approved: false }],
  ['Delivery van, morning route', { page: 'Wholesale', status: 'Planned', owner: OWEN.id, due: day(8), pieces: 3, approved: false }],
  ['How we roast, short film', { page: 'About', status: 'Planned', owner: PRIYA.id, due: day(12), pieces: 1, approved: false }],
  ['Holiday blend label', { page: 'Shop', status: 'Planned', owner: PRIYA.id, due: day(14), pieces: 2, approved: false }],
])
const names = Object.fromEntries([...members.map((m) => [m.id as string, m.display_name as string]), ...[...people.values()].map((c) => [c.id, c.full_name]), ...[...companies].map(([name, key]) => [key, name])])
screens.table = {
  open: { spec: { kind: 'tables', title: 'Tables', target: { type: 'data_table', id: shots.id, label: shots.name } }, from: 'demo' },
  answers: {
    ...base,
    '/api/account/tables': { tables: [shots] },
    [`/api/account/tables/${shots.id}`]: { table: { ...shots, columns: shotColumns } },
    [`/api/account/tables/${shots.id}/rows`]: { rows: shotRows, has_more: false, labels: names },
    [`/api/account/tables/${shots.id}/changes`]: { changes: [] },
    [`POST /api/account/tables/${shots.id}/rows`]: { rows: shotRows, has_more: false, labels: names },
  },
}

const STAGES = [
  { name: 'New', outcome: 'open' },
  { name: 'Talking', outcome: 'open' },
  { name: 'Proposal sent', outcome: 'open' },
  { name: 'Won', outcome: 'won' },
]
const deals = table('deals', 'Sales', { kind: 'pipeline', is_default: true })
const dealColumns = columnsOf('deals', [
  ['stage', 'Stage', 'select', STAGES.map((s) => s.name), { system: true, config: { outcomes: { Won: 'won' } } }],
  ['value', 'Value', 'currency', [], { system: true, config: { currency: 'USD' } }],
  ['company', 'Company', 'relation', [], { system: true, config: { target: 'company' } }],
  ['contacts', 'Contacts', 'relation', [], { system: true, config: { target: 'contact', multiple: true } }],
  ['expected_close', 'Expected close', 'date', [], { system: true }],
  ['owner', 'Owner', 'person', [], { system: true }],
])
const deal = (stage: string, value: number, company: string, contact: string | null, close: number, owner = JORDAN.id) => ({
  stage, value: { amount: value, currency: 'USD' }, company: companies.has(company) ? [companies.get(company)] : [], contacts: contact ? [contactId(contact)] : [], expected_close: day(close), owner,
})
const dealRows = rowsOf('deals', [
  ['Spring retainer', deal('New', 14000, 'Larkspur Coffee', 'Theo Lindqvist', 45)],
  ['Wholesale portal', deal('New', 9500, 'Larkspur Coffee', 'Rosa Delgado', 60, OWEN.id)],
  ['Store signage', deal('New', 4200, 'Tidewater Outfitters', 'Marcus Webb', 38, PRIYA.id)],
  ['Autumn campaign page', deal('Talking', 7800, 'Tidewater Outfitters', 'Hannah Brooks', 24)],
  ['Patient welcome kit', deal('Talking', 3600, 'Brightline Dental', 'Sam Patel', 30, PRIYA.id)],
  ['Brand and booking site', deal('Proposal sent', 32000, 'Brightline Dental', 'Elena Ruiz', 9)],
  ['Lookbook, second language', deal('Proposal sent', 2900, 'Tidewater Outfitters', 'Hannah Brooks', 12, NOOR.id)],
  ['Site relaunch', deal('Won', 28500, 'Larkspur Coffee', 'Maya Okafor', -14)],
  ['Six-month retainer', deal('Won', 18000, 'Tidewater Outfitters', 'Marcus Webb', -1)],
])
screens.deals = {
  open: { spec: { kind: 'pipelines', title: 'Deals', target: { type: 'data_table', id: deals.id, label: deals.name }, tab: 'board' }, from: 'demo' },
  answers: {
    ...base,
    '/api/account/pipelines': { pipelines: [{ id: deals.id, name: deals.name, is_default: true, visibility: 'workspace', stages: STAGES.map((s, position) => ({ name: s.name, kind: s.outcome, position })) }], default_id: deals.id },
    '/api/account/tables': { tables: [deals] },
    [`/api/account/tables/${deals.id}`]: { table: { ...deals, columns: dealColumns } },
    [`/api/account/tables/${deals.id}/rows`]: { rows: dealRows, has_more: false, labels: names },
    [`/api/account/tables/${deals.id}/changes`]: { changes: [] },
    [`POST /api/account/tables/${deals.id}/rows`]: { rows: dealRows, has_more: false, labels: names },
  },
}

// ── Folders ─────────────────────────────────────────────────────────────────

const folder = (key: string, name: string, parent: string | null = null) => ({ id: id(`folder:${key}`), name, parent_id: parent && id(`folder:${parent}`), created_by: JORDAN.id, created_at: at(-30), updated_at: at(-1, '16:00') })
const LARKSPUR = folder('larkspur', 'Larkspur Coffee')
const FOLDERS = [LARKSPUR, folder('photos', 'Roastery photos', 'larkspur'), folder('contracts', 'Contracts', 'larkspur'), folder('tidewater', 'Tidewater Outfitters'), folder('brightline', 'Brightline Dental'), folder('studio', 'Studio')]
const filed = (type: string, title: string, days: number, time: string, file?: { mime_type: string; size: number }) => ({
  type, id: id(`filed:${title}`), title, updated_at: at(days, time), filed_at: at(days - 1), ...(file ? { file: { storage_path: `demo/${id(`filed:${title}`)}`, user_id: JORDAN.user_id, ...file } } : {}),
})
screens.folders = {
  open: { spec: { kind: 'folders', title: 'Folders', target: { type: 'drive_folder', id: LARKSPUR.id, label: LARKSPUR.name } }, from: 'demo' },
  answers: {
    ...base,
    '/api/account/folders': { folders: FOLDERS },
    [`/api/account/folders/${LARKSPUR.id}`]: {
      folder: LARKSPUR,
      items: [
        filed('document', 'Larkspur launch plan', 0, '10:06'),
        filed('data_table', 'Photo and content list', 0, '09:10'),
        filed('document', 'Kickoff notes', -11, '11:02'),
        filed('spreadsheet', 'Launch budget', -2, '15:20'),
        filed('canvas', 'Homepage flow, desktop and phone', -3, '17:45'),
        filed('attachment', 'homepage-wireframes.pdf', -4, '16:18', { mime_type: 'application/pdf', size: 2_840_000 }),
        filed('attachment', 'menu-copy-draft-2.docx', -1, '17:24', { mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 64_000 }),
        filed('attachment', 'wholesale-price-sheet.xlsx', -5, '09:40', { mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 38_000 }),
      ],
    },
  },
}

// ── Flows ───────────────────────────────────────────────────────────────────

const flow = (key: string, name: string, description: string, trigger: [type: string, config?: Record<string, unknown>], ran: [days: number, time: string], enabled = true) => ({
  id: id(`flow:${key}`), workspace_id: WORKSPACE, name, description, enabled, trigger_type: trigger[0], trigger_config: trigger[1] ?? {}, actions: [{ type: 'run_skill', config: { mode: 'report' } }], team_id: null, team: null, bot: null,
  created_by: JORDAN.id, created_at: at(-40), updated_at: at(-6), flow_run: [{ id: id(`run:${key}`), status: 'success', fired_at: at(...ran) }],
})
const FLOWS = [
  flow('calls', 'Write up each client call', 'Summary, decisions and who does what, in the client’s folder', ['capture_processed'], [-3, '14:41']),
  flow('digest', 'Morning digest', 'What changed overnight and what is due today', ['schedule', { cadence: 'weekdays' }], [0, '08:00']),
  flow('supplier', 'Watch for the printer’s reply', 'Tells the design channel when proofs are ready', ['email_received'], [-4, '09:06']),
  flow('update', 'Friday client update', 'Drafts a short update for every open project', ['schedule', { cadence: 'weekly' }], [-3, '15:00']),
  flow('requests', 'Collect website requests', 'Lists what clients ask for in the larkspur-relaunch channel', ['chat_message'], [0, '09:52']),
  flow('docs', 'Check new docs for a due date', 'Asks the author when a plan has none', ['document_created'], [-2, '12:12']),
  flow('invoice', 'Invoice reminder draft', 'Drafts a polite reminder on the first of the month', ['schedule', { cadence: 'monthly' }], [-27, '09:00'], false),
]
screens.flows = {
  target: { type: 'page', slug: 'flows' },
  answers: {
    ...base,
    '/api/account/flows/paused': { paused_flows: [] },
    'POST /api/account/views/query': { data: FLOWS, total: FLOWS.length, page: 1, per_page: 50, has_more: false },
  },
}

// ── Skills ──────────────────────────────────────────────────────────────────

const skill = (slug: string, description: string, by: { user_id?: unknown; display_name?: unknown }, more: Record<string, unknown> = {}) => ({
  id: id(`skill:${slug}`), name: slug, icon: null, color: null, description, category: 'skill', slug, is_system: false, is_default: false, visibility: 'workspace', created_by: by.user_id, fork_count: 0, forked_from: null,
  author_name: by.display_name, author_avatar_url: null, marketplace_category: null, featured: false, created_at: at(-25), ...more,
})
const SKILLS = [
  skill('client-update', 'A Friday update in five lines: done, next, waiting on you, dates, one question.', JORDAN),
  skill('discovery-call', 'The questions we ask on a first call, and what a good answer sounds like.', JORDAN),
  skill('proposal', 'Scope, phases, price and what is not included, in our words and order.', JORDAN),
  skill('launch-checklist', 'Everything to check before a site goes live, from redirects to the test order.', OWEN),
  skill('wireframe-review', 'How to read a wireframe with a client: order first, words second, looks last.', PRIYA),
  skill('photo-brief', 'A one-page brief for a photographer: shots, light, sizes and the day’s order.', PRIYA),
  skill('retainer-renewal', 'Look back at six months of work, then write the renewal note.', JORDAN, { visibility: 'personal' }),
  skill('tone-check', 'Read a page against the client’s tone of voice and mark what is off.', NOOR),
]
screens.skills = {
  open: { spec: { kind: 'library', title: 'Agents & skills', tab: 'skills' }, from: 'demo' },
  answers: { ...base, '/api/account/skills': { skills: SKILLS }, '/api/account/agents': { agents: [] }, '/api/marketplace/library': { items: [] } },
}

// ── Booking links ───────────────────────────────────────────────────────────

const WORKDAY = [{ start: '09:00', end: '17:00' }]
const bookingLink = (slug: string, title: string, duration_minutes: number, more: Record<string, unknown> = {}) => ({
  id: id(`booking:${slug}`), url: `https://nativeintelligence.dev/book/jordan-ellery/${slug}`, profile: 'jordan-ellery', slug, purpose: 'meeting', title, description: null, duration_minutes, buffer_before_minutes: 0, buffer_after_minutes: 10,
  notice_minutes: 240, window_days: 30, daily_cap: null, weekly_hours: null, time_zone: null, date_overrides: null, form_id: null, form_rule: null, form_refusal: null, questions: [], video: true, call_here: false, location: null, ask_first: false,
  host_mode: 'one', hosts: [JORDAN.user_id], active: true, can_edit: true, ...more,
})
const team = [JORDAN, PRIYA, OWEN].map((m) => m.user_id)
screens.booking = {
  target: { type: 'page', slug: 'availability' },
  scroll: '#booking-handle',
  answers: {
    ...base,
    '/api/account/availability': { hours: { time_zone: 'America/New_York', follows_you: true, weekly: [[], WORKDAY, WORKDAY, WORKDAY, WORKDAY, [{ start: '09:00', end: '13:00' }], []], overrides: {}, saved: true }, sharing: 'busy_only' },
    '/api/account/availability/calendars': {
      accounts: [{ id: MAILBOX.id, provider: 'google', account_email: MAILBOX.account_email, error: null, calendars: ['Clients', 'Studio', 'Focus'].map((name, i) => ({ id: `cal-${i}`, name, color: null, primary: i === 0, counts: true, counts_by_default: true })) }],
    },
    '/api/account/booking-links': {
      links: [
        bookingLink('intro', 'Intro call', 30),
        bookingLink('design-review', 'Design review', 45),
        bookingLink('project-kickoff', 'Project kickoff', 60, { host_mode: 'all', hosts: team, url: 'https://nativeintelligence.dev/book/fernhill/project-kickoff', profile: 'fernhill' }),
        bookingLink('website-help', 'Website help', 20, { host_mode: 'any', hosts: team.slice(1), url: 'https://nativeintelligence.dev/book/fernhill/website-help', profile: 'fernhill' }),
        bookingLink('studio-visit', 'Studio visit', 60, { ask_first: true, video: false, location: 'Fernhill Studio' }),
      ],
      handles: { me: 'jordan-ellery', workspace: 'fernhill' }, can_manage: true, user_id: JORDAN.user_id,
    },
  },
}

// ── Search rankings ─────────────────────────────────────────────────────────

const TRACKER = id('tracker:larkspur')
const CHECKED = at(0, '07:30')
const check = (days: number, key: string) => ({
  id: id(`check:${key}`), tracker_id: TRACKER, trigger: 'scheduled', status: 'completed', keywords_total: 10, keywords_checked: 10, checks_total: 10, checks_collected: 10, estimate_usd: 0.02, cost_usd: 0.01, error: null, note: null, started_by: null,
  scheduled_for: at(days, '07:30'), created_at: at(days, '07:30'), started_at: at(days, '07:30'), completed_at: at(days, '07:31'),
})
const tracker = {
  id: TRACKER, domain: 'larkspurcoffee.example', location_code: 2840, language_code: 'en', location_name: null, devices: 'mobile', serp_depth: 50, schedule: { interval: 'weekly', weekday: 1, hour: 7, minute: 30, time_zone: 'America/New_York' },
  next_check_at: at(7, '07:30'), last_checked_at: CHECKED, paused: false, skip_reason: null, skip_message: null, keyword_count: 10, created_by: JORDAN.user_id, created_at: at(-70), latest_run: check(0, 'now'),
}
const KEYWORDS: [keyword: string, now: number, before: number | null, page: string][] = [
  ['larkspur coffee', 1, 1, '/'],
  ['coffee roaster near me', 4, 7, '/'],
  ['fresh roasted coffee beans', 6, 11, '/shop'],
  ['coffee bean subscription', 9, 18, '/subscriptions'],
  ['wholesale coffee beans', 12, 10, '/wholesale'],
  ['holiday coffee blend', 14, null, '/shop/holiday-blend'],
  ['single origin coffee', 17, 23, '/shop'],
  ['coffee gift box', 21, 20, '/shop'],
  ['cafe with wifi', 26, 34, '/cafes'],
  ['pour over coffee guide', 31, 31, '/journal'],
]
const keywordRows = KEYWORDS.map(([keyword, position, previous, page], i) => ({
  id: id(`keyword:${keyword}`), keyword, pinned: i < 1, created_at: at(-70), desktop: null, google_serp_url: `https://www.google.com/search?q=${encodeURIComponent(keyword)}`,
  mobile: {
    device: 'mobile', status: 'ranked', position, previous_position: previous, change: previous === null ? null : previous - position, movement: previous === null ? 'new' : previous > position ? 'up' : previous < position ? 'down' : 'same',
    ranking_url: `https://larkspurcoffee.example${page}`, serp_features: [], checked_at: CHECKED,
  },
}))
const under = (n: number) => KEYWORDS.filter(([, position]) => position <= n).length
const moved = (up: boolean) =>
  keywordRows
    .filter((k) => (up ? (k.mobile.change ?? 0) > 0 : (k.mobile.change ?? 0) < 0))
    .map((k) => ({ keyword_id: k.id, keyword: k.keyword, position: k.mobile.position, previous_position: k.mobile.previous_position, change: k.mobile.change }))
    .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0))
const mean = Math.round((KEYWORDS.reduce((sum, [, position]) => sum + position, 0) / KEYWORDS.length) * 10) / 10
const AVERAGES = [27.4, 25.1, 24.8, 21.9, 20.2, 17.6, mean]
const COST = { keyword_count: 10, devices: 'mobile', serp_depth: 50, searches_per_read: 10, reads_per_check: { min: 1, max: 2 }, per_check_usd: 0.02, schedule: 'weekly', checks_per_month: 4, monthly_usd: 0.08 }
screens.rankings = {
  open: { spec: { kind: 'seo_rankings', title: 'Rankings' }, seed: { at: { type: 'seo_rank_tracker', id: TRACKER, label: tracker.domain } }, from: 'demo' },
  answers: {
    ...base,
    '/api/account/seo/spend': { spent_dollars: 0.4, cap_dollars: 10, resets_at: at(14), configured: true, can_buy: true, refusal: null },
    '/api/account/seo/locations': { locations: [{ code: 2840, name: 'United States', languages: [{ code: 'en', name: 'English' }] }] },
    '/api/account/seo/rank/trackers': { trackers: { rows: [tracker], next_offset: null }, default_domain: tracker.domain, configured: true, limits: { max_trackers: 20, max_keywords_per_tracker: 500, max_keywords_per_add: 100, min_depth: 10, max_depth: 100, default_depth: 50, default_devices: 'mobile', default_schedule: 'weekly' } },
    // One cost for a new tracker's form, and the same before and after for a saved one.
    'POST /api/account/seo/rank/estimate': { estimate: COST, before: COST, after: COST, raises_cost: false },
    [`/api/account/seo/rank/trackers/${TRACKER}`]: {
      tracker,
      summaries: [{
        device: 'mobile', tracked: 10, checked: 10, ranking: 10, not_found: 0, top3: under(3), top10: under(10), top100: 10, average_position: mean, improved: moved(true).length, declined: moved(false).length,
        unchanged: keywordRows.filter((k) => k.mobile.movement === 'same').length, new_rankings: 1, lost_rankings: 0, movers: { up: moved(true), down: moved(false) },
      }],
    },
    [`/api/account/seo/rank/trackers/${TRACKER}/keywords`]: { rows: keywordRows, next_offset: null },
    [`/api/account/seo/rank/trackers/${TRACKER}/runs`]: { rows: AVERAGES.map((_, i) => check(-7 * i, `${i}`)), next_offset: null },
    [`/api/account/seo/rank/trackers/${TRACKER}/history`]: {
      trend: [{ device: 'mobile', points: AVERAGES.map((average_position, i) => ({ run_id: id(`check:${i}`), checked_at: at(-7 * (AVERAGES.length - 1 - i), '07:30'), keywords_total: 10, checked: 10, found: 10, top3: 1, top10: Math.min(4, 1 + Math.floor(i / 2)), top100: 10, average_position })) }],
    },
  },
}

// ── Written out ─────────────────────────────────────────────────────────────

const only = process.argv.slice(2)
for (const [name, { open = null, target = null, then, scroll, weeks, answers }] of Object.entries(screens)) {
  if (only.length && !only.includes(name)) continue
  const out = JSON.stringify({ open, target, ...(then ? { then } : {}), ...(scroll ? { scroll } : {}), ...(weeks ? { weeks } : {}), asOf: AS_OF, answers } satisfies Recording)
  const real = [...new Set(out.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [])].filter((e) => !/\.(test|example)$/i.test(e))
  if (real.length) throw new Error(`${name}: refusing to save, it holds ${real.length} address(es) outside .test/.example`)
  writeFileSync(join(DIR, `${name}.json`), out)
  console.log(`${name}: ${out.length} bytes`)
}
