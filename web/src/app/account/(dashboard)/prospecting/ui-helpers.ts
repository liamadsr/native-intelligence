/** The words the Prospecting pages share. */
import type { SkippedEntry } from '@/lib/prospecting/lists'

export { hasAccountCard } from '@/lib/prospecting/cards'

/** Why one wasn't saved. A code this page doesn't know is shown as it came. */
const SAVE_SKIP_LABELS: Partial<Record<string, string>> = {
  not_found: 'no longer on this list',
  already_saved: 'already saved',
  dismissed: 'dismissed',
  no_domain: 'no website found',
  needs_review: 'needs a check first',
  parent_failed: 'the business couldn’t be saved',
  no_identity: 'no email or LinkedIn profile',
  error: 'something went wrong',
}

/** The server's own message says more than its code, when it sent one. */
export function saveSkipDetail(skipped: SkippedEntry): string {
  const message = typeof skipped.message === 'string' ? skipped.message.trim() : ''
  return message.length > 0 ? message.toLowerCase() : (SAVE_SKIP_LABELS[skipped.reason] ?? skipped.reason)
}

const countLabel = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** What Save did, in one line: what was kept, and why the rest wasn't. */
export function summarizeSaveResult(
  result: { saved: Array<{ kind?: string } | Record<string, unknown>>; skipped: SkippedEntry[] },
  /** `saved` stays on the list; `published` went to Contacts. */
  kind: 'saved' | 'published' = 'published',
): string {
  const of = (which: string) => result.saved.filter((s) => (s as { kind?: string }).kind === which).length
  const businesses = of('company')
  const people = of('person')
  const verb = kind === 'saved' ? 'saved' : 'added to Contacts'
  const parts = [
    businesses > 0 && people > 0
      ? `${countLabel(businesses, 'business', 'businesses')} and ${countLabel(people, 'person', 'people')} ${verb}`
      : `${result.saved.length} ${verb}`,
  ]
  const byDetail = new Map<string, number>()
  for (const s of result.skipped) {
    const detail = saveSkipDetail(s)
    byDetail.set(detail, (byDetail.get(detail) ?? 0) + 1)
  }
  for (const [detail, count] of byDetail) parts.push(`${count} skipped (${detail})`)
  return parts.join(', ')
}

/** Said before the window for a sequence opens: these can't be emailed. */
export function noEmailNote(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return ''
  return count === 1 ? '1 person has no email address and was not added' : `${count} people have no email address and were not added`
}

export const NO_EMAIL_REASON = 'No email address. Sequences send email.'

type Sequenced = { status: 'active' | 'exited'; sequence_name: string }

export function sequencedLabel(state: Pick<Sequenced, 'status'> | null | undefined): string {
  if (!state) return ''
  return state.status === 'active' ? 'In a sequence' : 'Finished a sequence'
}

export function sequencedTitle(state: Sequenced | null | undefined): string {
  if (!state) return ''
  return state.status === 'active' ? `Active in ${state.sequence_name}` : `Finished ${state.sequence_name}`
}

const SOURCE_DOMAIN_ERRORS: Partial<Record<string, string>> = {
  NEEDS_DOMAIN: 'Type your website first.',
  PERSONAL_DOMAIN: 'That’s a personal email address. Type your company’s website.',
  INVALID_DOMAIN: 'That doesn’t look like a website. Try something like hotelname.com.',
}

/** Shown under the field it is about. */
export function sourceDomainErrorMessage(code: string | null, fallback: string): string {
  return (code ? SOURCE_DOMAIN_ERRORS[code] : undefined) ?? fallback
}
