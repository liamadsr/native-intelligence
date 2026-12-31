/** A thread of this many emails gets a summary under its title. */
export const SUMMARY_FROM = 5

/** Where a long thread stands. */
export interface ThreadSummary {
  settled: string | null
  open: string | null
}
