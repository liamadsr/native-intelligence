'use client'

/**
 * THE landing page, served at `/`: Native Intelligence as an always-on agent
 * for someone who runs a small business, and calls or texts it.
 *
 * Written for a shop owner who knows nothing about AI (the wording is the
 * owner's, December 29, 2026), so nothing here names a feature for software
 * teams: the coding agent, evals and MCP have their own pages, in the side
 * panel. /meeting-notes and /company-brain serve their own pitches.
 *
 * THE ORDER: what it is and what it costs, how you talk to it (a text thread),
 * the app in eight kinds of business (components/landing/shop-tabs.tsx), a day
 * of its work across them (components/landing/hero-day.tsx), what it takes off
 * your hands, call notes on a Mac, the bill, how to start, the questions, what
 * is being built, and the ask.
 *
 * One column down the middle, with one motion personality
 * (components/landing/motion.ts); each scene runs only while it is on screen.
 * EVERY FEATURE IS SHOWN WITH THE APP ITSELF, never a drawing of it: a real
 * screen of the app (components/demo/app-screen.tsx, public/screens). Nothing
 * is tied to the scroll position but the agent's day (the owner's decision,
 * for that section only: hero-day.tsx says how). Entrance fades run once.
 *
 * NO PRICE IS TYPED HERE. It is the lowest paid plan's, set on the admin page
 * "Plans and prices" and handed down by page.tsx (hooks/use-plans.tsx). When
 * the plans can't be read, each sentence does without it.
 *
 * NOTHING HERE CLAIMS WHAT THE PRODUCT LACKS. Every line maps to something
 * live in production. The agent answers calls and texts from its owner; it
 * does not call people, or answer a shop's phone, and the page says so.
 *
 * The page sits in the site's frame (components/site/site-shell.tsx): the
 * side panel that lists every page, and the right rail with this page's
 * sections. There is no bar across the top.
 *
 * SECTION IDS ARE A PUBLIC CONTRACT, older than the wording: the navbar's
 * Features dropdown on the other public pages (components/navbar.tsx), the
 * side panel (lib/marketing/site-nav.ts) and links out in the world use them,
 * and the right rail is built from `sections` below. Renaming an id silently
 * breaks all of them. `agents` is no section any more, but stays an anchor.
 */

import { Footer } from '@/components/footer'
import { useSignupHref } from '@/components/signup-href'
import { SiteShell } from '@/components/site/site-shell'
import { FaqList } from '@/components/site/faq'
import { SWITCHING_GUIDE } from '@/lib/marketing/site-nav'
import { usePlans } from '@/hooks/use-plans'
import { lowestMonthly, money } from '@/lib/billing/plans'
import { PRICES_READ_ON } from '@/lib/marketing/replace-apps'
import type { Section } from '@/components/page-layout'
import { WorkspaceHub } from '@/components/landing/workspace-grid'
import { ThemePicture } from '@/components/site/theme-picture'
import { AppScreen } from '@/components/demo/app-screen'
import { HeroDay } from '@/components/landing/hero-day'
import { AgentTextThread } from '@/components/landing/agent-text-thread'
import { ShopTabs } from '@/components/landing/shop-tabs'
import { StackCalculator, type CalculatorWords } from '@/components/site/stack-calculator'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { DEFAULT_ORB_LOOK } from '@/lib/agent-orb/orb-look'
import { GROUP, IN, MEMBER } from '@/components/landing/motion'
import { isDesktopApp } from '@/lib/platform'
import { hasDownload } from '@/lib/app-download'
import { clsx } from 'clsx'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { usePostHog } from 'posthog-js/react'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { ArrowRight, Building2, Calendar, Mail, MailCheck, Phone, ShieldCheck, Smartphone, Table2 } from 'lucide-react'

export const sections: Section[] = [
  { id: 'hero', label: 'Native Intelligence' },
  { id: 'always-on', label: 'Call or Text It' },
  { id: 'shops', label: 'Your Kind of Business' },
  { id: 'day', label: 'One Day' },
  { id: 'memory', label: 'What It Does' },
  { id: 'desktop', label: 'Call Notes' },
  { id: 'workspace', label: 'One Bill' },
  { id: 'integrations', label: 'Getting Started' },
  { id: 'faq', label: 'Questions' },
  { id: 'cta', label: 'Sign Up' },
]

// The right rail's "On this page": every section but the hero it starts on.
const OUTLINE = sections.filter((section) => section.id !== 'hero')

// ─── The price ──────────────────────────────────────────────────────────────

/** Our lowest price a month, "$38", or null when it can't be read. */
function usePrice(): string | null {
  const cents = lowestMonthly(usePlans())
  return cents === null ? null : money(cents)
}

/** What it costs, in one line: beside both sign-up buttons, because the free account has no agent to call. */
const priceLine = (price: string | null) =>
  `Free: your email, calendar, to-dos and customer list in one place. The agent you call or text ${price ? `is ${price} a month for each person` : 'comes with the paid plans'}.`

// ─── Building blocks ────────────────────────────────────────────────────────

function SectionContainer({
  id,
  children,
  className,
  showDivider = true,
}: {
  id: string
  children: React.ReactNode
  className?: string
  showDivider?: boolean
}) {
  return (
    <section id={id} className={clsx('py-28 lg:py-40 relative', className)}>
      {showDivider && (
        <div className="absolute top-0 left-6 right-6 lg:left-8 lg:right-8">
          <div className="h-px bg-linear-to-r from-transparent via-foreground/20 to-transparent" />
        </div>
      )}
      <div className="w-full px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </div>
    </section>
  )
}

/** A section's heading and lead, faded in once. */
function SectionIntro({ title, lead }: { title: React.ReactNode; lead: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.5 }}
      className="text-center"
    >
      <h2 className="text-4xl/[1.1] font-heading font-light tracking-[-0.02em] text-foreground sm:text-5xl/[1.08] lg:text-[3.5rem]/[1.06] text-balance">{title}</h2>
      <p className="mt-6 mx-auto max-w-2xl text-lg text-muted-foreground sm:text-xl text-pretty">{lead}</p>
    </motion.div>
  )
}

// Copy and destination mirror the navbar's signup CTA ("Sign up free" →
// /login?mode=signup), so the page never shows two names for one action. At
// `/` the href carries no edition, so the new workspace gets the default one
// (DEFAULT_SIGNUP_EDITION in lib/editions/attribution.ts: the whole app).
function PrimaryCta({
  location,
  children = 'Sign up free',
  className,
}: {
  location: string
  children?: React.ReactNode
  className?: string
}) {
  const posthog = usePostHog()
  const signupHref = useSignupHref()
  return (
    <a
      href={signupHref}
      onClick={() => {
        posthog?.capture('cta_clicked', { location, type: 'sign_up' })
      }}
      className={clsx(
        'inline-flex items-center justify-center gap-2 py-3 px-7 text-base rounded-full border border-transparent bg-primary shadow-md whitespace-nowrap font-medium text-primary-foreground hover:bg-primary/90 transition-colors',
        className
      )}
    >
      {children}
    </a>
  )
}

function DownloadCta({ location, primary = false }: { location: string; primary?: boolean }) {
  const posthog = usePostHog()
  if (!hasDownload()) return null
  return (
    <a
      href="/api/download"
      onClick={() => {
        posthog?.capture('cta_clicked', { location, type: 'download_macos' })
      }}
      className={clsx(
        'inline-flex items-center justify-center gap-2 py-3 px-7 text-base rounded-full whitespace-nowrap font-medium transition-colors',
        primary
          ? 'border border-transparent bg-primary shadow-md text-primary-foreground hover:bg-primary/90'
          : 'border border-border bg-background shadow-sm text-foreground hover:bg-accent'
      )}
    >
      Get the Mac app
    </a>
  )
}

/** The hero's second button: down to the eight kinds of business. */
function ShopsCta() {
  const posthog = usePostHog()
  return (
    <a
      href="#shops"
      onClick={() => {
        posthog?.capture('cta_clicked', { location: 'home_hero', type: 'see_shops' })
      }}
      className="inline-flex items-center justify-center gap-2 py-3 px-7 text-base rounded-full whitespace-nowrap font-medium transition-colors border border-border bg-background shadow-sm text-foreground hover:bg-accent"
    >
      See a business like yours
    </a>
  )
}

/** A group's name and its one-line promise, above the features that deliver it. */
function GroupIntro({ label, promise }: { label: string; promise: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.5 }}
      className="text-center"
    >
      {/* The group's name on a rule across the page, so a new group reads as a new chapter. */}
      <div className="mx-auto flex max-w-3xl items-center gap-4">
        <span className="h-px flex-1 bg-linear-to-r from-transparent to-foreground/30" />
        <p className="rounded-full border border-foreground/20 bg-foreground/[0.05] px-4 py-1.5 font-mono text-xs/5 font-semibold uppercase tracking-widest text-foreground backdrop-blur-md">
          {label}
        </p>
        <span className="h-px flex-1 bg-linear-to-l from-transparent to-foreground/30" />
      </div>
      <p className="mt-6 mx-auto max-w-2xl font-heading text-2xl/9 font-light text-foreground text-balance sm:text-3xl/10">{promise}</p>
    </motion.div>
  )
}

interface TeammateAsk {
  /** A made-up teammate, like everyone else in the demos. */
  name: string
  text: string
}

/**
 * One feature, stacked down the middle of the page: the heading, a sentence or
 * two, optionally a teammate's message that sets the scene, the product doing
 * it, and where to read more.
 */
function FeatureStage({
  title,
  description,
  ask,
  visual,
  links = [],
}: {
  title: string
  description: string
  ask?: TeammateAsk
  visual: React.ReactNode
  links?: { label: string; href: string }[]
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.5 }}
      className="mx-auto max-w-2xl"
    >
      <div className="text-center">
        <h2 className="text-3xl/[1.12] font-heading font-light tracking-[-0.02em] text-foreground sm:text-4xl/[1.1] lg:text-[2.75rem]/[1.08] text-balance">{title}</h2>
        <p className="mt-4 mx-auto max-w-xl text-lg text-muted-foreground text-pretty">{description}</p>
      </div>

      {ask && (
        <div className="mt-10 flex items-end justify-end gap-3">
          <div className="max-w-md text-right">
            <p className="mb-1.5 text-xs text-muted-foreground">{ask.name}</p>
            <p className="inline-block rounded-2xl rounded-br-md border border-border bg-secondary/60 px-4 py-2.5 text-left text-[15px]/6 text-foreground">
              {ask.text}
            </p>
          </div>
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-background text-xs font-medium text-foreground"
          >
            {ask.name.split(' ').map((part) => part[0]).join('')}
          </span>
        </div>
      )}

      <div className={clsx('min-w-0', ask ? 'mt-5' : 'mt-10')}>{visual}</div>

      {links.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-2">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="group inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              {link.label}
              <ArrowRight aria-hidden className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </div>
      )}
    </motion.div>
  )
}

/** Two small cards side by side: a title and one line each. */
function PointGrid({ id, points }: { id?: string; points: { title: string; body: string }[] }) {
  return (
    <motion.div
      id={id}
      variants={GROUP}
      initial="hidden"
      whileInView="shown"
      viewport={{ once: true, margin: '-100px' }}
      className="mx-auto mt-20 grid max-w-3xl gap-4 sm:grid-cols-2"
    >
      {points.map((point) => (
        <motion.div key={point.title} variants={MEMBER} className="rounded-2xl border border-border bg-secondary/30 p-6 text-left">
          <h3 className="font-medium text-foreground">{point.title}</h3>
          <p className="mt-2 text-sm text-muted-foreground">{point.body}</p>
        </motion.div>
      ))}
    </motion.div>
  )
}

// ─── Sections ───────────────────────────────────────────────────────────────

// What a visitor can check for themselves before signing up. Facts about the
// product and the company, each true today; no customer logos, counts or
// quotes until there are real ones to show.
const HERO_FACTS = [
  { icon: Phone, text: 'Works from any US or Canadian cell phone' },
  { icon: MailCheck, text: 'Asks before it sends an email it wrote' },
  { icon: ShieldCheck, text: 'Your data never trains AI' },
]

// THE HERO IS THE AGENT AND THE WORDS: its orb, the headline, two sentences,
// the two buttons and what it costs. The app's own screens come further down,
// each beside the thing it does.
function Hero() {
  const price = usePrice()
  return (
    <section id="hero" className="relative flex flex-col">
      <div className="relative z-10 flex flex-col items-center px-6 lg:px-8 pt-14 sm:pt-20 pb-24 text-center">
        {/* The box holds the orb's place, so nothing moves when it is drawn. Its light reaches past the box. */}
        <div aria-hidden className="mb-9 h-28 w-28">
          <AgentOrb look={DEFAULT_ORB_LOOK} state="resting" size={112} />
        </div>
        <p className="mb-4 text-base font-medium text-foreground">AI agent for small businesses</p>
        <motion.h1
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: IN }}
          className="text-[2.75rem]/[1.08] font-heading font-light tracking-[-0.02em] text-foreground sm:text-6xl/[1.06] lg:text-[4.25rem]/[1.05] max-w-4xl text-balance"
        >
          An always-on agent that runs your business. Just call or text it.
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.08, ease: IN }}
          className="mt-6 max-w-2xl text-lg text-muted-foreground sm:text-xl text-pretty"
        >
          Native Intelligence reads your email, drafts the replies, and keeps track of your customers and what you promised
          them. You don’t need to know anything about AI. If you can make a phone call, you can use it.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.16, ease: IN }}
          className="mt-9 flex flex-col sm:flex-row items-center gap-3"
        >
          <PrimaryCta location="home_hero" />
          <ShopsCta />
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.24 }}
          className="mt-6 text-[15px] text-foreground text-pretty"
        >
          {priceLine(price)}
        </motion.p>

        <motion.ul
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.3 }}
          className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground"
        >
          {HERO_FACTS.map(({ icon: Icon, text }) => (
            <li key={text} className="inline-flex items-center gap-1.5">
              <Icon aria-hidden className="h-3.5 w-3.5" />
              {text}
            </li>
          ))}
        </motion.ul>
      </div>
    </section>
  )
}

// How the agent works with its person. Each sentence is how the product behaves
// today (lib/reach, lib/calls, lib/sms/approvals.ts, lib/work/agent-memory.ts).
const ALWAYS_ON_POINTS = [
  {
    title: 'Starts without being asked',
    body: 'An email comes in at midnight, and the reply is drafted before you’re up. When you promise someone something, it goes on your list.',
  },
  {
    title: 'Texts you, and picks up when you call',
    body: 'If you’re away from the app and it needs an answer, it texts your phone. Routine things wait until morning. Driving? Call its number and talk it through.',
  },
  {
    title: 'Checks with you first',
    body: 'Before it sends an email it wrote or deletes something, it asks. You can answer from your phone with a yes or a no.',
  },
  {
    title: 'Learns how you like things',
    body: 'It writes down what it picks up, like how you word a quote or which mornings suit a customer. You can read that list and delete anything that’s wrong.',
  },
]

/** A quiet link to where there is more, in the middle under a section. */
function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <div className="mt-12 flex justify-center">
      <Link href={href} className="group inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        {children}
        <ArrowRight aria-hidden className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </Link>
    </div>
  )
}

function AlwaysOnSection() {
  return (
    <SectionContainer id="always-on">
      <SectionIntro
        title="Call or text it like someone who works for you"
        lead="Ask what’s on today, or hand it a job on your way home. Call and it talks it over with you, or text and it texts back. When it needs something, it texts you."
      />
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-100px' }}
        transition={{ duration: 0.5, delay: 0.1 }}
        className="mx-auto mt-12 grid max-w-[908px] items-center gap-12 min-[900px]:mt-16 min-[900px]:grid-cols-[380px_minmax(0,1fr)] xl:gap-16"
      >
        <AgentTextThread />
        <motion.ul variants={GROUP} initial="hidden" whileInView="shown" viewport={{ once: true, margin: '-100px' }} className="grid gap-[26px] text-left">
          {ALWAYS_ON_POINTS.map((point) => (
            <motion.li key={point.title} variants={MEMBER}>
              <h3 className="text-[19px]/[26px] font-medium text-foreground">{point.title}</h3>
              <p className="mt-[5px] text-base/6 text-muted-foreground text-pretty min-[900px]:text-[17px]/[26px]">{point.body}</p>
            </motion.li>
          ))}
        </motion.ul>
      </motion.div>
      <MoreLink href="/features/agents">More about the agent</MoreLink>
    </SectionContainer>
  )
}

/** The same app with the work of eight kinds of business in it. */
function ShopsSection() {
  return (
    <SectionContainer id="shops">
      <SectionIntro
        title="Pick the business closest to yours"
        lead="See the app with that kind of work in it. All eight are made up, and the work is what the agent does today."
      />
      <ShopTabs />
    </SectionContainer>
  )
}

function DaySection() {
  return (
    <SectionContainer id="day">
      {/* From the first email to the night shift. It is tied to the scroll and
          holds in place with its heading, which is smaller than the others so
          both fit on one screen. */}
      <HeroDay
        intro={
          <div className="text-center">
            <h2 className="text-[1.75rem]/[1.1] font-heading font-light tracking-[-0.02em] text-foreground sm:text-[2.75rem]/[1.08] text-balance">One day, eight businesses</h2>
            <p className="mt-2 mx-auto max-w-2xl text-sm text-muted-foreground sm:mt-3 sm:text-lg text-pretty">Scroll from the first email to the night shift. Each stop is one of the eight.</p>
          </div>
        }
      />
    </SectionContainer>
  )
}

function DoesSection() {
  return (
    <SectionContainer id="memory">
      <GroupIntro
        label="What it takes off your hands"
        promise="It remembers what people told you, and what you told them you’d do."
      />
      <div className="mt-20 space-y-28 lg:space-y-36">
        <FeatureStage
          title="Ask it what you quoted last week"
          description="Or what a customer said about parking. You get the answer and the email or call it came from."
          visual={<AppScreen screen="autoChat" />}
          links={[{ label: 'More about the agent', href: '/features/agents' }]}
        />
        <FeatureStage
          title="Your customer list fills itself in"
          description="The first time someone emails you, they’re added. After an email or a recorded call, it updates their notes and where the sale stands. If it gets one wrong, you can undo it."
          ask={{ name: 'Marco', text: 'I’m covering Harbor Hotel this week. What do I need to know?' }}
          visual={<AppScreen screen="cleanerContact" />}
          links={[{ label: 'More about customers', href: '/features/crm' }]}
        />
        <FeatureStage
          title="What you promise goes on the list"
          description="Say “I’ll have it by Tuesday” in an email, in team chat or on a call you’re recording. It becomes a to-do with that person’s name and the date."
          ask={{ name: 'Rosa', text: 'I’ll have both rugs back at Elm Street by Tuesday.' }}
          visual={<AppScreen screen="rugList" />}
          links={[{ label: 'More about to-dos', href: '/features/tasks' }]}
        />
      </div>
      <PointGrid
        id="agents"
        points={[
          {
            title: 'Give it a regular job',
            body: 'Tell it what should happen and when, like a list of the week’s bookings every Monday morning.',
          },
          {
            title: 'Show it your way once',
            body: 'Write down how you do something, like an estimate, and it does it that way from then on.',
          },
        ]}
      />
    </SectionContainer>
  )
}

function CallsSection() {
  const points = [
    { title: 'The call apps you already use', body: 'Zoom, Google Meet, Microsoft Teams, Webex, and phone calls you take on the Mac.' },
    { title: 'A nudge before each meeting', body: 'It reminds you, and the reminder has a button that starts the recording.' },
    { title: 'Answers while you talk', body: 'Someone asks about last year’s order? Type the question and it looks it up.' },
    { title: 'No Mac?', body: 'Everything else works in a web browser. A Windows version is being built.' },
  ]
  return (
    <SectionContainer id="desktop">
      <div className="text-center">
        <SectionIntro
          title="On a Mac, it takes notes on your calls"
          lead="Add the Mac app and it writes up any call you take on that computer, with the decisions and the next steps. The notes are there when you hang up."
        />
        <div className="mt-8 flex justify-center">
          <DownloadCta location="home_desktop" primary />
        </div>
      </div>
      <div className="mt-16 grid items-center gap-12 lg:grid-cols-2">
        {/* The real call window, from the app. */}
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.97 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, margin: '-100px' }}
          transition={{ duration: 0.5, ease: IN }}
          className="mx-auto w-full max-w-md drop-shadow-xl"
        >
          <ThemePicture
            src="/screens/live-call.webp"
            alt="The call window during a meeting: the speakers, the meeting’s goal, three items it captured with an Add button, and the live assistant answering a question"
            width={954}
            height={1132}
          />
        </motion.div>
        <motion.ul variants={GROUP} initial="hidden" whileInView="shown" viewport={{ once: true, margin: '-100px' }} className="space-y-8 text-left">
          {points.map((point) => (
            <motion.li key={point.title} variants={MEMBER}>
              <h3 className="text-lg font-medium text-foreground">{point.title}</h3>
              <p className="mt-2 text-muted-foreground text-pretty">{point.body}</p>
            </motion.li>
          ))}
        </motion.ul>
      </div>
    </SectionContainer>
  )
}

/** The calculator opens with nothing ticked: a shop owner may pay for none of these. */
const NOTHING: readonly string[] = []

const BILL_WORDS: CalculatorWords = {
  perSeat: 'What you ticked, for one person',
  allSeats: 'For everyone who works with you',
  ours: 'Native Intelligence, for the same people',
  fewer: 'One person fewer',
  more: 'One more person',
}

function BillSection() {
  const price = usePrice()
  return (
    <SectionContainer id="workspace">
      <SectionIntro title="One bill for all of it" lead="Tick what you pay for today and see how it adds up beside one plan." />
      <div className="mt-14">
        <StackCalculator
          opening={NOTHING}
          openingSeats={1}
          words={BILL_WORDS}
          hideOursUntilPicked
          note={
            <>
              {price && `Native Intelligence is ${price} a month for each person. `}App prices are the ones each company publishes, read on {PRICES_READ_ON}.
            </>
          }
        />
      </div>

      <div className="mt-24 lg:mt-32">
        <WorkspaceHub />
        <p className="mx-auto mt-12 max-w-xl text-center text-sm text-muted-foreground text-pretty">
          Also inside: tools that check your website and track where it shows up on Google, and a studio for making videos and ads.
        </p>
      </div>
    </SectionContainer>
  )
}

// The section keeps the id `integrations` (the navbar and the side panel link
// to it), but it is about starting: what comes with you, and your phone.
const START_WITH = [
  { icon: Mail, name: 'Your email', body: 'Keep your address. All your accounts show up in one inbox.' },
  { icon: Calendar, name: 'Your calendar', body: 'It comes with the same sign-in.' },
  { icon: Smartphone, name: 'Your phone', body: 'Type in your cell number, then the code we text you.' },
  { icon: Building2, name: 'Your customers', body: 'Bring them in from a spreadsheet or from HubSpot.' },
  { icon: Table2, name: 'Your spreadsheets', body: 'Add an Excel or CSV file, and the agent can read it and keep it up to date.' },
]

function StartSection() {
  return (
    <SectionContainer id="integrations">
      <SectionIntro
        title="Start with the email you already have"
        lead="Sign in with Google or Microsoft and your email and calendar are there. Add your cell number, then call or text it. Bring the rest over when you’re ready."
      />
      <motion.div
        variants={GROUP}
        initial="hidden"
        whileInView="shown"
        viewport={{ once: true, margin: '-100px' }}
        className="mt-14 mx-auto max-w-3xl divide-y divide-border"
      >
        {START_WITH.map(({ icon: Icon, name, body }) => (
          <motion.div key={name} variants={MEMBER} className="flex items-center gap-5 py-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-background">
              <Icon aria-hidden className="h-5 w-5 text-foreground" />
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-medium text-foreground">{name}</h3>
              <p className="text-muted-foreground">{body}</p>
            </div>
          </motion.div>
        ))}
      </motion.div>
      <MoreLink href={SWITCHING_GUIDE}>How to move over</MoreLink>
    </SectionContainer>
  )
}

/** The questions, with the price in the last one when there is one to show. */
export const faqItems = (price: string | null) => [
  {
    q: 'Do I need to know anything about AI?',
    a: 'No. Talk to it the way you’d talk to a person, in your own words.',
  },
  {
    q: 'Can I call it?',
    a: 'Yes. Call its number from the cell phone you added and tell it what you need. If you ask for something that goes to a customer, it waits for your yes first.',
  },
  {
    q: 'Does it answer the phone for my customers?',
    a: 'Not yet. Today it works for you and your staff. We’re building the part where customers call or text your business number and reach your agent.',
  },
  {
    q: 'What does it do without asking?',
    a: 'It drafts replies, keeps your to-dos and customer list up to date, gets you ready for meetings and does the regular jobs you’ve set up. Sending an email it wrote or deleting something waits for your yes.',
  },
  {
    q: 'Who is it for?',
    a: 'People who run a small business and don’t want one more thing to learn. Use it on your own, or bring in your staff.',
  },
  {
    q: 'Do I have to move everything at once?',
    a: 'No. Start with your email and bring the rest over as you go.',
  },
  {
    q: 'Does something join my calls?',
    a: 'Only if you ask for it. The Mac app records from your own computer, so nothing joins. On a paid plan, you can also have the assistant join a meeting for you. Tell people you’re recording, since some states require it.',
  },
  {
    q: 'Is my information used to train AI?',
    a: 'No. Your conversations, documents, contacts and notes are never used to train AI models.',
  },
  {
    q: 'What does it cost?',
    a: `Your email, calendar, to-dos and customer list are free. The agent you call or text comes with the paid plans${price ? `, from ${price} a month for each person` : ''}. You can stop any time.`,
  },
]

function FaqSection() {
  const price = usePrice()
  return (
    <SectionContainer id="faq">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-center text-4xl/[1.08] font-heading font-light tracking-[-0.02em] text-foreground sm:text-5xl/[1.06]">
          Questions
        </h2>
        <div className="mt-10">
          <FaqList items={faqItems(price)} />
        </div>
      </div>
    </SectionContainer>
  )
}

function CTASection() {
  const price = usePrice()
  return (
    <SectionContainer id="cta">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.5 }}
        className="text-center"
      >
        <h2 className="text-4xl/[1.1] font-heading font-light tracking-[-0.02em] text-foreground sm:text-5xl/[1.08] lg:text-6xl/[1.06] text-balance">
          You run the shop. Native Intelligence runs the rest.
        </h2>
        <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground sm:text-xl text-pretty">{priceLine(price)}</p>
        <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-3">
          <PrimaryCta location="home_cta" />
          <a
            href="/pricing"
            className="inline-flex items-center justify-center gap-2 py-3 px-7 text-base rounded-full border border-foreground/15 bg-background shadow-sm whitespace-nowrap font-medium text-foreground hover:bg-accent transition-colors"
          >
            See the plans
          </a>
        </div>
      </motion.div>
    </SectionContainer>
  )
}

/**
 * `roadmap` is the "What we're building" section, rendered on the server by
 * page.tsx (it reads GitHub) and passed in as a ready node. It sits after the
 * FAQ, just before the closing CTA, and renders nothing when there is nothing
 * to show.
 */
export default function WorkspacePage({ roadmap }: { roadmap?: React.ReactNode }) {
  const router = useRouter()

  // The desktop app never shows this page: the script in <head> has left it
  // before it is drawn (components/desktop/straight-to-sign-in-script.tsx), and
  // this is for a link to `/` followed inside the app. A pure side effect: the
  // page always renders (SSR included), so crawlers get the full HTML.
  useEffect(() => {
    if (isDesktopApp() && !window.__niToSignIn) {
      router.replace('/login')
    }
  }, [router])

  return (
    <div data-home-page="" className="contents">
      <SiteShell outline={OUTLINE}>
        <Hero />
        <main>
          <AlwaysOnSection />
          <ShopsSection />
          <DaySection />
          <DoesSection />
          <CallsSection />
          <BillSection />
          <StartSection />
          <FaqSection />
          {roadmap}
          <CTASection />
        </main>
        <Footer />
      </SiteShell>
    </div>
  )
}
