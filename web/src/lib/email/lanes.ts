/**
 * Mail's lanes: which one an email is in, and what its line says. Pure, for
 * the server and the page alike. The rows come from lane-store.ts.
 *
 * An email is in one lane. Needs you comes first: it borrows an email from its
 * own lane for as long as someone waits on the person. Then, in this order:
 *   1. where the person put the email (one that looks like phishing: Everything else)
 *   2. who they always want in a lane (an address before a domain)
 *   3. a lane they described in plain words, when the app read it as fitting
 *   4. a teammate (Team), someone at a company in Contacts (Customers)
 *   5. Everything else
 */
import { currentThreadTrust } from './trust-state'

export const BUILTIN_LANES = ['customers', 'team', 'other'] as const
export type BuiltinLane = (typeof BUILTIN_LANES)[number]

/** A mail_lane row. */
export interface LaneRow {
  id: string
  kind: 'own' | BuiltinLane
  name: string | null
  rule: string | null
  people: string[]
  domains: string[]
  position: number
}

/** A lane as Mail shows it. `id`: `needs`, a builtin's name, or a mail_lane id. */
export interface Lane {
  id: string
  name: string
  own: boolean
}

export const LANE_NAMES: Readonly<Record<'needs' | BuiltinLane, string>> = {
  needs: 'Needs you',
  customers: 'Customers',
  team: 'Team',
  other: 'Everything else',
}

/** What is known of the people who write: teammates, and the domains and addresses of companies in Contacts. */
export interface LanePeople {
  teamEmails: ReadonlySet<string>
  teamDomains: ReadonlySet<string>
  customerEmails: ReadonlySet<string>
  customerDomains: ReadonlySet<string>
}

export interface LaneThread {
  from_email: string | null
  auto_classified?: string | null
  needs_reply?: boolean | null
  important_reason?: string | null
  important_at?: string | null
  is_unread?: boolean | null
  provider_message_id?: string | null
  trust?: string | null
  trust_message_id?: string | null
  lane?: string | null
  lane_by?: string | null
  /** A reply is written and waits for the person. */
  held?: boolean
}

/** The lanes in order: Needs you, Customers, Team, the person's own, Everything else last. */
export function lanesOf(rows: readonly LaneRow[]): Lane[] {
  const own = rows
    .filter((r) => r.kind === 'own' && r.name)
    .sort((a, b) => a.position - b.position)
    .map((r): Lane => ({ id: r.id, name: r.name!, own: true }))
  const builtin = (id: 'needs' | BuiltinLane): Lane => ({ id, name: LANE_NAMES[id], own: false })
  return [builtin('needs'), builtin('customers'), builtin('team'), ...own, builtin('other')]
}

const laneIdOf = (row: LaneRow) => (row.kind === 'own' ? row.id : row.kind)
const lower = (v: string | null | undefined) => v?.trim().toLowerCase() ?? ''
export const domainOf = (email: string | null | undefined) => lower(email).split('@')[1] ?? ''

/** The person's own rules for a sender: an address before a domain, whichever lane has it. */
export function ruledLane(email: string | null, rows: readonly LaneRow[]): string | null {
  const address = lower(email)
  if (!address) return null
  const byAddress = rows.find((r) => r.people.includes(address))
  if (byAddress) return laneIdOf(byAddress)
  const domain = domainOf(address)
  const byDomain = domain ? rows.find((r) => r.domains.includes(domain)) : undefined
  return byDomain ? laneIdOf(byDomain) : null
}

/** An opened important email leaves Needs you seven days after it came, as it leaves Incoming. */
export const IMPORTANT_READ_DAYS = 7

const BULK = new Set(['newsletter', 'notification', 'transactional'])
export const isBulk = (t: Pick<LaneThread, 'auto_classified'>) => BULK.has(t.auto_classified ?? '')

/** Someone waits on the person: a reply is owed or written, or the email matters. Never one that looks like phishing. */
export function needsYou(t: LaneThread, nowMs = Date.now()): boolean {
  if (currentThreadTrust(t) === 'suspicious') return false
  if (t.held || t.needs_reply) return true
  if (!t.important_reason) return false
  return !!t.is_unread || (!!t.important_at && nowMs - Date.parse(t.important_at) < IMPORTANT_READ_DAYS * 86_400_000)
}

/** The email's own lane, Needs you aside. */
export function homeLane(t: LaneThread, rows: readonly LaneRow[], people: LanePeople): string {
  const exists = (id: string | null | undefined): id is string => !!id && ((BUILTIN_LANES as readonly string[]).includes(id) || rows.some((r) => r.kind === 'own' && r.id === id))
  if (t.lane_by === 'person' && exists(t.lane)) return t.lane
  // It may only say it is from a teammate or a customer.
  if (currentThreadTrust(t) === 'suspicious') return 'other'
  const ruled = ruledLane(t.from_email, rows)
  if (ruled) return ruled
  if (exists(t.lane)) return t.lane
  const address = lower(t.from_email)
  const domain = domainOf(address)
  if (people.teamEmails.has(address) || people.teamDomains.has(domain)) return 'team'
  // A company's receipts and newsletters aren't a customer writing.
  if (!isBulk(t) && (people.customerEmails.has(address) || people.customerDomains.has(domain))) return 'customers'
  return 'other'
}

export function laneOf(t: LaneThread, rows: readonly LaneRow[], people: LanePeople, nowMs = Date.now()): string {
  return needsYou(t, nowMs) ? 'needs' : homeLane(t, rows, people)
}

/** Everything else, in groups. `mail` has no heading of its own when it is the only one. */
export type OtherGroup = 'mail' | 'updates' | 'newsletters' | 'junk'
export const OTHER_GROUPS: ReadonlyArray<{ id: OtherGroup; label: string }> = [
  { id: 'mail', label: 'Other mail' },
  { id: 'updates', label: 'Receipts and updates' },
  { id: 'newsletters', label: 'Newsletters' },
  { id: 'junk', label: 'Junk' },
]

export function otherGroup(t: LaneThread & { folder?: string | null }): OtherGroup {
  if (t.folder === 'spam' || currentThreadTrust(t) === 'suspicious') return 'junk'
  if (t.auto_classified === 'newsletter') return 'newsletters'
  return isBulk(t) ? 'updates' : 'mail'
}

/** The ask, only while it is about the email's newest message. */
export function currentAsk(t: { ask?: string | null; ask_message_id?: string | null; provider_message_id?: string | null }): string | null {
  return t.ask && t.ask_message_id && t.ask_message_id === t.provider_message_id ? t.ask : null
}

// ── Settings ───────────────────────────────────────────────

export interface MailSettings {
  /** Archive receipts and updates in the morning. */
  tidy: boolean
  /** Move junk to Spam. */
  junk: boolean
  /** Bring an email back if nobody answers, after this many days. Null: never. */
  followup_days: number | null
  /** Keep the menu and the chat open in Mail. */
  keep_open: boolean
}

export const MAIL_SETTINGS_DEFAULT: MailSettings = { tidy: true, junk: true, followup_days: 3, keep_open: false }

/** The keys a change names, checked; null when one is wrong or there are none. */
export function parseMailSettingsPatch(body: unknown): Partial<MailSettings> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const out: Partial<MailSettings> = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'tidy' || key === 'junk' || key === 'keep_open') {
      if (typeof value !== 'boolean') return null
      out[key] = value
    } else if (key === 'followup_days') {
      if (value !== null && !(Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 30)) return null
      out.followup_days = value as number | null
    } else return null
  }
  return Object.keys(out).length ? out : null
}

// ── A lane the person writes ───────────────────────────────

export const LANES_OWN_MAX = 12
const oneLine = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** A new lane: a name and, in plain words, what goes in it. Null when either is missing or too long. */
export function parseLane(body: unknown): { name: string; rule: string } | null {
  const b = body as { name?: unknown; rule?: unknown } | null
  const name = oneLine(b?.name)
  const rule = oneLine(b?.rule)
  return name && name.length <= 40 && rule && rule.length <= 300 ? { name, rule } : null
}

export interface LaneChange {
  name?: string
  rule?: string
  people?: string[]
  domains?: string[]
}

/** What changes about a lane. The app's own lanes keep their names and take only who always goes there. Null when any of it is wrong. */
export function parseLaneChange(body: unknown, { own }: { own: boolean }): LaneChange | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { name?: unknown; rule?: unknown; always?: unknown }
  const out: LaneChange = {}
  if (b.name !== undefined || b.rule !== undefined) {
    if (!own) return null
    if (b.name !== undefined) {
      out.name = oneLine(b.name)
      if (!out.name || out.name.length > 40) return null
    }
    if (b.rule !== undefined) {
      out.rule = oneLine(b.rule)
      if (!out.rule || out.rule.length > 300) return null
    }
  }
  if (b.always !== undefined) {
    if (!Array.isArray(b.always) || b.always.length > 500) return null
    const people = new Set<string>()
    const domains = new Set<string>()
    for (const entry of b.always) {
      const v = lower(typeof entry === 'string' ? entry : '').replace(/^@/, '')
      if (/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(v) && v.length <= 320) people.add(v)
      else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && v.length <= 253) domains.add(v)
      else return null
    }
    out.people = [...people]
    out.domains = [...domains]
  }
  return Object.keys(out).length ? out : null
}
