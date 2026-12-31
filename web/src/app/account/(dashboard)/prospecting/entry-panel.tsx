'use client'

import { PreferenceActionButton } from '@/components/views/preference-action'

/**
 * A business or a person found by a search, before it is in Contacts, in the
 * same plan as the Contacts pages: tabs at the left, what you can do at the
 * right, one column below.
 *
 *   - Overview: who it is, the score, why it fits, what's new there, and the
 *     people found. The reason is here and nowhere else.
 *   - Details: every fact with its copy button and source
 *     (`buildProspectDetails`), then where it stands on this list.
 *   - People: the ones found there, and Find people.
 *
 * A person has no score (that is the business's): in its place stands whether
 * they work there. The list draws the header, the arrows and the close button.
 */

import { useEffect, useMemo, useState } from 'react'
import { Building2, ExternalLink, Loader2, Send, Sparkles, UserRound, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { CopyValueButton } from '@/components/views/copy-value-button'
import { DETAIL_TAB_ROW, DetailTabs } from '@/components/views/page-tabs'
import { ESTIMATED_ACCOUNT_CARD_DOLLARS, ESTIMATED_PEOPLE_CALL_DOLLARS } from '@/lib/prospecting/spend'
import { NEEDS_CHECK_TEXT, capital, dollars, type Noun } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import {
  buildProspectDetails,
  candidateOf,
  entrySources,
  personRelevance,
  researchValue,
  type ProspectDetailsModel,
} from '@/lib/prospecting/details'
import { entryEvidenceUrl, hostOf } from '@/lib/prospecting/evidence'
import { KNOWN_PEOPLE_PHRASES, foundOnlyKnownPeople, knownPeopleSummary, readPeopleSearch } from '@/lib/prospecting/people-search'
import type { ProspectListEntryRow, ProspectPeopleSearch } from '@/lib/prospecting/types'
import { ContentTransition } from '../views/transitions'
import { DetailSectionView, SourcesList, UnverifiedGroup } from '../views/details-tab-parts'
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

/** Saved is on this list; in Contacts only once it was added there. */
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

/** The tabs and the verbs, an optional notice, then one column of text. What
 *  the CRM's panels keep in a properties sidebar is on the Details tab: this is
 *  a pop-up, with no column beside it. */
function PanelFrame<T extends string>({
  tabs,
  activeTab,
  onTab,
  counts,
  verbs,
  notice,
  contentKey,
  children,
}: {
  tabs: readonly T[]
  activeTab: T
  onTab: (tab: T) => void
  counts?: Partial<Record<T, number>>
  verbs: React.ReactNode
  notice?: React.ReactNode
  contentKey: string
  children: React.ReactNode
}) {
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
        <div className="ml-auto flex shrink-0 items-center gap-1">{verbs}</div>
      </div>

      {notice}

      <ContentTransition contentKey={contentKey} className="flex min-h-0 flex-1 flex-col">
        <div className="mx-auto flex min-h-0 w-full min-w-0 max-w-[696px] flex-1 flex-col">{children}</div>
      </ContentTransition>
    </div>
  )
}

// ============================================================
// Details rows
// ============================================================

/** A label and its value, with a copy button when there is a value to copy. */
function Line({ label, copy, children, ...rest }: { label: string; copy?: string; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div {...rest} className="group/row flex min-h-[35px] items-center gap-1 text-sm">
      <span className="w-[146px] shrink-0 text-[13px] text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate">{children}</span>
      {copy && <CopyValueButton value={copy} label={label.toLowerCase()} />}
    </div>
  )
}

const LINK = 'underline decoration-foreground/20 underline-offset-[3px] hover:decoration-foreground'

function WebLink({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <a {...rest} href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children}
    </a>
  )
}

/** What never reaches Contacts: where it stands on this list, and how it got here. */
function OnThisList({ entry, children }: { entry: ProspectListEntryRow; children?: React.ReactNode }) {
  return (
    <section data-prospect-on-list="">
      <h2 className={PART}>On this list</h2>
      <Line label="Now">{stageText(entry)}</Line>
      {children}
    </section>
  )
}

// ============================================================
// Company
// ============================================================

const VERB = 'h-8 gap-1.5 rounded-full px-3 text-[13px] text-muted-foreground hover:text-foreground'
/** The CRM's detail rows, with their labels in line with the headings. */
const FLUSH = '[&_.rounded-md]:-mx-2 [&_.w-28]:w-[134px] [&_.w-28]:text-[13px]'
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
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-foreground/[0.05] text-foreground dark:bg-foreground/[0.07]">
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

  const displayName = candidate.name || candidate.domain || 'Unnamed'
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

  return (
    <PanelFrame
      tabs={COMPANY_TABS}
      activeTab={tab}
      onTab={setTab}
      counts={{ people: people.length }}
      verbs={verbs}
      contentKey={entry.id}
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
          <ProspectDetailsTab model={model} enriching={researching} scope={scope} domain={domain}>
            <OnThisList entry={entry}>
              {entry.discovery_angle && <Line label="Found by searching">{entry.discovery_angle}</Line>}
              {exaHref && (
                <Line label="At Exa">
                  <WebLink href={exaHref}>View on Exa</WebLink>
                </Line>
              )}
            </OnThisList>
          </ProspectDetailsTab>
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
  domain,
  children,
}: {
  model: ProspectDetailsModel
  enriching: boolean
  scope: string
  domain: string | null
  children: React.ReactNode
}) {
  const hasAnything = model.fieldCount > 0 || model.unverified.length > 0
  const site = domain && !model.sections.some((s) => s.fields.some((f) => f.key === 'website')) ? domain : null
  return (
    <div className={cn('space-y-7 px-8 pb-10 pt-6', FLUSH)}>
      <p className="text-sm text-muted-foreground">
        {enriching
          ? 'I’m reading its site now.'
          : model.enrichedAt
            ? `Read ${daysAgo(model.enrichedAt)}${model.sources.length > 0 ? ` from ${model.sources.length} ${model.sources.length === 1 ? 'page' : 'pages'}` : ''}.`
            : hasAnything
              ? 'This is from the search. I haven’t read its site yet.'
              : 'I haven’t read its site yet.'}
      </p>
      {site && (
        <Line label="Website" copy={site}>
          <WebLink href={`https://${site}`}>{site}</WebLink>
        </Line>
      )}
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
      {children}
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
        className={cn('min-w-0 truncate text-left text-foreground', LINK)}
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

  return (
    <PanelFrame
      tabs={PERSON_TABS}
      activeTab={tab}
      onTab={setTab}
      verbs={verbs}
      notice={notice}
      contentKey={entry.id}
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
          <div className={cn('space-y-7 px-8 pb-10 pt-6', FLUSH)}>
            <section>
              {title && <Line label="Job" copy={title}>{title}</Line>}
              {company && <Line label={capital(noun?.one ?? 'business')} copy={company}>{companyNode}</Line>}
              {seniority && <Line label="Level">{seniority}</Line>}
              <Line label="Email" copy={email || undefined} data-prospect-email={email ? '' : undefined} data-prospect-no-email={email ? undefined : ''}>
                {email ? <a href={`mailto:${email}`} className="hover:underline">{email}</a> : <span className="text-muted-foreground">I didn’t find one.</span>}
              </Line>
              {linkedinHref && (
                <Line label="LinkedIn" copy={linkedinHref}>
                  <WebLink href={linkedinHref} data-prospect-linkedin="">{linkedinHref.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</WebLink>
                </Line>
              )}
            </section>
                {model.sections.map((section) => (
                  <DetailSectionView key={section.key} section={section} />
                ))}
                <UnverifiedGroup fields={model.unverified} scope={scope} title={`${model.unverified.length} ${model.unverified.length === 1 ? 'thing' : 'things'} I couldn’t confirm`} />
                <SourcesList sources={model.sources} title="Read from" />
            <OnThisList entry={entry}>
              {sequenced && (
                <Line label="Sequence" data-prospect-sequenced={sequenced.status}>
                  <span title={sequencedTitle(sequenced)}>{sequencedLabel(sequenced)}</span>
                </Line>
              )}
            </OnThisList>
          </div>
        </ScrollArea>
      )}
    </PanelFrame>
  )
}
