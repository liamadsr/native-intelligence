import type { WebsiteChange } from '@/lib/website/types'

/** What the other open change is, for "another change is waiting". Pure. */
export function openChangeKindWords(change: Pick<WebsiteChange, 'kind' | 'request'>): string {
  if (change.kind === 'wire_form') return 'Your website’s form'
  if (change.kind === 'revert') return 'An undo'
  return change.request.replace(/\s+/g, ' ').slice(0, 120)
}
