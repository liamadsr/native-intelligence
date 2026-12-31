/** What the Website page reads (GET /api/account/my-website). Client-safe. */
import type { BookingAction } from './booking/view-types'
import type { OldAction, OldView } from './old/types'
import type { BuyView } from './buy/types'
import type { DomainAction, DomainView } from './own/types'
import type { LookId, MakingStep, SafetyStop, SaidYes, SiteStatus } from './types'

/** Booking, before there is a website: what it would offer, or that a calendar is missing. */
export interface BookingStart {
  calendar: boolean
  things: string[]
}

export interface SiteView {
  /** What the page starts from: what we know about the business. */
  start: { name: string; facts: string | null; told: string[]; photos: number; booking: BookingStart | null }
  /** An owner or admin; anyone else in the workspace looks. */
  canChange: boolean
  /** A free account makes a website and looks at it; a plan puts it online. */
  needsPlan: boolean
  /** Whether this deployment has a host for websites (./hosting). */
  canGoOnline: boolean
  /** The website they had, while it is being brought in (./old). */
  old: OldView | null
  /** The website this draft was made from: shown beside it, and whether it was shown to be theirs. */
  from: { host: string; url: string; frame: boolean; proven: boolean } | null
  /** An address of their own, once they gave one. */
  domain: DomainView | null
  /** Buying one here, and the one they bought. */
  buy: BuyView
  site: {
    id: string
    status: SiteStatus
    /** The business as the page names it; null until there is a page. */
    name: string | null
    host: string
    /** Where people are sent: their own address once it works. */
    url: string
    address: string
    look: LookId | null
    draftHash: string | null
    pages: Array<{ slug: string; title: string; changed: boolean }>
    /** People can book on it, once this draft is online. */
    booking: boolean
    change: { title: string; explain: string; now: string; next: string } | null
    making: { step: MakingStep } | null
    /** Why the last run ended without a page: what to say, or to ask. */
    said: string | null
    stop: SafetyStop | null
    /** A yes whose upload failed, being tried again. */
    retrying: boolean
    /** Requests kept while the app was away, in the last day. */
    late: { count: number; from: string; to: string } | null
  } | null
}

export interface SiteVersionView {
  id: string
  number: number
  title: string
  saidYes: SaidYes
  onlineAt: string | null
  live: boolean
  /** Enough to draw it small: its colors, and whether a photo is on top. */
  colors: { bg: string; main: string; panel: string; photo: boolean }
}

export interface SitePhotoView {
  id: string
  width: number
  height: number
  note: string | null
}

export type SiteAction =
  | { action: 'make'; again?: boolean }
  | { action: 'stop' | 'drop' | 'offline' | 'mistake' }
  | { action: 'look' }
  | { action: 'online'; hash: string }
  | { action: 'back'; versionId: string; only?: 'front' }
  | { action: 'address'; address: string }
  | { action: 'old'; old: OldAction }
  | { action: 'domain'; domain: DomainAction }
  | { action: 'booking'; booking: BookingAction }
