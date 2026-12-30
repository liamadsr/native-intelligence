/**
 * Mail's other lists (page "Mail: lanes, snooze and one Send", screens 20 to
 * 31): Drafts, Sent and the rest, a tag, and what a search found, each as
 * headings and rows. Pure.
 */
import type { ReturnKind } from './returns'

export interface FolderPlace {
  kind: 'folder' | 'tag' | 'search'
  /** The folder, the tag's id, or the words searched for. */
  id: string
  /** What its heading says. */
  name: string
  /** A search: the folder it looks in, 'all' for every one but Spam and Trash. */
  within?: string
}

interface PlacedMail {
  provider_thread_id: string
  folder?: string | null
  lane: string
  is_starred?: boolean | null
  held?: boolean
  labels?: ReadonlyArray<{ id: string }>
  tidied?: string
  back?: { kind: ReturnKind; until: string; now: boolean }
}

export interface FolderSection<T> {
  id: string
  label: string
  rows: T[]
  /** How many there are; null: not known, so not said. */
  count: number | null
  cap?: number
  /** Said at the end of the heading. */
  say?: string
}

/** A search looks everywhere but in Spam and Trash, except from one of those two. */
export const searchedFolder = (folder: string) => (folder === 'spam' || folder === 'trash' ? folder : 'all')

/** Whether an email that was just moved, starred or answered still stands in this list. */
export function standsIn(place: FolderPlace, t: Pick<PlacedMail, 'folder' | 'is_starred' | 'held' | 'labels'>): boolean {
  const thrown = t.folder === 'spam' || t.folder === 'trash'
  if (place.kind === 'tag') return !thrown && (!t.labels || t.labels.some((l) => l.id === place.id))
  if (place.kind === 'search') return place.within === 'spam' || place.within === 'trash' ? t.folder === place.within : !thrown
  if (place.id === 'starred') return !!t.is_starred
  if (place.id === 'review') return !!t.held
  return (t.folder ?? 'inbox') === place.id
}

/** An email the person waits on an answer to, or that is back because none came. */
const awaited = (t: PlacedMail) => t.back?.kind === 'follow_up'

/**
 * The headings of a list. `rows` are the folder's own, `known` the emails the
 * lanes hold: the ones waiting for an answer, and what the morning archived,
 * are all in there, whatever page of the folder is loaded.
 */
export function folderSections<T extends PlacedMail>(place: FolderPlace, rows: readonly T[], known: readonly T[], total: number | null, tidiedToday = false): Array<FolderSection<T>> {
  const all = [...rows]
  const one = (label: string, say?: string): Array<FolderSection<T>> => (all.length ? [{ id: place.id, label, rows: all, count: total, ...(say ? { say } : {}) }] : [])
  if (place.kind === 'search') return one(`Emails with “${place.name}”`)
  if (place.kind === 'tag') return one(`Tagged ${place.name}`)
  /** Some stand first under a heading of their own, and the rest after them. */
  const first = (id: string, label: string, them: T[], rest: string, cap?: number): Array<FolderSection<T>> => {
    const ids = new Set(them.map((t) => t.provider_thread_id))
    const left = all.filter((t) => !ids.has(t.provider_thread_id))
    const others = total === null ? null : Math.max(left.length, total - them.filter((t) => t.folder === place.id).length)
    return [
      ...(them.length ? [{ id, label, rows: them, count: them.length, ...(cap ? { cap } : {}) }] : []),
      ...(left.length ? [{ id: place.id, label: rest, rows: left, count: others }] : []),
    ]
  }
  switch (place.id) {
    case 'sent':
      return first('waiting', 'Waiting for an answer', known.filter(awaited).sort((a, b) => Number(a.back!.now) - Number(b.back!.now)), 'Sent')
    case 'archive':
      return first('tidied', tidiedToday ? 'Archived for you today' : 'Archived for you', known.filter((t) => t.tidied), known.some((t) => t.tidied) ? 'Earlier' : 'Archive', 3)
    case 'review':
      return one('Written for you')
    case 'spam':
      return one('Junk', 'Deleted after 30 days')
    case 'trash':
      return one('Trash', 'Deleted after 30 days')
    default:
      return one(place.name)
  }
}

/** Under the rows: what this list is, or what it leaves out. */
export function folderSays(place: FolderPlace): string | null {
  if (place.kind === 'search') return place.within === 'all' ? 'Search looks in every folder, except Spam and Trash.' : `Search looks in ${place.within === 'spam' ? 'Spam' : 'Trash'} here.`
  if (place.kind === 'tag') return null
  return place.id === 'drafts' ? 'Replies your agent wrote wait in Needs you, and under To review.' : place.id === 'review' ? 'Nothing here goes out until you send it.' : null
}

const EMPTY: Record<string, string> = {
  drafts: 'No drafts', sent: 'Nothing sent yet', starred: 'Nothing is starred', review: 'Nothing to review', archive: 'Nothing is archived', spam: 'No spam', trash: 'Trash is empty',
}
/** Instead of rows, when there are none. */
export const folderEmpty = (place: FolderPlace, unreadOnly: boolean): string =>
  place.kind === 'search' ? `No email with “${place.name}”` : unreadOnly ? 'Nothing unread here' : place.kind === 'tag' ? `No email is tagged ${place.name}` : (EMPTY[place.id] ?? 'Nothing here')
