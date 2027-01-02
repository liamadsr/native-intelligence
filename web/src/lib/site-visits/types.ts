/** Visitors (migration 768): the limits and the shapes the server and the screens share. Client-safe and pure. */

export const VISITS = {
  /** A visit ends after this long without a word from the page. */
  quietMs: 30 * 60_000,
  /** "Right now": we heard from the page this lately. */
  nowMs: 60_000,
  bytes: 2048,
  perMinute: 300,
  viewsPerDay: 50_000,
  /** More pages than this in a minute is no person. */
  pagesPerMinute: 60,
  /** One visit's pages, at most. */
  views: 300,
  flushMs: 2_000,
  /** Different pages and sources a day's totals hold for visitors whose visits we don't keep. */
  keysPerDay: 500,
  totalsDays: 730,
} as const

export const TOUCHES = ['booked', 'form', 'chat', 'called'] as const
/** How somebody got in touch. In this order where one word has to do. */
export type Touch = (typeof TOUCHES)[number]
export const TOUCH_LABEL: Record<Touch, string> = { chat: 'Chat', form: 'Form', booked: 'Booked', called: 'Tapped Call' }
export const KEEP_DAYS = [30, 90, 180, 365] as const

/** What a page's opening of itself has: the website's line sends these, and nothing else is read. */
export interface Did {
  what: 'called' | 'form' | 'chat' | 'booked'
  at: string
}

// ── What the Visitors page is handed ─────────────────────────────────────────

export const RANGES = ['week', 'month', 'year'] as const
export type Range = (typeof RANGES)[number]

/** A person in a list. */
export interface VisitRow {
  id: string
  name: string | null
  /** "Maya Torres", "Someone near New York". */
  who: string
  line: string
  touch: Touch | null
  at: string
  /** "2027-01-05", in the business's own days. */
  day: string
}
export interface NowRow {
  id: string
  name: string | null
  who: string
  line: string
  reading: string
  seconds: number
  state: 'waiting' | 'chat' | null
}
export interface SourceRow {
  key: string
  people: number
  touched: number
}
export interface PageRow {
  path: string
  title: string | null
  people: number
  touched: number
  typical: number | null
}
export interface Counted {
  visits: number
  people: number
  touched: number
  typical: number | null
  how: Partial<Record<Touch, number>>
  leftOut: number
  days: Array<{ day: string; visits: number; missed: boolean }>
  sources: SourceRow[]
  pages: PageRow[]
  first: PageRow[]
  places: Array<{ name: string; people: number }>
  devices: Partial<Record<'phone' | 'computer' | 'tablet', number>>
  /** The same number of days before these; null when they weren't all counted. */
  earlier: { people: number; touched: number } | null
}
export interface YearCounted {
  visits: number
  touched: number
  typical: number | null
  months: Array<{ month: string; visits: number; google: boolean }>
  /** The month counting began: "2026-11". */
  since: string
  stoodOut: Array<{ month: string; title: string; line: string }>
}

export type VisitorsState = 'no_website' | 'no_line' | 'ask' | 'later' | 'empty' | 'on' | 'stopped'
export interface VisitorsView {
  /** The workspace may count at all; without it the page has no Visitors tab. */
  on: boolean
  canChange: boolean
  agent: string
  state: VisitorsState
  website: string | null
  zone: string
  since: string | null
  stoppedAt: string | null
  keepDays: number
  /** When the website was last heard from. */
  seenAt: string | null
  /** The line is gone from it: since when, and how many a day it usually had. */
  gone: { since: string | null; usual: number | null; chat: boolean } | null
  /** Today has more page views than are kept one by one. */
  full: boolean
  /** The website's code is on GitHub and this member connected it: only they can have it changed. */
  github: boolean
  privacyUrl: string | null
  /** Older months come from Google Analytics; `broken`: it was chosen, and its connection no longer works. */
  google: 'on' | 'broken' | null
  now: { people: number; waiting: number }
  touchedRows: VisitRow[]
  counted: Counted | null
  year: YearCounted | null
}
export interface SourceView {
  key: string
  from: string
  to: string
  counted: Counted
  /** Everybody's typical visit, to set this one beside. */
  everyone: number | null
  /** What was typed into Google, for everyone together; null where Search Console isn't connected. */
  words: Array<{ words: string; shown: number; clicks: number }> | null
}
export interface VisitStep {
  at: string
  kind: 'came' | 'page' | 'called' | 'form' | 'chat' | 'booked'
  title: string
  line: string | null
  /** For how they came: the source's key. */
  source?: string
  /** For a page, in seconds. */
  seconds: number | null
  open: boolean
}
export interface VisitView {
  id: string
  name: string | null
  who: string
  /** On the website this minute, and on which page. */
  reading: string | null
  lastAt: string
  source: string
  pages: number
  seconds: number
  near: string | null
  using: string | null
  contactId: string | null
  lead: boolean
  threadId: string | null
  /** When it is deleted; null for somebody with a name. */
  until: string | null
  zone: string
  canDelete: boolean
  /** This visit alone: the days below hold that person's others too. */
  own: VisitStep[]
  /** The one before it. */
  before: { at: string; source: string } | null
  days: Array<{ day: string; steps: VisitStep[] }>
}
