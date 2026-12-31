'use client'

import { PreferenceActionButton, usePreferencesActions } from '@/components/views/preference-action'

/**
 * Entry detail BEFORE Save (§10, Page 4) — in the CRM's own shape.
 *
 * A candidate is not a CRM record until it is saved, so it has no
 * `CompanyDetailPanel` to open. What it gets instead is a panel built to the
 * SAME PLAN as that one (Liam, 2026-09-06: "make it look as similar as
 * possible to our CRM page, like how we display companies … reuse our details
 * panel on the side and show the details there"): the sub-header toolbar with
 * the tab pills on the left and the verbs on the right, a content column of
 * the CRM's width, and the properties sidebar beside it, width-driven exactly
 * as the CRM's is. Once the company is published, the CRM panel opens in this
 * same pop-up and nothing about the layout moves.
 *
 * WHAT GOES WHERE, and why nothing is printed twice — the old panel stacked
 * name, one-liner, "Fit", the research blob and a Details list in one scroll,
 * and the why-fit paragraph, the one-liner and the domain each appeared in
 * two of them:
 *
 *   - Overview: identity (favicon, name, the match-score chip), the
 *     description, the MATCH block (the verdict and the page behind it), the
 *     signals, and the people found here. The verdict lives here and only
 *     here.
 *   - Details: every research fact in the CRM's sections (About, Size &
 *     revenue, Funding, Leadership, Products & services, Technology,
 *     Signals), each with its copy button and source dot — the model is
 *     `buildProspectDetails`, a catalog over the same blob reader the CRM's
 *     Details tab uses.
 *   - People: the person entries found at this company, and Find people.
 *   - Sidebar: the short facts (domain, size, headquarters, founded, funding)
 *     as read-only property rows, then the Prospecting group (stage, how it
 *     was found) and the Research group (enriched when, how many sources,
 *     View details) — the twin of the CRM's Enrichment group.
 *
 * The panel draws NO HEADER OF ITS OWN: the list detail mounts it under the
 * shared `DetailBreadcrumbHeader`, which carries the crumb, the back button
 * and prev/next. Closing is that header's job and Escape's, so this takes no
 * `onClose`.
 *
 * A PERSON ENTRY IS THE SAME PLAN with the contact panel's furniture: an
 * initial in the avatar slot, an IDENTITY block where the company has its
 * Match block (fit is scored on the account; a per-person grade would be a
 * number nobody computed), job title / company / email / LinkedIn as the
 * sidebar's properties, and Save gated in the panel for a `needs_review`
 * person — the one place the evidence for that judgement is on screen.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BadgeCheck,
  Banknote,
  Briefcase,
  Building2,
  CalendarDays,
  CircleDashed,
  ExternalLink,
  Factory,
  Globe,
  Landmark,
  Link as LinkIcon,
  Loader2,
  Mail,
  MapPin,
  Search,
  Send,
  Sparkles,
  Telescope,
  UserRound,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { CopyValueButton } from '@/components/views/copy-value-button'
import { PropertyGroup } from '@/components/views/property-group'
import { usePropertiesVisible } from '@/components/views/use-properties-visible'
import { WindowProperties, WindowActions } from '@/components/views/window-properties'
import { DETAIL_TAB_ROW, DetailTabs } from '@/components/views/page-tabs'
import { ESTIMATED_ACCOUNT_CARD_DOLLARS, ESTIMATED_PEOPLE_CALL_DOLLARS } from '@/lib/prospecting/spend'
import { NEEDS_CHECK_TEXT, dollars, type Noun } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import type { DetailField } from '@/lib/crm/enrichment-details'
import {
  buildProspectDetails,
  candidateOf,
  entrySources,
  personRelevance,
  prospectFacts,
  researchValue,
  type ProspectDetailsModel,
} from '@/lib/prospecting/details'
import { entryEvidenceUrl, hostOf } from '@/lib/prospecting/evidence'
import { fitScoreWord } from '@/lib/prospecting/fit-display'
import {
  KNOWN_PEOPLE_PHRASES,
  foundOnlyKnownPeople,
  knownPeopleSummary,
  readPeopleSearch,
} from '@/lib/prospecting/people-search'
import type { ProspectListEntryRow, ProspectPeopleSearch } from '@/lib/prospecting/types'
import { ContentTransition } from '../views/transitions'
import {
  BlockField,
  DetailSectionView,
  DetailsEmptyState,
  DetailsStatusLine,
  SourceMark,
  SourcesList,
  UnverifiedGroup,
} from '../views/details-tab-parts'
import type { SequencedState } from './api'
import { DISMISS_REASON_LABELS } from './dismiss-reason-dialog'
import { FitScore } from './fit-score'
import { NO_EMAIL_REASON, sequencedLabel, sequencedTitle } from './ui-helpers'

// ============================================================
// Vocabulary
// ============================================================

/**
 * The person identity gate, in words (§7 Stage 4).
 *
 * `anchored` means at least one field survived `demoteUnrelatedPersonSources`
 * at high or medium against the company's own domain — i.e. a page on that
 * company's site says this person works there. `needs_review` is the Devin
 * Marsh case: a plausible person whose employer we could not confirm, which is
 * why those rows are excluded from bulk save and need a per-row look.
 */
function normalise(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase()
}

/**
 * The entry's stage, honestly. `STAGE_LABELS.saved` still reads "Saved to
 * CRM" for the index's stage bar, but since migration 259 Save is curation:
 * a saved entry is ON THE LIST and reaches the CRM only when the list is
 * published, and the sidebar must not claim otherwise.
 */
function stageText(entry: ProspectListEntryRow): string {
  if (entry.stage === 'dismissed') {
    const reason = entry.dismissed_reason ? DISMISS_REASON_LABELS[entry.dismissed_reason] : null
    return reason ? `Dismissed: ${reason.toLowerCase()}` : 'Dismissed'
  }
  if (entry.stage === 'saved') return entry.published_at ? 'In your Contacts' : 'Saved on this list'
  return 'New'
}

// ============================================================
// Props
// ============================================================

export interface EntryPanelProps {
  entry: ProspectListEntryRow
  /** A save or dismiss is in flight — every verb disables together. */
  busy?: boolean
  /** No `onClose`: the panel draws no header. Closing is owned by the shared
   *  `DetailBreadcrumbHeader` the list detail mounts above it (and by Escape),
   *  which is the same back affordance every other detail page in the app has. */
  onSave: (options?: { confirmUnverified?: boolean }) => void
  onDismiss: () => void
  /** Companies only: run the full profile (and THE score) for this one
   *  company — the panel's twin of the row's Enrich button. */
  onProfile?: () => void
  /** Companies only: search for decision makers at this company — the row's
   *  Find people, reachable from the People tab and the toolbar. */
  onFindPeople?: () => void
  /** The profile run that will score this company is live right now. */
  profiling?: boolean
  /** The live people run is searching this company right now. */
  findingPeople?: boolean
  /** The person entries found at this company (their `parent_entry_id` is
   *  this entry). The page holds every entry on the list, so it passes them
   *  rather than the panel fetching its own. */
  people?: ProspectListEntryRow[]
  /** Open one of those people in this same pop-up. */
  onOpenPerson?: (person: ProspectListEntryRow) => void
  /** Any entry on the list by id — the "already in this list" note names
   *  the row a found person duplicates, and the account it sits under. */
  lookupEntry?: (id: string) => ProspectListEntryRow | undefined
  /** Open that row in this same pop-up. */
  onOpenEntry?: (entry: ProspectListEntryRow) => void
  /** Open the account this person hangs off. Absent (or the parent entry not
   *  loaded) simply renders the company as text — a link that goes nowhere is
   *  worse than a name. */
  onOpenParent?: (parentEntryId: string) => void
  /** The parent account's display name, when the page has it. Falls back to
   *  the denormalised `candidate.company_name`. */
  parentName?: string | null
  /** Save-then-enroll (§8). People only; a company has no contact to enroll. */
  onAddToSequence?: () => void
  /** Opens the Contacts record this one became. */
  onOpenInContacts?: () => void
  /** What this list calls its businesses. */
  noun?: Noun
  /** People searches that cost nothing (their own plan). */
  free?: boolean
  /** This person's DERIVED sequence membership, when they are saved and in
   *  one. Never a column — see `ui-helpers.sequencedLabel`. */
  sequenced?: SequencedState | null
}

export function EntryPanel(props: EntryPanelProps) {
  // A person is a different panel: no match block (fit lives on the account),
  // an identity block instead, and a Save gated on the identity check rather
  // than on the entity kind. Dispatched here rather than at the call site so
  // the list detail keeps ONE overlay descriptor for "an unsaved entry".
  if (props.entry.kind === 'person') return <PersonPanel {...props} />
  return <CompanyEntryPanel {...props} />
}

// ============================================================
// The frame both panels share — the CRM panel's plan
// ============================================================

const TAB_LABELS: Record<string, string> = {
  overview: 'Overview',
  details: 'Details',
  people: 'People',
}

/**
 * Toolbar (tab pills + verbs), an optional notice band, then the body: the
 * content column at the CRM's 736px beside the 289px properties sidebar,
 * centred as a pair. The sidebar is width-driven, not toggled — up whenever
 * the pop-up is wide enough, gone when it is not — through the same hook the
 * CRM panels use, so the two surfaces step aside at the same width.
 */
function PanelFrame<T extends string>({
  tabs,
  activeTab,
  onTab,
  counts,
  verbs,
  notice,
  contentKey,
  sidebar,
  children,
}: {
  tabs: readonly T[]
  activeTab: T
  onTab: (tab: T) => void
  counts?: Partial<Record<T, number>>
  verbs: React.ReactNode
  notice?: React.ReactNode
  contentKey: string
  sidebar: React.ReactNode
  children: React.ReactNode
}) {
  const panelBodyRef = useRef<HTMLDivElement>(null)
  const propertiesOpen = usePropertiesVisible(panelBodyRef)

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Sub-header toolbar, as every detail page's first row: the tabs from the
          far left (Liam, 11-23; components/views/page-tabs.tsx), the verbs at the end. */}
      <div data-prospect-toolbar className={DETAIL_TAB_ROW}>
        <DetailTabs
          label="Prospect"
          tabs={tabs.map((tab) => ({ id: tab, label: TAB_LABELS[tab] ?? tab, count: counts?.[tab], data: { 'data-prospect-tab': tab } }))}
          value={activeTab}
          onChange={onTab}
        />
        <WindowActions className="ml-auto flex items-center gap-1">{verbs}</WindowActions>
      </div>

      {notice}

      <ContentTransition contentKey={contentKey} className="flex min-h-0 flex-1 flex-col">
        <div ref={panelBodyRef} className="flex min-h-0 flex-1 justify-center">
          {/* Left: tab content */}
          <div className="mx-auto flex min-h-0 w-full max-w-[736px] min-w-0 flex-col">
            {children}
          </div>

          {/* Page-level properties inspector. */}
          <WindowProperties key={contentKey} title="Prospect" fallbackVisible={propertiesOpen}>
                  <div data-prospect-sidebar className="space-y-4 p-4">{sidebar}</div>
                </WindowProperties>
        </div>
      </ContentTransition>
    </div>
  )
}

/** A thin rule between the research verbs and the decision verbs. */
function VerbDivider() {
  const inPreferences = usePreferencesActions()
  return <div aria-hidden className={inPreferences ? "my-1 h-px w-full bg-border" : "mx-1 h-5 w-px shrink-0 bg-border"} />
}

// ============================================================
// Sidebar rows
// ============================================================

/**
 * One read-only property row — the shape of the CRM's `TextPropertyRow`
 * (icon, value, hover copy button, provenance dot) without the input, since a
 * candidate's facts are read off the web and edited only once it is a record.
 * The dot is the Details tab's own `SourceMark`, so it links to the page.
 */
function FactRow({
  icon,
  value,
  display,
  href,
  label,
  field,
  ...rest
}: {
  icon: React.ReactNode
  /** The raw value — what the copy button copies. */
  value: string | null | undefined
  /** How it reads in the row, when not the raw value ("201-500 employees"). */
  display?: string
  /** Render the value as an external link. */
  href?: string
  /** Names the copy button ("Copy domain"). */
  label: string
  /** The field behind the value, for the provenance dot. */
  field?: DetailField | null
} & Record<`data-${string}`, string | undefined>) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  const shown = display ?? text
  return (
    <div {...rest} className="group/row flex h-8 items-center gap-2 px-2">
      {icon}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={shown}
          className="min-w-0 flex-1 truncate text-sm hover:underline"
        >
          {shown}
        </a>
      ) : (
        <span title={shown} className="min-w-0 flex-1 truncate text-sm">
          {shown}
        </span>
      )}
      <CopyValueButton value={text} label={label} />
      {field && <SourceMark field={field} />}
    </div>
  )
}

/** A row that states something rather than holding a value — no copy button. */
function InfoRow({
  icon,
  children,
  muted = true,
  ...rest
}: {
  icon: React.ReactNode
  children: React.ReactNode
  muted?: boolean
} & Record<`data-${string}`, string | undefined>) {
  return (
    <div
      {...rest}
      className={cn(
        'flex min-h-8 items-center gap-2 px-2 py-1 text-sm',
        muted && 'text-muted-foreground',
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </div>
  )
}

const ROW_ICON = 'h-4 w-4 shrink-0 text-muted-foreground'


// ============================================================
// Company
// ============================================================

const VERB = 'h-8 gap-1.5 rounded-full px-3 text-[13px]'
const VERB_MAIN = 'h-8 gap-1.5 rounded-full px-3.5 text-[13px]'

const COMPANY_TABS = ['overview', 'details', 'people'] as const
type CompanyTab = (typeof COMPANY_TABS)[number]

/**
 * The leading glyph: the company's own favicon in the CRM logo's 40px disc,
 * falling back to the CRM's Building2 for a domain-less candidate or a
 * favicon that will not load. Keyed off the domain so stepping to another
 * company retries rather than inheriting the previous one's failure.
 */
function CompanyGlyph({ domain }: { domain: string | null }) {
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const trimmed = domain?.trim() ?? ''
  const failed = trimmed !== '' && failedFor === trimmed
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
      {trimmed && !failed ? (
        <img
          data-prospect-favicon={trimmed}
          src={`https://www.google.com/s2/favicons?domain=${trimmed}&sz=64`}
          alt=""
          className="h-5 w-5 rounded-[4px]"
          onError={() => setFailedFor(trimmed)}
        />
      ) : (
        <Building2 className="h-5 w-5" />
      )}
    </div>
  )
}

function CompanyEntryPanel({
  entry,
  busy = false,
  onSave,
  onDismiss,
  onProfile,
  onFindPeople,
  profiling = false,
  findingPeople = false,
  people = [],
  onOpenPerson,
  lookupEntry,
  onOpenEntry,
  onOpenInContacts,
  noun,
  free = false,
}: EntryPanelProps) {
  const [tab, setTab] = useState<CompanyTab>('overview')
  const candidate = candidateOf(entry)
  const model = useMemo(() => buildProspectDetails(entry), [entry])
  const facts = useMemo(() => prospectFacts(entry), [entry])

  const displayName = candidate.name || candidate.domain || 'Unknown candidate'
  const domain = candidate.domain?.trim() || null
  const scope = domain || displayName
  const description = candidate.one_liner?.trim() || researchValue(entry.research, 'one_liner')
  const scored = typeof entry.fit_score === 'number'
  const saved = entry.stage === 'saved'
  const dismissed = entry.stage === 'dismissed'
  const unresolved = entry.identity_state === 'unresolved'
  /** The page that surfaced this company — the SHARED definition the list
   *  row uses when "Why" is on, so the two never disagree. */
  const evidenceUrl = entryEvidenceUrl(entry)
  const evidenceHost = evidenceUrl ? hostOf(evidenceUrl) : null
  const word = fitScoreWord(entry.fit_score)
  const signals = model.sections.find((s) => s.key === 'signals') ?? null
  /** The last people search found people and kept none of them — every hit
   *  was already known. The honest state, in place of "No people found yet". */
  const peopleSearch = readPeopleSearch(entry.candidate)
  const knownOnly = people.length === 0 && foundOnlyKnownPeople(peopleSearch)
  /** "Researching…" only while a run is about to score THIS company. */
  const researching = profiling && !scored && !dismissed && !unresolved
  const canAct = !dismissed && !unresolved
  /** Exa's entity id, as the harvest stores it — the library URL itself for
   *  a `result_entity` row, a bare id for older rows. Either way, one link. */
  const exaHref = candidate.exa_entity_id
    ? /^https?:\/\//i.test(candidate.exa_entity_id)
      ? candidate.exa_entity_id
      : `https://exa.ai/library/organization/${candidate.exa_entity_id}`
    : null
  const hasFacts =
    Boolean(facts.domain) ||
    Boolean(facts.website || facts.industry || facts.employees || facts.headquarters) ||
    Boolean(facts.founded || facts.fundingStage || facts.totalRaised)

  const inContacts = saved && Boolean(entry.published_at)
  const verbs = (
    <>
      {onFindPeople && canAct && (
        <PreferenceActionButton
          variant="ghost"
          size="sm"
          className={VERB}
          onClick={onFindPeople}
          disabled={busy || findingPeople}
        >
          <Users className="h-3.5 w-3.5" />
          {findingPeople
            ? 'Looking for people'
            : `${people.length > 0 ? 'Find more people' : 'Find people'}${free ? '' : `, about ${dollars(ESTIMATED_PEOPLE_CALL_DOLLARS)}`}`}
        </PreferenceActionButton>
      )}
      {onProfile && !scored && canAct && (
        <PreferenceActionButton variant="ghost" size="sm" className={VERB} onClick={onProfile} disabled={busy || researching}>
          <Sparkles className="h-3.5 w-3.5" />
          {researching ? 'Scoring' : `Score${free ? '' : `, about ${dollars(ESTIMATED_ACCOUNT_CARD_DOLLARS)}`}`}
        </PreferenceActionButton>
      )}
      {!dismissed && (
        <PreferenceActionButton variant="ghost" size="sm" className={VERB} onClick={onDismiss} disabled={busy}>
          Dismiss
        </PreferenceActionButton>
      )}
      {inContacts && onOpenInContacts ? (
        <PreferenceActionButton variant="secondary" size="sm" className={VERB_MAIN} onClick={onOpenInContacts}>
          <Building2 className="h-3.5 w-3.5" />
          Open in Contacts
        </PreferenceActionButton>
      ) : (
        <PreferenceActionButton size="sm" className={VERB_MAIN} onClick={() => onSave()} disabled={busy || saved || unresolved}>
          {saved ? (inContacts ? 'In Contacts' : 'Saved') : 'Save'}
        </PreferenceActionButton>
      )}
    </>
  )

  const sidebar = (
    <>
      <PropertyGroup title="Properties">
        {hasFacts ? (
          <>
            <FactRow
              icon={<Globe className={ROW_ICON} />}
              value={facts.domain}
              href={facts.domain ? `https://${facts.domain}` : undefined}
              label="Domain"
            />
            <FactRow
              icon={<LinkIcon className={ROW_ICON} />}
              value={facts.website?.value}
              href={
                facts.website
                  ? /^https?:\/\//i.test(facts.website.value)
                    ? facts.website.value
                    : `https://${facts.website.value}`
                  : undefined
              }
              label="Website"
              field={facts.website}
            />
            <FactRow
              icon={<Factory className={ROW_ICON} />}
              value={facts.industry?.value}
              label="Industry"
              field={facts.industry}
            />
            {/* The headcount the slim row stopped showing — it lives here,
                beside the other facts, rather than as a chip in the header. */}
            <FactRow
              data-prospect-employees=""
              icon={<Users className={ROW_ICON} />}
              value={facts.employees?.value}
              display={facts.employees ? `${facts.employees.value} employees` : undefined}
              label="Employee count"
              field={facts.employees}
            />
            <FactRow
              icon={<MapPin className={ROW_ICON} />}
              value={facts.headquarters?.value}
              label="Headquarters"
              field={facts.headquarters}
            />
            <FactRow
              icon={<CalendarDays className={ROW_ICON} />}
              value={facts.founded?.value}
              display={facts.founded ? `Founded ${facts.founded.value}` : undefined}
              label="Founded year"
              field={facts.founded}
            />
            <FactRow
              icon={<Landmark className={ROW_ICON} />}
              value={facts.fundingStage?.value}
              label="Funding stage"
              field={facts.fundingStage}
            />
            <FactRow
              icon={<Banknote className={ROW_ICON} />}
              value={facts.totalRaised?.value}
              display={facts.totalRaised ? `${facts.totalRaised.value} raised` : undefined}
              label="Total raised"
              field={facts.totalRaised}
            />
          </>
        ) : (
          <p className="px-2 text-xs text-muted-foreground">I haven’t read its site yet.</p>
        )}
      </PropertyGroup>

      {/* Per-list facts that never reach the CRM record: where this
          candidate stands on the list and how it got here. */}
      <PropertyGroup title="On this list">
        <InfoRow icon={<Telescope className={ROW_ICON} />} muted={false}>
          {stageText(entry)}
        </InfoRow>
        {entry.discovery_angle && (
          <InfoRow icon={<Search className={ROW_ICON} />}>{`Found by searching “${entry.discovery_angle}”`}</InfoRow>
        )}
        {exaHref && (
          <InfoRow icon={<ExternalLink className={ROW_ICON} />}>
            <a
              href={exaHref}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground hover:underline"
              title="This business on Exa"
            >
              View on Exa
            </a>
          </InfoRow>
        )}
      </PropertyGroup>

    </>
  )

  return (
    <PanelFrame
      tabs={COMPANY_TABS}
      activeTab={tab}
      onTab={setTab}
      counts={{ people: people.length }}
      verbs={verbs}
      contentKey={entry.id}
      sidebar={sidebar}
    >
      {tab === 'overview' && (
        <ScrollArea className="h-full">
          <div className="space-y-7 px-8 pb-10">
            <div className="flex items-center gap-3.5 pt-6">
              <CompanyGlyph domain={domain} />
              <div className="min-w-0 flex-1">
                <div className="group/row flex min-w-0 items-center gap-1">
                  <h1 className="min-w-0 truncate text-xl font-semibold leading-7">{displayName}</h1>
                  <CopyValueButton value={displayName} label="name" />
                </div>
                {description && <p className="line-clamp-2 text-sm leading-5 text-muted-foreground">{description}</p>}
              </div>
              <FitScore score={entry.fit_score} />
            </div>
            {unresolved && <p className="text-sm text-muted-foreground">I couldn’t find a website for this one, so there’s nothing to read or save yet.</p>}

            <section className="space-y-1">
              <h2 className={PART}>{typeof entry.fit_score === 'number' && entry.fit_score < 40 ? 'Why it’s a weak fit' : 'Why it fits'}</h2>
              <p className={cn('text-[15px] leading-[23px]', !entry.fit_rationale && 'text-muted-foreground')}>
                {entry.fit_rationale || (researching ? 'I’m reading its site now. The score comes when I’m done.' : scored ? 'There’s no reason saved with this score.' : 'It has no score yet.')}
              </p>
              {evidenceUrl && <SourceLink url={evidenceUrl} title={entrySources(entry).find((s) => s.url === evidenceUrl)?.title ?? null} mark />}
            </section>

            {signals && signals.fields.length > 0 && (
              <section className="space-y-1">
                <h2 className={PART}>{signals.title}</h2>
                {signals.fields.map((field) => (
                  <div key={field.key} className="space-y-1">
                    <p className="text-[15px] leading-[23px]">{field.value}</p>
                    {field.sourceUrl && <SourceLink url={field.sourceUrl} title={field.sourceTitle} />}
                  </div>
                ))}
              </section>
            )}

            <section className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className={PART}>People</h2>
                {people.length > 5 && (
                  <button type="button" onClick={() => setTab('people')} className="text-[13px] text-muted-foreground hover:text-foreground">
                    See all {people.length}
                  </button>
                )}
              </div>
              {people.length > 0 ? (
                people.slice(0, 5).map((person) => <PersonRow key={person.id} person={person} onOpen={onOpenPerson} noun={noun} />)
              ) : knownOnly && peopleSearch && !findingPeople ? (
                <KnownPeopleNote search={peopleSearch} lookupEntry={lookupEntry} onOpenEntry={onOpenEntry} />
              ) : (
                <p className="text-sm text-muted-foreground">{findingPeople ? 'I’m looking for people now.' : 'None found yet.'}</p>
              )}
            </section>
          </div>
        </ScrollArea>
      )}

      {tab === 'details' && (
        <ScrollArea className="h-full">
          <ProspectDetailsTab model={model} enriching={researching} scope={scope} />
        </ScrollArea>
      )}

      {tab === 'people' && (
        <ScrollArea className="h-full">
          <div className="space-y-4 px-8 pb-10 pt-6">
            {people.length === 0 ? (
              <div className="space-y-2 text-sm text-muted-foreground">
                {findingPeople ? (
                  <p>I’m looking for people at {displayName} now. They show up here as I find them.</p>
                ) : knownOnly && peopleSearch ? (
                  <>
                    <p className="font-medium text-foreground">{knownPeopleSummary(peopleSearch)}</p>
                    <KnownPeopleNote search={peopleSearch} lookupEntry={lookupEntry} onOpenEntry={onOpenEntry} bare />
                    <p>Looking again finds the same people{free ? '' : ' and costs the same'}.</p>
                  </>
                ) : (
                  <p>{peopleSearch ? `I looked and found no one at ${displayName}.` : `I haven’t looked for people at ${displayName} yet.`}</p>
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {people.map((person) => (
                  <PersonRow key={person.id} person={person} onOpen={onOpenPerson} noun={noun} />
                ))}
              </div>
            )}
          </div>
        </ScrollArea>
      )}
    </PanelFrame>
  )
}

/**
 * The company's Details tab — the CRM's, over the candidate's research:
 * status line, then every fact in its section with the copy button and the
 * source dot, then the Unverified quarantine and the sources.
 */
function ProspectDetailsTab({
  model,
  enriching,
  scope,
}: {
  model: ProspectDetailsModel
  enriching: boolean
  scope: string
}) {
  const hasAnything = model.fieldCount > 0 || model.unverified.length > 0
  return (
    <div className="space-y-7 px-8 pb-10 pt-6">
      <p className="text-sm text-muted-foreground">
        {enriching
          ? 'I’m reading its site now.'
          : model.enrichedAt
            ? `Read ${daysAgo(model.enrichedAt)}${model.sources.length > 0 ? ` from ${model.sources.length} ${model.sources.length === 1 ? 'page' : 'pages'}` : ''}.`
            : hasAnything
              ? 'This is from the search. I haven’t read its site yet.'
              : 'I haven’t read its site yet.'}
      </p>
      {!hasAnything ? (
        model.status === 'enriched' && !enriching && <p className="text-sm">I read it and found nothing I could be sure was about {scope}.</p>
      ) : (
        <>
          {model.sections.map((section) => (
            <DetailSectionView key={section.key} section={section} />
          ))}
          <UnverifiedGroup fields={model.unverified} scope={scope} title={`${model.unverified.length} ${model.unverified.length === 1 ? 'thing' : 'things'} I couldn’t confirm`} />
          <SourcesList sources={model.sources} title="Read from" />
        </>
      )}
    </div>
  )
}

/**
 * "1 found, already in this list" — what the last people search saw, when it
 * kept nobody. Each known person is named with the rule that turned them
 * away and, when the duplicate is on this list, the account it sits under,
 * as a link that opens it. This is the state that read as "No people found
 * yet" while the real firm's partners sat under a ghost row of the same name.
 */
function KnownPeopleNote({
  search,
  lookupEntry,
  onOpenEntry,
  bare = false,
}: {
  search: ProspectPeopleSearch
  lookupEntry?: (id: string) => ProspectListEntryRow | undefined
  onOpenEntry?: (entry: ProspectListEntryRow) => void
  /** Without the summary line — the People tab's empty state already leads
   *  with it. */
  bare?: boolean
}) {
  return (
    <div
      data-prospect-people-known
      className={cn('space-y-1 text-xs text-muted-foreground', !bare && 'px-2')}
    >
      {!bare && (
        <p>
          {knownPeopleSummary(search)}
          {search.capped > 0 ? `, ${search.capped} more than you asked for` : ''}.
        </p>
      )}
      <ul className="space-y-0.5">
        {search.known.map((known, i) => {
          const ref = known.ref_id && lookupEntry ? lookupEntry(known.ref_id) : undefined
          const parent =
            ref?.parent_entry_id && lookupEntry ? lookupEntry(ref.parent_entry_id) : undefined
          const parentCandidate = parent ? candidateOf(parent) : null
          const name = known.name ?? (ref ? candidateOf(ref).name : null) ?? 'Someone'
          const where = parentCandidate
            ? ` under ${parentCandidate.name ?? parentCandidate.domain ?? 'another row'}${
                parentCandidate.domain && parentCandidate.name ? ` (${parentCandidate.domain})` : ''
              }`
            : ''
          return (
            <li key={`${known.ref_id ?? known.name ?? 'k'}-${i}`} className="flex flex-wrap items-baseline gap-x-1">
              {ref && onOpenEntry ? (
                <button
                  type="button"
                  data-prospect-known-person={ref.id}
                  onClick={() => onOpenEntry(ref)}
                  className="text-foreground hover:underline"
                >
                  {name}
                </button>
              ) : (
                <span className="text-foreground">{name}</span>
              )}
              <span>
                · {KNOWN_PEOPLE_PHRASES[known.by]}
                {where}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One person found at the company — name, title, the email dot, the stage. */
function PersonRow({
  person,
  onOpen,
  noun,
}: {
  person: ProspectListEntryRow
  onOpen?: (person: ProspectListEntryRow) => void
  noun?: Noun
}) {
  const candidate = candidateOf(person)
  const name = candidate.name?.trim() || candidate.title?.trim() || person.candidate_key
  const email = candidate.email?.trim() ?? ''
  const fact =
    person.stage === 'dismissed'
      ? 'Dismissed'
      : person.identity_state === 'needs_review'
        ? `Check the ${noun?.one ?? 'business'}`
        : person.published_at
          ? 'In Contacts'
          : email
            ? 'Email found'
            : 'No email'
  return (
    <button
      type="button"
      data-prospect-person-row={person.id}
      onClick={() => onOpen?.(person)}
      disabled={!onOpen}
      className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent"
    >
      <Initials name={name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-5">{name}</span>
        {candidate.title && <span className="block truncate text-[13px] text-muted-foreground">{candidate.title}</span>}
      </span>
      <span title={email || undefined} className="shrink-0 text-[13px] text-muted-foreground">
        {fact}
      </span>
    </button>
  )
}

const PART = 'text-[15px] font-semibold leading-6'

function Initials({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('flex shrink-0 items-center justify-center rounded-full bg-foreground/[0.07] font-medium dark:bg-foreground/[0.13]', large ? 'size-11 text-sm' : 'size-8 text-[11px]')}
    >
      {name.split(' ').map((word) => word[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}
    </span>
  )
}

/** The page a claim came from. */
function SourceLink({ url, title, mark = false }: { url: string; title: string | null; mark?: boolean }) {
  const host = hostOf(url) ?? url
  return (
    <a
      {...(mark ? { 'data-prospect-citation': '' } : {})}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex max-w-full items-center gap-2 text-[13px] hover:underline"
    >
      <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{title || host}</span>
      {title && <span className="shrink-0 text-muted-foreground">{host}</span>}
    </a>
  )
}

function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return !Number.isFinite(days) || days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

// ============================================================
// Person
// ============================================================

const PERSON_TABS = ['overview', 'details'] as const
type PersonTab = (typeof PERSON_TABS)[number]

/**
 * A discovered PERSON, before Save — the contact panel's plan.
 *
 * WHAT REPLACES THE MATCH BLOCK: an identity block. Fit is scored on the
 * ACCOUNT, not on the person — a grade beside someone's name would be a
 * number nobody computed — so the question this panel has to answer is the
 * one the people stage actually risks getting wrong: is this the right person
 * at the right company? `identity_state` is that answer, and the line under
 * it names the mechanism: anchored via the company's own domain, or needs
 * review because nothing on that domain confirmed it.
 *
 * SAVE IS LIVE, AND GATED HERE. Save keeps an unverified person on the list
 * like anyone else; it is PUBLISH that holds them back (the list publish
 * skips `needs_review`). So on a saved, unpublished, unverified person the
 * toolbar offers "Publish anyway", the first click states what could not be
 * confirmed in a band under the toolbar — beside the Identity block that is
 * the evidence — and the second click carries `confirmUnverified` for THIS
 * ONE id. Bulk save has no such affordance on purpose.
 *
 * ADD TO SEQUENCE is Save-then-enroll (§8) and is disabled with the reason on
 * it when there is no email — which is most discovered people, and is why the
 * email state is a property row rather than a footnote.
 */
function PersonPanel({
  entry,
  busy = false,
  onSave,
  onDismiss,
  onOpenParent,
  parentName,
  onAddToSequence,
  sequenced,
  onOpenInContacts,
  noun,
}: EntryPanelProps) {
  const [tab, setTab] = useState<PersonTab>('overview')
  /** The two-click gate for an unconfirmed employer — see the header. */
  const [confirming, setConfirming] = useState(false)
  // The panel is reused as prev/next steps between people: an armed confirm
  // belongs to the person it was armed on, never the next one.
  useEffect(() => {
    setConfirming(false)
  }, [entry.id])
  const candidate = candidateOf(entry)
  const model = useMemo(() => buildProspectDetails(entry), [entry])
  const relevance = useMemo(() => personRelevance(entry), [entry])

  // Never empty, and title before key: an unnamed person with a job title is
  // legible; a linkedin slug as a heading is not.
  const displayName =
    candidate.name?.trim() || candidate.title?.trim() || entry.candidate_key || 'Unknown person'
  const company = parentName?.trim() || candidate.company_name?.trim() || candidate.domain || ''
  const title = candidate.title?.trim() || researchValue(entry.research, 'job_title')
  const seniority = candidate.seniority?.trim() || researchValue(entry.research, 'seniority')
  const scope = candidate.domain || displayName
  const dismissed = entry.stage === 'dismissed'
  const saved = entry.stage === 'saved'
  /** In the CRM group already (migration 259) — saved AND published. */
  const published = Boolean(entry.published_at)
  const needsReview = entry.identity_state === 'needs_review'
  const linkedin = (candidate.linkedin_url?.trim() || researchValue(entry.research, 'linkedin_url')) ?? ''
  const linkedinHref = linkedin
    ? linkedin.startsWith('http')
      ? linkedin
      : `https://${linkedin}`
    : ''
  const email = candidate.email?.trim() ?? ''
  const hasDetails =
    model.fieldCount > 0 || model.unverified.length > 0 || model.sources.length > 0
  /** The people card writes the same sentence as the one-liner AND as
   *  `why_relevant` for most people; when they match, the Relevance block —
   *  which carries the source — is the one copy. */
  const description = candidate.one_liner?.trim() || null
  const showDescription =
    description !== null &&
    !(relevance && normalise(relevance.value) === normalise(description))

  /** The parent account, as a link when the page can open it. A person
   *  entry's `company_id` is NULL by construction, so this is the ONLY route
   *  from a person back to the account that produced them. */
  const companyNode = company ? (
    entry.parent_entry_id && onOpenParent ? (
      <button
        type="button"
        onClick={() => onOpenParent(entry.parent_entry_id as string)}
        className="min-w-0 truncate text-left hover:text-foreground hover:underline"
      >
        {company}
      </button>
    ) : (
      <span className="min-w-0 truncate">{company}</span>
    )
  ) : null

  const heldBack = needsReview && saved && !published
  const canSequence = Boolean(onAddToSequence) && !sequenced && !dismissed
  const verbs = (
    <>
      {!dismissed && (
        <PreferenceActionButton variant="ghost" size="sm" className={VERB} onClick={onDismiss} disabled={busy}>
          Dismiss
        </PreferenceActionButton>
      )}
      {!saved && !dismissed && (
        <PreferenceActionButton variant="secondary" size="sm" className={VERB_MAIN} disabled={busy} onClick={() => onSave()}>
          Save
        </PreferenceActionButton>
      )}
      {published && onOpenInContacts && (
        <PreferenceActionButton variant="secondary" size="sm" className={VERB_MAIN} onClick={onOpenInContacts}>
          <UserRound className="h-3.5 w-3.5" />
          Open in Contacts
        </PreferenceActionButton>
      )}
      {heldBack && !confirming && (
        <PreferenceActionButton variant="secondary" size="sm" className={VERB_MAIN} disabled={busy} onClick={() => setConfirming(true)}>
          Add anyway
        </PreferenceActionButton>
      )}
      {canSequence && (
        <PreferenceActionButton size="sm" className={VERB_MAIN} disabled={busy || !email} title={email ? undefined : NO_EMAIL_REASON} onClick={onAddToSequence}>
          <Send className="h-3.5 w-3.5" />
          Add to a sequence
        </PreferenceActionButton>
      )}
    </>
  )

  const notice = confirming && needsReview && saved && !published ? (
    <div
      data-unverified-confirm
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-amber-500/[0.06] px-5 py-2"
    >
      <p className="min-w-0 flex-1 text-xs leading-snug">
        {NEEDS_CHECK_TEXT}
      </p>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          onClick={() => setConfirming(false)}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-7 text-xs"
          disabled={busy}
          onClick={() => {
            setConfirming(false)
            onSave({ confirmUnverified: true })
          }}
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Add to Contacts
        </Button>
      </div>
    </div>
  ) : null

  const sidebar = (
    <>
      <PropertyGroup title="Properties">
        <FactRow icon={<Briefcase className={ROW_ICON} />} value={title} label="Job title" />
        {company && (
          <div className="group/row flex h-8 items-center gap-2 px-2 text-sm">
            <Building2 className={ROW_ICON} />
            {companyNode}
            <CopyValueButton value={company} label="Company" />
          </div>
        )}
        <FactRow icon={<UserRound className={ROW_ICON} />} value={seniority} label="Seniority" />
        {/* Contact routes, and the honest absence of one. Most discovered
            people have LinkedIn and no email, and that is what decides
            whether they can be sequenced later. */}
        {email ? (
          <FactRow
            data-prospect-email=""
            icon={<Mail className={ROW_ICON} />}
            value={email}
            href={`mailto:${email}`}
            label="Email"
          />
        ) : (
          <InfoRow data-prospect-no-email="" icon={<Mail className={ROW_ICON} />}>
            <span className="italic text-muted-foreground/70">No email found</span>
          </InfoRow>
        )}
        {linkedinHref && (
          <div className="group/row flex h-8 items-center gap-2 px-2">
            <ExternalLink className={ROW_ICON} />
            <a
              data-prospect-linkedin
              href={linkedinHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate text-sm hover:underline"
              title={linkedin}
            >
              LinkedIn
            </a>
            <CopyValueButton value={linkedinHref} label="LinkedIn URL" />
          </div>
        )}
      </PropertyGroup>

      <PropertyGroup title="On this list">
        <InfoRow icon={<Telescope className={ROW_ICON} />} muted={false}>
          {stageText(entry)}
        </InfoRow>
        {sequenced && (
          <InfoRow icon={<Send className={ROW_ICON} />}>
            <span
              data-prospect-sequenced={sequenced.status}
              title={sequencedTitle(sequenced)}
              className={cn(
                'inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px]',
                sequenced.status === 'active'
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                  : 'border-border/60 bg-muted/40 text-muted-foreground',
              )}
            >
              {sequencedLabel(sequenced)}
            </span>
          </InfoRow>
        )}
      </PropertyGroup>
    </>
  )

  return (
    <PanelFrame
      tabs={PERSON_TABS}
      activeTab={tab}
      onTab={setTab}
      verbs={verbs}
      notice={notice}
      contentKey={entry.id}
      sidebar={sidebar}
    >
      {tab === 'overview' && (
        <ScrollArea className="h-full">
          <div className="space-y-7 px-8 pb-10">
            <div className="flex items-center gap-3.5 pt-6">
              <Initials name={displayName} large />
              <div className="min-w-0 flex-1">
                <div className="group/row flex min-w-0 items-center gap-1">
                  <h1 className="min-w-0 truncate text-xl font-semibold leading-7">{displayName}</h1>
                  <CopyValueButton value={displayName} label="name" />
                </div>
                {(title || companyNode) && (
                  <p className="flex min-w-0 items-baseline gap-1 text-sm text-muted-foreground">
                    {title && <span className="min-w-0 truncate">{title}</span>}
                    {title && companyNode && <span>at</span>}
                    {companyNode}
                  </p>
                )}
              </div>
            </div>

            {(relevance || showDescription) && (
              <section className="space-y-1">
                <h2 className={PART}>Why {displayName.split(' ')[0]}</h2>
                {relevance && <p className="text-[15px] leading-[23px]">{relevance.value}</p>}
                {showDescription && <p className="text-[15px] leading-[23px]">{description}</p>}
                {relevance?.sourceUrl && <SourceLink url={relevance.sourceUrl} title={relevance.sourceTitle} />}
              </section>
            )}

            <section className="space-y-1">
              <h2 className={PART}>Works there</h2>
              <p data-prospect-identity={entry.identity_state} className={cn('text-[15px] leading-[23px]', needsReview && 'text-[#8f4f00] dark:text-[#f0b45c]')}>
                {needsReview ? NEEDS_CHECK_TEXT : entry.identity_state === 'anchored' ? `Yes. Named on the ${noun?.one ?? 'business'}’s own site.` : 'I haven’t confirmed it.'}
              </p>
              {model.sources.slice(0, 2).map((source) => (
                <div key={source.url}>
                  <SourceLink url={source.url} title={source.title ?? null} />
                </div>
              ))}
            </section>

            <section className="space-y-1">
              <h2 className={PART}>Email</h2>
              {email ? (
                <div className="group/row flex items-center gap-1 text-[15px]">
                  <span className="w-[146px] shrink-0 text-[13px] text-muted-foreground">Work</span>
                  <a href={`mailto:${email}`} className="min-w-0 truncate hover:underline">
                    {email}
                  </a>
                  <CopyValueButton value={email} label="email" />
                </div>
              ) : (
                <p className="text-[15px] text-muted-foreground">I didn’t find one.</p>
              )}
            </section>
          </div>
        </ScrollArea>
      )}

      {tab === 'details' && (
        <ScrollArea className="h-full">
          <div className="space-y-7 px-8 pb-10 pt-6">
            {!hasDetails ? (
              <p className="text-sm text-muted-foreground">There’s nothing more than what’s on the first page.</p>
            ) : (
              <>
                {model.sections.map((section) => (
                  <DetailSectionView key={section.key} section={section} />
                ))}
                <UnverifiedGroup fields={model.unverified} scope={scope} title={`${model.unverified.length} ${model.unverified.length === 1 ? 'thing' : 'things'} I couldn’t confirm`} />
                <SourcesList sources={model.sources} title="Read from" />
              </>
            )}
          </div>
        </ScrollArea>
      )}
    </PanelFrame>
  )
}
