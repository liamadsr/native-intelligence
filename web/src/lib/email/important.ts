/**
 * Important mail in Incoming (migration 745; the page "Important mail" in the
 * master design file): the reasons, their words, and what the open email's
 * menu says. Pure and client-safe.
 */
import type { EmailKind } from '@/lib/ai/decisions/tasks/email-understand'

/** Why an email is important: `other` when Jev is sure it is, but not which. */
export const IMPORTANT_REASONS = ['security', 'plans', 'payment', 'deadline', 'waiting', 'other'] as const
export type ImportantReason = (typeof IMPORTANT_REASONS)[number]

export function isImportantReason(value: unknown): value is ImportantReason {
  return typeof value === 'string' && (IMPORTANT_REASONS as readonly string[]).includes(value)
}

/** The word on the row and on the open email. */
export const REASON_WORD: Readonly<Record<ImportantReason, string>> = {
  security: 'Security alert',
  plans: 'Plans changed',
  payment: 'Payment problem',
  deadline: 'Due soon',
  waiting: 'Waiting on you',
  other: 'Important',
}
/** Mail that needs a reply: it wins over a reason. */
export const TO_RESPOND_WORD = 'To respond'

const REASON_SENTENCE: Readonly<Record<ImportantReason, string>> = {
  security: 'It’s about a sign-in or a change to your account that you may not have made.',
  plans: 'It changes a meeting, booking or trip today or tomorrow.',
  payment: 'A payment failed, a bill is overdue, or a service is about to stop.',
  deadline: 'It’s about something you must do within a few days.',
  waiting: 'Someone counts on you for something other than a reply.',
  other: 'It looks like something you should know.',
}

/** Once opened, important mail leaves Incoming this long after it came. Unopened, it never leaves by itself. */
export const IMPORTANT_READ_MS = 7 * 24 * 60 * 60_000

/** What a rule is about: a kind of email, or anything from the sender. */
export type RuleKind = EmailKind | 'any'

/** Each kind in a rule ("Never show …"), and as one email that can wait. */
const KIND_WORDS: Readonly<Record<EmailKind, { many: string; one: string }>> = {
  conversation: { many: 'messages', one: 'a message' },
  meeting: { many: 'meeting updates', one: 'a meeting update' },
  receipt_or_bill: { many: 'receipts and bills', one: 'a receipt or a bill' },
  delivery: { many: 'delivery updates', one: 'a delivery update' },
  account_or_security: { many: 'security alerts', one: 'an account update' },
  newsletter_or_promo: { many: 'newsletters', one: 'a newsletter' },
  other_notice: { many: 'notices', one: 'a notice' },
}
const KINDS = new Set<string>(Object.keys(KIND_WORDS))

export function isRuleKind(value: unknown): value is RuleKind {
  return typeof value === 'string' && (value === 'any' || KINDS.has(value))
}

/** What the open email's menu needs. Null in place of it: the email can't be in Incoming (archived, sent…). */
export interface ThreadIncoming {
  reason: ImportantReason | null
  /** What the email is; null when nobody has worked it out. */
  kind: EmailKind | null
  sender: { email: string; name: string } | null
  /** What the person said about this kind from this sender. */
  rule: 'always' | 'never' | null
}

export type IncomingAction = 'take_out' | 'show' | 'never' | 'always'

/** "security alerts from Harborline Bank", or "anything from Harborline Bank". */
export function ruleSubject(incoming: Pick<ThreadIncoming, 'kind' | 'sender'>): string {
  const name = incoming.sender?.name ?? 'this sender'
  return `${incoming.kind ? KIND_WORDS[incoming.kind].many : 'anything'} from ${name.length > 40 ? `${name.slice(0, 39).trimEnd()}…` : name}`
}

/** The menu's words for an email in Incoming, or only in Mail. `category`: how the index files its sender. */
export function incomingMenu(incoming: ThreadIncoming, category?: string | null): { title: string; why: string; ask: string; one: { action: IncomingAction; label: string }; rule: { action: IncomingAction; label: string } | null } {
  const subject = ruleSubject(incoming)
  if (incoming.reason) {
    return {
      title: 'Why it’s here',
      why: incoming.rule === 'always' && incoming.reason === 'other' ? `You chose to always show ${subject}.` : REASON_SENTENCE[incoming.reason],
      ask: 'Not important?',
      one: { action: 'take_out', label: 'Take this one out of Incoming' },
      rule: incoming.sender ? { action: 'never', label: `Never show ${subject}` } : null,
    }
  }
  const one = incoming.kind ? KIND_WORDS[incoming.kind].one : category === 'newsletter' ? 'a newsletter' : category === 'transactional' ? 'a receipt or a bill' : category === 'notification' ? 'a notice' : null
  return {
    title: 'Why it’s only in Mail',
    why: incoming.rule === 'never' ? `You chose never to show ${subject}.` : one ? `It looks like ${one} that can wait.` : 'It wasn’t marked as important.',
    ask: 'Want it in Incoming?',
    one: { action: 'show', label: 'Show this one in Incoming' },
    rule: incoming.sender ? { action: 'always', label: `Always show ${subject}` } : null,
  }
}

/** The email after a choice. */
export function incomingAfter(incoming: ThreadIncoming, action: IncomingAction): ThreadIncoming {
  return {
    ...incoming,
    reason: action === 'take_out' || action === 'never' ? null : incoming.reason ?? 'other',
    rule: action === 'never' || action === 'always' ? action : incoming.rule,
  }
}
