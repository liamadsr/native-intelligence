/**
 * Website chat (migration 766): customers write on a business's own website,
 * its agent answers what the website says, and the rest waits for a person.
 * The shapes, the words and the limits, shared by the server and the screens.
 * Client-safe and pure.
 */

export const LIMITS = {
  /** One message, as the visitor types it. */
  chars: 2000,
  perHour: 30,
  perDay: 60,
  /** One connection may be a whole office, so it gets more. */
  connectionPerHour: 120,
  newChatsPerConnectionHour: 12,
  photos: 4,
  photoBytes: 10 * 1024 * 1024,
  photosPerHour: 12,
  blockDays: 30,
  /** A visitor whose page hasn't asked for this long has left. */
  awayMs: 45_000,
  remindMs: 3 * 60_000,
  /** One email, this long after the reminder. */
  emailMs: 2 * 60_000,
  /** "You, then Joseph": how long people get first. */
  peopleFirstMs: 60_000,
  quietDays: 1,
} as const

export const ANSWERS = ['agent', 'people_first', 'people'] as const
export type Answers = (typeof ANSWERS)[number]
export type SiteState = 'setup' | 'on' | 'off'
export type ThreadState = 'agent' | 'waiting' | 'person' | 'finished'
export type Author = 'visitor' | 'agent' | 'person' | 'note'
export type FinishedWhy = 'person' | 'agent' | 'quiet' | 'abuse' | 'blocked' | 'not_customer'

export interface Hours {
  /** 0 Sunday .. 6 Saturday. */
  days: number[]
  start: string
  end: string
}
export interface Look {
  name: string
  label: string
  color: string
  greeting: string
  suggestions: string[]
  privacyUrl: string | null
}
export interface SiteChat {
  id: string
  workspaceId: string
  key: string
  origins: string[]
  state: SiteState
  answers: Answers
  askContact: 'needed' | 'always'
  offerTimes: boolean
  waits: string[]
  hours: Hours
  timeZone: string
  look: Look
  tell: string[]
  agentDailyCap: number
  keepDays: number
  pagesReadAt: string | null
  /** Another company's chat seen on the website. */
  otherChat: string | null
  putOnAt: string | null
  seenAt: string | null
  goneAt: string | null
  toldGoneAt: string | null
  createdBy: string
  /** Its line counts visits too (768, src/lib/site-visits). */
  counting: boolean
  countingSince: string | null
  countingStoppedAt: string | null
  countingAskedAt: string | null
  visitKeepDays: number
  /** The last day ("2027-01-05") with more page views than are kept one by one. */
  visitsFullOn: string | null
}
export interface SitePage {
  id: string
  url: string
  title: string
  body: string
  readAt: string
}
export interface NeedOption {
  label: string
  text: string
}
/** What waits for a person, with answers written for them. */
export interface Need {
  question: string
  note: string | null
  options: NeedOption[]
}
export interface Thread {
  id: string
  workspaceId: string
  siteId: string
  visitorHash: string
  connectionHash: string | null
  state: ThreadState
  trial: boolean
  pageUrl: string | null
  pageTitle: string | null
  name: string | null
  email: string | null
  phone: string | null
  returning: boolean
  contactId: string | null
  personId: string | null
  need: Need | null
  needSince: string | null
  remindedAt: string | null
  emailedAt: string | null
  summary: string | null
  /** The visitor's own last words: what a list shows of the chat. */
  lastText: string | null
  lastAt: string
  visitorSeenAt: string
  visitorLeftAt: string | null
  visitorTypingAt: string | null
  personTypingAt: string | null
  /** When whoever has it last had it on their screen. */
  personSeenAt: string | null
  answeringAt: string | null
  mailUserId: string | null
  mailThreadId: string | null
  bookingId: string | null
  finishedAt: string | null
  finishedWhy: FinishedWhy | null
  createdAt: string
}
export interface Photo {
  path: string
  width: number
  height: number
}
export interface OfferedTime {
  start: string
  label: string
}
export interface Extra {
  source?: { title: string; url: string }
  form?: 'contact'
  times?: OfferedTime[]
  /** What it asked its people with this message. */
  asked?: string
  note?: 'joined' | 'left' | 'handed_back' | 'finished' | 'contact' | 'asked' | 'booked'
}
export interface Message {
  id: number
  author: Author
  personId: string | null
  body: string
  photos: Photo[]
  extra: Extra
  via: 'chat' | 'email'
  failed: boolean
  at: string
}

/** What the visitor's chat is right now: who it says is there, and whether it is a form. */
export type Mode = 'agent' | 'form'

export const DEFAULT_LOOK: Look = {
  name: 'Chat',
  label: 'Chat with us',
  color: '#22452f',
  greeting: 'Hi, what can I help you with?',
  suggestions: [],
  privacyUrl: null,
}
export const DEFAULT_WAITS = ['Discounts and special prices', 'Refunds', 'Changes to an order', 'Complaints'] as const

export const firstName = (name: string | null | undefined): string => (name ?? '').trim().split(/\s+/)[0] ?? ''
/** "Visitor on Our shops", or their name. */
export const visitorLabel = (t: Pick<Thread, 'name' | 'pageTitle'>): string => t.name ?? (t.pageTitle ? `Visitor on ${t.pageTitle}` : 'Visitor')
/** Whether their page is still open, as far as we can tell. */
export const isHere = (t: Pick<Thread, 'visitorSeenAt' | 'visitorLeftAt'>, now: number): boolean =>
  !t.visitorLeftAt && now - Date.parse(t.visitorSeenAt) < LIMITS.awayMs

/** Dark or light words on the business's own color: whichever can be read (4.5 to 1), black where neither does. Pure. */
export function inkOn(color: string): '#ffffff' | '#1d2a22' | '#000000' {
  const n = parseInt(color.slice(1), 16)
  const lin = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  return 1.05 / (l + 0.05) >= 4.5 ? '#ffffff' : (l + 0.05) / 0.0722 >= 4.5 ? '#1d2a22' : '#000000'
}
