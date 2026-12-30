/**
 * The steps under a reply (page "Mail: lanes, snooze and one Send" in the
 * master design file): what the reply promises, done with its Send when they
 * are ticked. The words, for the page and the server. Kept: step-store.ts.
 * Read from the reply: find-steps.ts.
 */
export const STEP_TOOLS = ['create_calendar_event', 'write_rows', 'create_action'] as const
export type StepTool = (typeof STEP_TOOLS)[number]
export type StepStatus = 'offered' | 'running' | 'done' | 'failed' | 'unknown' | 'left'
export const STEPS_MAX = 3

/** A step as the page has it: never the call itself. */
export interface MailStep {
  id: string
  tool: StepTool
  title: string
  detail: string
  /** What it says once it is done. */
  done: string
  /** The reply's own words that promise it. */
  quote: string | null
  status: StepStatus
  problem: string | null
  /** The addresses it invites. */
  invites: string[]
  /** The time it books, for the day beside the reply. */
  at: { start: string; end: string } | null
}

const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()

/** The reply still says what the step does. Pure. */
export const stillSays = (reply: string, quote: string | null) => !!quote && plain(reply).includes(plain(quote))

/** Everyone a step invites is still on the email. Pure. */
export function stillInvites(invites: readonly string[], recipients: readonly string[]): boolean {
  const on = new Set(recipients.map((r) => r.trim().toLowerCase()))
  return invites.every((i) => on.has(i.trim().toLowerCase()))
}

/** What the person wrote in a plain-text email, without the emails quoted under it. Pure. */
export function ownWords(text: string): string {
  // The last two: a quote flattened onto one line, and Outlook's header over one.
  const cut = text.search(/^[ \t]*(?:>|-{2,} ?(?:original message|forwarded message)|_{8,}[ \t]*$)|^[ \t]*On [^\n]{4,200}(?:\n[^\n]{0,200})?wrote:[ \t]*$|\bOn (?=[^\n]{0,40}\d)[^\n]{4,160}?<?[\w.+-]+@[\w.-]+>? wrote:|\bFrom:\s[^\n]{1,200}?\s(?:Sent|Date|To|Subject):\s|\bFrom:[^\n]{1,200}\n[ \t]*(?:Sent|Date|To|Subject):/im)
  return cut < 0 ? text : text.slice(0, cut)
}

/** The same of an HTML one: up to the first quote in it. Pure. */
export const ownHtml = (html: string) => html.split(/<blockquote|<[a-z]+[^>]*(?:gmail_quote|gmail_attr|yahoo_quoted|protonmail_quote|zmail_extra|moz-cite-prefix|OutlookMessageHeader|RplyFwdMsg|appendonsend|stopSpelling)/i)[0]

/** What the one button says: exactly what it will do. Pure. */
export function sendWords(ticked: ReadonlyArray<Pick<MailStep, 'tool' | 'title'>>): string {
  if (!ticked.length) return 'Send'
  if (ticked.length === 2) return 'Send and do both'
  if (ticked.length > 2) return 'Send and do all three'
  const [step] = ticked
  if (step.tool === 'write_rows') return 'Send and make the change'
  if (step.tool === 'create_action') return 'Send and add the task'
  return `Send and ${step.title.charAt(0).toLowerCase()}${step.title.slice(1)}`
}

/** Under a reply that is ready: "Sending it also books the call and adds a task". Pure. */
export function alsoWords(steps: ReadonlyArray<Pick<MailStep, 'title'>>): string {
  const does = steps.map(({ title }) => title.replace(/^(\S+)/, (verb) => `${verb.toLowerCase()}s`))
  return does.length ? `Sending it also ${does.length > 1 ? `${does.slice(0, -1).join(', ')} and ` : ''}${does[does.length - 1]}` : ''
}

/** The ids the page sent back: at most three, or null when they are not ids. */
export function parseStepIds(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > STEPS_MAX) return null
  return value.every((v) => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) ? [...new Set(value as string[])] : null
}

/** A day and a time in a zone: "Wed, Dec 30, 2:00 to 3:00 PM". Pure. */
export function slotWords(start: Date, end: Date, timeZone: string): { day: string; at: string; slot: string } {
  const day = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone })
  const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).replace(/\u202f/g, ' ')
  const [from, to] = [time(start), time(end)]
  const same = from.slice(-2) === to.slice(-2)
  return { day, at: from, slot: `${day}, ${same ? from.slice(0, -3) : from} to ${to}` }
}
