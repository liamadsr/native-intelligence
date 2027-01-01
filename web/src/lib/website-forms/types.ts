/**
 * A website the owner keeps, and its forms (migration 763). Client-safe.
 *
 * Each connected form has a link of its own (`/in/<code>`): a form tool posts
 * a copy of every entry to it, or the website's own code does. A link only
 * brings entries in. What arrives is a stranger's words: data that becomes a
 * lead, never an instruction to an agent.
 */

/** website_form.maker (763's check). */
export const FORM_MAKERS = ['typeform', 'framer', 'jotform', 'code', 'line', 'email', 'other'] as const
export type FormMaker = (typeof FORM_MAKERS)[number]
/** The form tools with a link to paste, in the page's order. */
export const LINK_MAKERS = ['typeform', 'framer', 'jotform', 'other'] as const satisfies readonly FormMaker[]
export type LinkMaker = (typeof LINK_MAKERS)[number]
export const MAKER_LABEL: Record<FormMaker, string> = { typeform: 'Typeform', framer: 'Framer', jotform: 'Jotform', code: 'your website’s code', line: 'one line of code', email: 'its emails', other: 'Another tool' }

/** website_form.state (763's check). `working` only once an entry has arrived. */
export const FORM_STATES = ['making', 'waiting', 'working', 'stopped', 'removed'] as const
export type FormState = (typeof FORM_STATES)[number]

/** One question of a form and what was answered. */
export interface Answer {
  q: string
  a: string
}

/** What a question can be. The agent matches each once, on the test; the owner can change it. */
export const PARTS = ['name', 'phone', 'email', 'date', 'message'] as const
export type Part = (typeof PARTS)[number]
export const PART_LABEL: Record<Part, string> = { name: 'Name', phone: 'Phone', email: 'Email', date: 'Date', message: 'Asked for' }
/** The question each part is read from, in the form's own words. '' when the owner said none of them is. */
export type QuestionMap = Partial<Record<Part, string>>

export interface WebsiteForm {
  id: string
  workspaceId: string
  createdBy: string
  name: string
  maker: FormMaker
  state: FormState
  allowedOrigins: string[]
  pageUrl: string | null
  filePath: string | null
  changeId: string | null
  mailFrom: string | null
  mailSubject: string | null
  questions: QuestionMap | null
  questionsCheckedAt: string | null
  entries: number
  lastEntryAt: string | null
  lastTestAt: string | null
  lookedAt: string | null
  goneAt: string | null
  toldAt: string | null
  createdAt: string
}

/** What a look at the website's front page (and the pages it links to) said. */
export interface WebsiteLook {
  name: string
  /** WordPress, Wix…; null when the page doesn't say. */
  madeWith: string | null
  /** Whether the page lets itself be shown inside another. */
  frame: boolean
  shop: boolean
  blog: boolean
  /** The forms seen, by the page they are on. */
  forms: FoundForm[]
}
export interface FoundForm {
  /** The page's own title, for "The form on Find Us". */
  page: string
  url: string
  /** A form tool shown inside the page, when that is what it is. */
  tool: LinkMaker | null
}
export interface WebsiteKeep {
  workspaceId: string
  url: string
  look: WebsiteLook
  lookedAt: string
}

// ── What the page reads ──────────────────────────────────────────────────────

export interface FormView {
  id: string
  name: string
  maker: FormMaker
  state: Exclude<FormState, 'removed'>
  /** Its page no longer sends copies here. */
  gone: boolean
  lastEntryAt: string | null
  thisMonth: number
  /** How many of them made no lead: no email or phone in it, or it couldn't be read. */
  lost: number
  /** "two a week", when it has brought enough to say. */
  usual: string | null
  pageUrl: string | null
  /** The test the owner sent, read as a lead would be. */
  test: { at: string; /** The owner sent it. */ mine: boolean; read: Array<{ part: Part; value: string | null; question: string | null }>; questions: string[] } | null
  checked: boolean
}
/** A form the website already had connected the older way: one key for the whole business. */
export interface OlderFormView {
  name: string
  lastAt: string | null
  thisMonth: number
}
export interface CodeFormView {
  path: string
  name: string
  line: string
  state: 'free' | 'open' | 'next' | 'connected'
}
export interface CodeView {
  repo: string
  about: string
  forms: CodeFormView[]
  /** The signed-in person can change it: they connected it. */
  yours: boolean
}
export interface ChangeCard {
  id: string
  kind: 'form' | 'button' | 'edit' | 'undo' | 'off' | 'chat' | 'chat_off'
  /** The form it connects or puts back. */
  form: string | null
  state: 'preparing' | 'awaiting_yes' | 'merging' | 'deploying'
  /** The card their yes answers, for the person who can give it. */
  card: string | null
  now: string | null
  next: string
  previewUrl: string | null
  prUrl: string | null
  warn: string | null
}
export interface ChangedView {
  id: string
  at: string
  title: string
  undo: boolean
}
/** An email that looks like a form's, to pick from. */
export interface FormMailView {
  id: string
  subject: string
  line: string
  at: string
}
export interface KeepView {
  /** `kept`: they gave its address here; else it is the one their code on GitHub names. */
  site: { url: string; host: string; look: WebsiteLook; kept: boolean } | null
  canChange: boolean
  forms: FormView[]
  older: OlderFormView | null
  github: boolean
  code: CodeView | null
  change: ChangeCard | null
  /** The last change didn't work, in plain words. */
  failed: string | null
  changed: ChangedView[]
  booking: { url: string; title: string; on: 'site' | 'open' | null } | null
}

export type KeepAction =
  | { do: 'look'; url: string }
  | { do: 'connect_link'; maker: LinkMaker; name?: string; page?: string | null }
  | { do: 'link'; form: string }
  /** The tool they picked for a form that has brought nothing yet: its steps change, its link doesn't. */
  | { do: 'maker'; form: string; maker: LinkMaker }
  | { do: 'match'; form: string; part: Part; question: string | null }
  | { do: 'looks_right'; form: string }
  | { do: 'rename'; form: string; name: string }
  | { do: 'stop' | 'start' | 'remove'; form: string }
  | { do: 'connect_code'; path: string }
  | { do: 'put_back'; form: string }
  | { do: 'button' }
  | { do: 'undo'; change: string }
  | { do: 'use_email'; message: string }
  | { do: 'disconnect' }
