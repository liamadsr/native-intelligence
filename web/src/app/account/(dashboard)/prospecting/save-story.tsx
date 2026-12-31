'use client'

/** What was just done with rows of a list: saved to it, added to Contacts, or put in a sequence. */
import { Check, Loader2 } from 'lucide-react'
import { DEFAULT_NOUN, countOf, peopleOf, type Noun } from '@/lib/prospecting/words'
import { SMALL_GRAY, SMALL_MAIN, SMALL_QUIET } from './look'
import { ListBanner } from './press-banner'

export interface SaveStory {
  /** `saved` is on the list only; `published` is in Contacts. */
  kind: 'saved' | 'published'
  listName?: string | null
  companies: number
  people: number
  /** People held back until someone checks where they work. */
  needsReview: number
  skippedOther: number
  enrolled: { count: number; sequenceId: string; sequenceName: string | null } | null
  source: 'page' | 'scout'
  at: number
}

/** "Saved 1 hotel and 2 people", or null when nothing was. */
export function savedClause(story: SaveStory, noun: Noun = DEFAULT_NOUN): string | null {
  const what = [story.companies > 0 ? countOf(story.companies, noun) : '', story.people > 0 ? peopleOf(story.people) : ''].filter(Boolean).join(' and ')
  if (!what) return null
  return story.kind === 'saved' ? `Saved ${what}` : `Added ${what} to Contacts`
}

export function SaveStoryBanner({
  story,
  noun = DEFAULT_NOUN,
  publishing = false,
  onOpenSaved,
  onOpenNeedsReview,
  onOpenSequence,
  onPublish,
  onDismiss,
}: {
  story: SaveStory
  noun?: Noun
  publishing?: boolean
  onOpenSaved: () => void
  onOpenNeedsReview: () => void
  onOpenSequence: (sequenceId: string, sequenceName: string | null) => void
  onPublish?: () => void
  onDismiss: () => void
}) {
  const saved = savedClause(story, noun)
  const { enrolled, needsReview, skippedOther } = story
  if (!saved && !enrolled && needsReview === 0 && skippedOther === 0) return null

  const inSequence = enrolled ? `${peopleOf(enrolled.count)} added to ${enrolled.sequenceName ? `“${enrolled.sequenceName}”` : 'a sequence'}` : null
  const check = needsReview > 0 ? `${needsReview}${saved || inSequence ? ' more' : ''} ${needsReview === 1 ? 'person needs' : 'people need'} a check first.` : ''
  const title = saved ?? inSequence ?? (needsReview > 0 ? 'Not added yet' : 'Nothing was added')
  const line = [saved && inSequence ? `${inSequence}.` : '', check, skippedOther > 0 ? `${skippedOther} skipped.` : ''].filter(Boolean).join(' ')

  return (
    <div data-save-story={story.source}>
      <ListBanner title={title} line={line} orb="done" onDismiss={onDismiss}>
        {story.kind === 'saved' && saved && onPublish && (
          <button type="button" disabled={publishing} onClick={onPublish} className={SMALL_MAIN}>
            {publishing ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
            Add to Contacts
          </button>
        )}
        {enrolled?.sequenceId && (
          <button type="button" onClick={() => onOpenSequence(enrolled.sequenceId, enrolled.sequenceName)} className={SMALL_GRAY}>
            Open the sequence
          </button>
        )}
        {needsReview > 0 ? (
          <button type="button" onClick={onOpenNeedsReview} className={SMALL_QUIET}>
            See who to check
          </button>
        ) : (
          saved && (
            <button type="button" onClick={onOpenSaved} className={SMALL_QUIET}>
              See what’s saved
            </button>
          )
        )}
      </ListBanner>
    </div>
  )
}
