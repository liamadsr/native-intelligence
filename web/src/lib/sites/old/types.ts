/**
 * A new website from the one a business already has (migration 757). The old
 * one is read, never changed; what is on it is outside text that can fill a
 * block and nothing else. Client-safe.
 */
import type { SiteLink } from '../types'

export const OLD_LIMITS = {
  pages: 50,
  photos: 100,
  minutes: 10,
  /** Kept of one page's words. */
  pageChars: 12_000,
  /** Posts of a blog saved in Drive. */
  posts: 50,
  readsPerDay: 10,
  /** Files a person sends instead, and their bytes together. */
  files: 10,
  fileBytes: 25 * 1024 * 1024,
  /** Times a website that doesn't answer is asked again, an hour apart. */
  tries: 6,
} as const

export const OLD_STATES = ['looked', 'reading', 'found', 'blocked', 'down', 'aside', 'used'] as const
export type OldState = (typeof OLD_STATES)[number]

/** What a look at the front page says. */
export interface OldLook {
  name: string
  /** Pages it knows of, and posts of a blog beside them. */
  pages: number
  posts: number
  /** WordPress, Wix…; null when the page doesn't say. */
  madeWith: string | null
  fitsPhone: boolean
  /** The year on it, when that is an old one. */
  year: number | null
  /** Whether the page lets itself be shown inside another. */
  frame: boolean
}

export interface OldImage {
  src: string
  alt: string
  /** The heading or caption it stands with. */
  near: string
}

/** What is kept of one page: its words and where its links go, never its code. */
export interface OldPageData {
  /** Headings start with "# ". */
  lines: string[]
  images: OldImage[]
  links: Array<{ href: string; text: string }>
  forms: number
  /** It asks for a password. */
  signIn: boolean
  /** It sells: a cart or a checkout. */
  shop: boolean
  /** A post's day, when it says one. */
  date: string | null
}
export type OldPageState = 'waiting' | 'read' | 'thin' | 'failed' | 'left'
export interface OldPage {
  n: number
  url: string
  title: string
  state: OldPageState
  kind: 'page' | 'post' | 'file'
  data: OldPageData | null
}

export type OldItemKind = 'words' | 'questions' | 'reviews' | 'prices' | 'places' | 'links'
/** Something the old website says, copied word for word. */
export interface OldSaying {
  id: string
  /** What it is about: the thing priced, the place. */
  about: string
  words: string
  /** The page it is on. */
  page: number
}
/** One line of "what comes over", with its tick. */
export interface OldItem {
  id: string
  kind: OldItemKind
  title: string
  line: string
  /** The name of the page or pages. */
  where: string
  on: boolean
  sayings: OldSaying[]
  reviews?: Array<{ words: string; who: string; page: number }>
  links?: SiteLink[]
}
export interface OldAnswer {
  text: string
  /** What the owner told us, the old website, another page of it, or their Google listing. */
  from: 'app' | 'site' | 'page' | 'google'
  /** The whole fact in one line, as the owner's own words once they pick it. */
  says: string
}
/** Two sources that don't agree. */
export interface OldQuestion {
  id: string
  title: string
  line: string
  options: OldAnswer[]
  pick: number
  /** The saying on the old website it is about. */
  saying: string
  /** Hours: the place, its whole week as the website has it, and the days asked about as Google has them. */
  week?: { place: string; site: Record<string, string>; google: Record<string, string> }
}
export interface OldPhoto {
  id: string
  url: string
  path: string
  width: number
  height: number
  color: string | null
  note: string | null
  page: number
  on: boolean
  /** Why it starts off. */
  why: 'stock' | 'logo' | null
}
export interface OldLeft {
  kind: 'shop' | 'blog' | 'sign_in' | 'form'
  title: string
  line: string
  /** The shop's address, for "Link to my shop". */
  url?: string
  /** The blog's words were saved, or the shop is linked. */
  done?: boolean
}
export interface OldFound {
  name: string | null
  items: OldItem[]
  questions: OldQuestion[]
  photos: OldPhoto[]
  left: OldLeft[]
  /** Pages with too few words to use: mostly pictures. */
  thin: string[]
  readAt: string
}

/** What the owner said yes to, kept as it was. */
export interface OldChosen {
  at: string
  by: string
  /** By link without signing in, or in the app or chat. */
  how: 'app' | 'link' | 'chat'
  items: string[]
  photos: string[]
  answers: Record<string, string>
}

export interface OldSite {
  id: string
  siteId: string
  createdBy: string | null
  url: string
  host: string
  state: OldState
  look: OldLook
  found: OldFound | null
  chosen: OldChosen | null
  runId: string | null
  startedAt: string | null
  retryAt: string | null
  tries: number
  code: OldCode | null
  createdAt: string
}
export interface OldCode {
  hash: string
  /** The address it went to. */
  to: string
  until: string
  left: number
}
export type ProofKind = 'builder' | 'google' | 'email' | 'address'

// ── What the page reads ──────────────────────────────────────────────────────

/** What was found, as a screen shows it: without the words themselves, which it has no use for. */
export interface OldFoundView extends Omit<OldFound, 'items' | 'photos'> {
  items: Array<Omit<OldItem, 'sayings' | 'reviews' | 'links'>>
  photos: Array<Pick<OldPhoto, 'id' | 'width' | 'height' | 'note' | 'on' | 'why'>>
}
export interface OldView {
  id: string
  state: Exclude<OldState, 'used' | 'aside'>
  url: string
  host: string
  look: OldLook
  /** Read so far, and all there is to read. */
  read: number
  total: number
  pages: Array<{ title: string; done: boolean; line: string }>
  found: OldFoundView | null
  retryAt: string | null
  /** How it was shown to be theirs, once it was. */
  proven: ProofKind | null
}
export type OldAction =
  | { do: 'look'; url: string }
  | { do: 'read' | 'stop' | 'aside' | 'again' | 'make' | 'blog' | 'shop' | 'example' }
  | { do: 'tick'; item?: string; photo?: string; on: boolean }
  | { do: 'answer'; question: string; pick: number }
  | { do: 'proof'; how: 'builder' | 'google' }
  | { do: 'send_code'; email: string }
  | { do: 'check_code'; code: string }
