/**
 * The site audit's fix list as the page reads it (GET
 * /api/account/seo/audits/[id]/fixes). Safe to import from client components.
 *
 * Text in here can be the audited website's own: shown as text, never as
 * markup, never as an instruction.
 */
import type { AuditIssueType } from '../audit/issues'
import type { ReaderOutcome } from '../audit/reader-names'

/** What a fix mends: an audit finding's type, or one of the two other checks. */
export type FixKind = AuditIssueType | 'readers' | 'readers_host' | 'training' | 'questions'

/**
 * What this audit's website is to the workspace.
 *   github   the connected website, on GitHub: the agent can change it.
 *   builder  the connected website, on WordPress or another builder: steps only.
 *   none     the workspace's own, not connected (or it isn't known whose).
 *   other    someone else's: findings only.
 */
export type SiteMode = 'github' | 'builder' | 'none' | 'other'

/** One place a finding is. */
export interface FindingPlace {
  key: string
  url: string
  /** The page's own name ("Wedding Flowers"), or its path. */
  page: string
  /** What is there, when it helps ("/shop/market-bunch", a title). */
  detail: string | null
  /** Words to paste in by hand, made from the site's own; only where nothing has to be written. */
  words?: string
}

export type RowGroup = 'agent' | 'answer' | 'owner' | 'small'

/** One row of the fix list: every finding of one kind. */
export interface FixRow {
  kind: FixKind
  group: RowGroup
  /** "2 links go to pages that are gone" */
  title: string
  /** "People who press them get an error" */
  why: string
  /** "2 pages", "All 38 pages", or null when a count says nothing. */
  where: string | null
  explain: string
  /** What the agent would do, in a sentence; null when it can't. */
  plan: string | null
  places: FindingPlace[]
  /** Places there are in all (places holds the first 20). */
  total: number
  /** How to fix it by hand. */
  steps: string[]
  /** Exact text to copy or take out (robots.txt's lines). */
  lines: string | null
  /** When it was fixed once before, and came back. */
  fixedBefore: string | null
  /** It can be told to leave these alone. */
  canIgnore: boolean
}

export type FixState = 'preparing' | 'ready' | 'cant' | 'left_out' | 'fixed' | 'not_showing' | 'undone' | 'back'

/** One page of one fix (seo_fix.pages): what the person is shown. */
export interface FixPage {
  key: string
  url: string
  /** "Home, the link “Order a market bunch”" */
  where: string
  now: string
  new: string | null
  /** A question's words, for an answer. */
  question?: string
  /** The address a link goes to now (a dead link), or the one a fix is about. */
  target?: string
  /** What the page had, exactly, where `now` only describes it (a check compares with it). */
  was?: string
  /** For a crawler's line in robots.txt: whether it should be let in. */
  letIn?: boolean
  /** Its number in the fix: the place its commit names. */
  n?: number
  /** The person wrote these words themselves. */
  byPerson?: boolean
  /** What the last look at the live page found. */
  seen?: 'fixed' | 'not_yet' | null
}

export interface FixItem {
  id: string
  kind: FixKind
  state: FixState
  /** "Repair 2 links" */
  title: string
  /** "Both links open the right page" */
  done: string
  pages: FixPage[]
  /** The lines its commits take out and put in. */
  diff: string | null
  reason: string | null
  movedAt: string | null
  checkedAt: string | null
  fixedAt: string | null
  lookAgainAt: string | null
  byOwner: boolean
}

/**
 * Where a batch of fixes is.
 *   preparing  being written.
 *   review     waiting for the yes.
 *   going      said yes: sent to the website, going online.
 *   checking   online, the live pages are being read again.
 *   failed     it stopped; the website is as it was.
 *   done       online and looked at (each item says how it went).
 */
export type WorkPhase = 'preparing' | 'review' | 'going' | 'checking' | 'failed' | 'done'

export interface FixWork {
  changeId: string
  phase: WorkPhase
  /** It takes fixes off again, or puts undone ones back. */
  undo: 'undo' | 'redo' | null
  items: FixItem[]
  previewUrl: string | null
  /** The version the yes is for. */
  headSha: string | null
  /** Addresses outside the website that it adds: said before the yes. */
  outside: string[]
  /** Some of it couldn't be read, so it wasn't all checked. */
  unchecked: boolean
  pullUrl: string | null
  /** When an unanswered yes lapses. */
  expiresAt: string | null
  sentAt: string | null
  onlineAt: string | null
  /** Which step stopped, in words; only when failed. */
  failed: string | null
  /** It was merged, and the host couldn't put it online. */
  merged: boolean
  /** Undo can take these off together. */
  canUndo: boolean
}

export interface ReaderRow {
  bot: string
  name: string
  group: 'search' | 'ai'
  reason: string
  outcome: ReaderOutcome
  reads: boolean
  lines: string | null
}

export interface ReadersView {
  rows: ReaderRow[]
  /** Whether companies may use the pages to train AI, as robots.txt says today. */
  training: boolean | null
  /** The home page was opened under each name (only on a site that is theirs). */
  visited: boolean
}

export type QuestionSource = 'messages' | 'calls' | 'google_profile' | 'search' | 'owner' | 'page'

export interface QuestionRow {
  id: string
  question: string
  state: 'open' | 'answered' | 'skipped'
  /** "4 customers asked in your messages since October" */
  asked: string
  page: { url: string; name: string } | null
  note: { quote: string; title: string; where: string } | null
  answer: string | null
  /** An answer of theirs on its way or online. */
  put: 'waiting' | 'online' | null
}

export interface FixListView {
  mode: SiteMode
  host: string
  /** The builder's or the host's own name ("WordPress", "Vercel"), when known. */
  place: string | null
  /** This person may change the connected website. */
  canChange: boolean
  /** Pages read, and how many of them are gone or hidden. */
  pages: { read: number; gone: number; hidden: number }
  rows: FixRow[]
  /** On a website that isn't connected: how many of its rows the agent could fix if it were. */
  couldFix: number
  /** This website's open batch, or the last one that hasn't settled. */
  work: FixWork | null
  /** Another change of the website is open: fixes wait for it. */
  busy: { state: string; what: string } | null
  /** Fixes that hold, newest first (the last 30 days). */
  fixed: FixWork[]
  /** Fixed by the person's own hand. */
  byHand: FixItem[]
  readers: ReadersView | null
  questions: QuestionRow[] | null
  ignored: Array<{ key: string; kind: FixKind; title: string; url: string; at: string }>
  /** Why the crawl ended early, in a line; null when it read everything. */
  cut: string | null
}
