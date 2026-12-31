/**
 * Why a reply provably didn't reach a lead, and what the page says about it.
 * Kept on the lead (`reply_failed`, migration 748) until a reply goes out or
 * they get in touch again. A send nobody can tell about is never one of these:
 * that is `maybe_sent` (./reply.ts). Client-safe and pure.
 */
export const LEAD_SEND_FAILURES = ['landline', 'unreachable', 'opted_out', 'no_number', 'daily_cap', 'refused'] as const
export type LeadSendFailure = (typeof LEAD_SEND_FAILURES)[number]

/** Twilio's codes for a number that has no texting: "not a mobile number", "landline or unreachable carrier". */
const LANDLINE: readonly number[] = [21614, 30006]
/** The handset or the number itself: off, unknown, blocked, or not a number that exists. */
const UNREACHABLE: readonly number[] = [21211, 21612, 30003, 30004, 30005]

/** A carrier's refusal in our words. */
export function failureOfCode(code: number | null | undefined): LeadSendFailure {
  if (code != null && LANDLINE.includes(code)) return 'landline'
  if (code != null && UNREACHABLE.includes(code)) return 'unreachable'
  return code === 21610 ? 'opted_out' : 'refused'
}

/** Why a text didn't leave (TextSendSkip), or null when nobody can tell whether it did. */
export function failureOfText(reason: string, code?: number): LeadSendFailure | null {
  if (reason === 'network') return null
  if (reason === 'opted_out' || reason === 'unsubscribed') return 'opted_out'
  if (reason === 'no_phone') return 'no_number'
  if (reason === 'daily_cap') return 'daily_cap'
  return failureOfCode(code)
}

/** The sentence under "Your text didn't reach Victor". `to`: the number or address it was for. */
export function failureWords(failure: LeadSendFailure, to: string | null): string {
  const saved = 'Your words are saved, and it’s still your turn.'
  const number = to ?? 'That number'
  switch (failure) {
    case 'landline':
      return `${number} is a landline, so it can’t get texts. ${saved}`
    case 'unreachable':
      return `${number} can’t be reached by text right now. ${saved}`
    case 'opted_out':
      return `They asked not to get texts. ${saved}`
    case 'no_number':
      return `Your business number can’t text ${to ?? 'them'} yet. ${saved}`
    case 'daily_cap':
      return `They have had the most texts one person gets in a day. ${saved}`
    case 'refused':
      return `It was refused on the way${to ? ` to ${to}` : ''}. ${saved}`
  }
}

/** The same words can go again, now or later, and arrive. */
export const canTryAgain = (failure: LeadSendFailure): boolean => failure === 'unreachable' || failure === 'daily_cap' || failure === 'refused'
