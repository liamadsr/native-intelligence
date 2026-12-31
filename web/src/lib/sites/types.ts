/**
 * A customer's own website, made and hosted by us (migration 755). Not
 * src/lib/website, which changes a site the business already has somewhere
 * else and stays as it is.
 *
 * The site is DATA: a list of pages, each a list of blocks. A model fills it
 * (./write.ts) and never writes HTML, styles or scripts; ./render.ts turns it
 * into plain files, the same ones for the preview and for visitors. Every
 * price, opening time, address and claim carries where it came from
 * (`Fact`), and ./check-facts.ts takes off the page what has no source.
 *
 * Client-safe: no server imports.
 */
import { z } from 'zod'

export const SITE_LIMITS = {
  pages: 5,
  photos: 30,
  /** Times a site goes online in a day, going back included. */
  onlinePerDay: 20,
  photoBytes: 12 * 1024 * 1024,
  /** What the owner told us, kept as the sources of what the page says. */
  told: 60,
  toldChars: 1500,
  /** Days a form post waits for the app (./hosting/serve.ts). */
  holdDays: 7,
  /** Things people can book on the Book page. */
  bookable: 5,
} as const

/** The Book page's place on a site. No page of the owner's has it, and it isn't one of their five. */
export const BOOK_SLUG = 'book'
/** What the change is called when it turns booking on: the page asks about it in its own words. */
export const BOOKING_ON_TITLE = 'Booking on your website'
export const BOOK_BUTTON = 'Book a time'

export const LOOKS = ['garden', 'harbor', 'studio'] as const
export type LookId = (typeof LOOKS)[number]

/** Where a fact came from. `quote` is copied from that source, word for word. */
export interface FactSource {
  from: 'profile' | 'owner' | 'old'
  quote: string
}
/** Something the page states that must be true: a price, hours, an address, a phone number. */
export interface Fact {
  text: string
  source: FactSource
}

export type BlockButton = { label: string; to: 'form' | 'call' }

export type SiteBlock =
  | { type: 'top'; headline: string; sub: string; button: BlockButton | null; photo: string | null }
  | { type: 'products'; title: string; items: ProductItem[] }
  | { type: 'about'; title: string; text: string; photo: string | null }
  | { type: 'places'; title: string; items: PlaceItem[] }
  | { type: 'questions'; title: string; items: Array<{ question: string; answer: string }> }
  | { type: 'reviews'; title: string; items: ReviewItem[] }
  | { type: 'form'; title: string; intro: string; button: string; messageLabel: string; askDate: boolean; dateLabel: string }

export interface ProductItem {
  name: string
  line: string
  price: Fact | null
  photo: string | null
}
/** A customer's words, whole, with the name that stood under them. */
export interface ReviewItem {
  words: string
  who: string
}
export interface PlaceItem {
  name: string
  address: Fact | null
  hours: Fact | null
  phone: Fact | null
}

export interface SitePage {
  /** '' is the home page. */
  slug: string
  title: string
  description: string
  blocks: SiteBlock[]
}

export interface SiteNotice {
  text: string
  /** The last day it shows (YYYY-MM-DD), or null: until they take it off. */
  until: string | null
}

/** One of the few links a page may carry (./outside-links.ts). */
export interface SiteLink {
  kind: 'booking' | 'shop' | 'map' | 'social'
  label: string
  url: string
  /** A map: the words it stood on, to put it at the right place. */
  near?: string
}

/**
 * People book a time on the site itself (./booking). Only which of the owner's
 * booking links, in order, and the button's words belong to a version: what a
 * link is called, how long it is and when it is free are read when a visitor
 * asks, so changing a link needs no new version.
 */
export interface SiteBooking {
  /** booking_link ids, at least one and at most SITE_LIMITS.bookable. */
  links: string[]
  button: string
}

export interface SiteContent {
  v: 1
  name: string
  look: LookId
  /** A color taken from their photos, or null: the look's own. */
  accent: string | null
  phone: Fact | null
  notice: SiteNotice | null
  pages: SitePage[]
  /** From the owner's old website, ticked by them; never from a model. */
  links?: SiteLink[]
  /** The old website it was made from: it goes online once that is shown to be theirs (./old/proof.ts). */
  from?: { id: string; host: string }
  booking?: SiteBooking
}

// ── What the model fills ─────────────────────────────────────────────────────

export const PRODUCT_LINE = 110
const line = (max: number, what: string) => z.string().max(max).describe(what)
const DraftFact = z.object({
  text: z.string().max(90).describe('As the page shows it'),
  quote: z.string().max(300).describe('The words of WHAT WE KNOW that say so, copied exactly'),
})

const DraftBlock = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('top'),
    headline: line(60, 'At most 8 plain words about this business'),
    sub: line(150, 'One sentence: what they do and for whom'),
    button: z.object({ label: line(24, 'Two or three words'), to: z.enum(['form', 'call']) }).nullable(),
    photo: z.string().max(8).nullable().describe('A photo number such as "p1", or null'),
  }),
  z.object({
    type: z.literal('products'),
    title: line(40, 'Heading'),
    items: z.array(z.object({ name: line(48, 'Name'), line: line(PRODUCT_LINE, 'One short line, or empty'), price: DraftFact.nullable(), photo: z.string().max(8).nullable() })).max(9),
  }),
  z.object({ type: z.literal('about'), title: line(48, 'Heading'), text: line(600, 'At most four short sentences'), photo: z.string().max(8).nullable() }),
  z.object({
    type: z.literal('places'),
    title: line(40, 'Heading'),
    items: z.array(z.object({ name: line(48, 'Name of the place'), address: DraftFact.nullable(), hours: DraftFact.nullable(), phone: DraftFact.nullable() })).max(6),
  }),
  z.object({ type: z.literal('questions'), title: line(40, 'Heading'), items: z.array(z.object({ question: line(100, 'As a customer asks it'), answer: line(260, 'Only what is known') })).max(6) }),
  z.object({
    type: z.literal('reviews'),
    title: line(40, 'Heading'),
    items: z.array(z.object({ words: line(700, 'What a customer wrote, copied whole'), who: line(60, 'The name under it, copied') })).max(6),
  }),
  z.object({
    type: z.literal('form'),
    title: line(40, 'Heading'),
    intro: line(160, 'One or two sentences. No promise of when'),
    button: line(20, 'One or two words, such as Send'),
    messageLabel: line(40, 'Asks what they want, such as "What would you like?"'),
    askDate: z.boolean().describe('Whether the day matters for this business'),
    dateLabel: line(40, 'Such as "For which day?"'),
  }),
])

export const DraftPage = z.object({
  slug: z.string().max(24).describe('Empty for the home page, else one short lowercase word'),
  title: line(24, 'What the menu calls it'),
  description: line(155, 'One sentence for search engines'),
  blocks: z.array(DraftBlock).min(1).max(8),
})
export type DraftPage = z.infer<typeof DraftPage>

/** The whole first version (utility kind `site_write`). */
export const SiteDraft = z.object({
  look: z.enum(LOOKS).describe('garden: warm, serif, round. harbor: dark, bold, for trades and urgent work. studio: calm, centered, for personal services'),
  business: DraftFact.nullable().describe('The name of the business, when the owner says it; else null'),
  phone: DraftFact.nullable().describe('The number customers call, or null'),
  pages: z.array(DraftPage).min(1).max(SITE_LIMITS.pages),
})
export type SiteDraft = z.infer<typeof SiteDraft>

/** One change (utility kind `site_change`): only the pages it touches come back. */
export const SiteChangeDraft = z.object({
  understood: z.boolean().describe('false when it asks for something this website cannot do, or something only the owner knows is missing'),
  ask: z.string().max(200).nullable().describe('When understood is false: the one short question or reason to tell them; else null'),
  title: line(60, 'The change in a few words, such as "Closed on January 1"'),
  explain: line(140, 'One sentence saying what it is and where'),
  now: line(120, 'What the page says today about this, or that it says nothing'),
  next: line(200, 'What it will say'),
  notice: z
    .object({ set: z.boolean(), text: z.string().max(120).nullable(), until: z.string().max(10).nullable() })
    .describe('The line across the top of every page. set: whether this change touches it. text null: take it off. until: its last day as YYYY-MM-DD, or null'),
  business: DraftFact.nullable().describe('Only when they give the business another name; else null'),
  phone: z.object({ set: z.boolean(), fact: DraftFact.nullable() }),
  pages: z.array(DraftPage).max(SITE_LIMITS.pages).describe('Only the pages that change or are new, each whole'),
  removePages: z.array(z.string().max(24)).max(SITE_LIMITS.pages),
})
export type SiteChangeDraft = z.infer<typeof SiteChangeDraft>

// ── The rows ─────────────────────────────────────────────────────────────────

export const SITE_STATUSES = ['new', 'making', 'draft', 'online', 'offline', 'taken_down'] as const
export type SiteStatus = (typeof SITE_STATUSES)[number]

export const MAKING_STEPS = ['words', 'facts', 'photos', 'phone'] as const
export type MakingStep = (typeof MAKING_STEPS)[number]
export const MAKING_LABELS: Readonly<Record<MakingStep, string>> = {
  words: 'Words',
  facts: 'Prices and hours',
  photos: 'Photos',
  phone: 'How it looks on a phone',
}

export interface SiteMaking {
  id: string
  step: MakingStep
  startedAt: string
  /** Set when it stopped without a site: what to tell them. */
  error?: string
}

export interface Told {
  text: string
  at: string
  /** Picked from this old website (./old): it goes when that website is put aside. */
  from?: string
}

/** A change written and not online yet. */
export interface SiteChange {
  title: string
  explain: string
  now: string
  next: string
  /** The pages it touches (their slugs); a line on every page touches all. */
  pages: string[]
}

/** A yes whose upload failed. Visitors still see what they saw; it is tried again (./publish.ts retryPublishes). */
export interface SiteRetry {
  contentHash: string
  versionId: string | null
  userId: string
  saidYes: SaidYes
  tries: number
  at: string
}
/** How the owner said yes: `auto` is a line whose last day passed, which their yes covered. */
export type SaidYes = 'app' | 'text' | 'chat' | 'auto'

export interface SafetyStop {
  reason: 'brand' | 'sign_in' | 'pay' | 'link'
  /** What we say, in plain words. */
  text: string
}

export interface CustomerSite {
  id: string
  workspaceId: string
  ownerUserId: string
  status: SiteStatus
  address: string
  /** Written from what we know, or from the website they had (./old). */
  origin: 'new' | 'copy'
  told: Told[]
  draft: SiteContent | null
  draftHash: string | null
  change: SiteChange | null
  making: SiteMaking | null
  liveVersionId: string | null
  retry: SiteRetry | null
  approvalId: string | null
  stop: SafetyStop | null
  createdAt: string
  updatedAt: string
}

export interface SiteVersion {
  id: string
  siteId: string
  number: number
  title: string
  contentHash: string
  content: SiteContent
  saidYes: SaidYes
  onlineAt: string | null
  createdAt: string
}

export interface SitePhoto {
  id: string
  siteId: string
  path: string
  width: number
  height: number
  color: string | null
  note: string | null
  createdAt: string
}

/** A note to the owner about it, in their home thread: texted when they are away (src/lib/reach/route-policy.ts). */
export const SITE_NOTE_KIND = 'customer_site'

/** The held call of "Put your website online?". Set by the server only; never a registry tool. */
export const PUT_SITE_ONLINE_TOOL = 'put_site_online'

/** The approval's own check: this exact version of this site, and nothing newer. */
export interface CustomerSiteApprovalContext {
  siteId: string
  contentHash: string
  /** Going back to an older version, when that is what it asks. */
  versionId?: string
  line: string
}
