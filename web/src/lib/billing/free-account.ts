/**
 * The free account (migration 746): what it is called and what it says.
 * CLIENT-SAFE: constants only. Reading it, starting it and the rule that keeps
 * our models closed to it are in ./free-account.server.ts.
 *
 * Someone who joins without paying gets the whole workspace, with no end date.
 * Their agent runs in their own Claude Code (or on a ChatGPT plan they
 * connected); Native Intelligence's own models never run for them.
 */

/** check_ai_usage_limit's reason for a person on a free account. Always `allowed: false`. */
export const FREE_ACCOUNT_REASON = 'free_account'

/** Sign-up and pricing say it in the same words. */
export const FREE_ACCOUNT_LINE = 'Free, with no card. Your agent runs in your own Claude Code.'
export const FREE_ACCOUNT_NO_CLAUDE_LINE =
  'No Claude Code? You can still use your workspace, and choose a plan later.'

/** Notes on a free account are transcribed on the person's own computer only; the recording itself always goes on. */
export const ON_DEVICE_ONLY_MESSAGE =
  'Transcription isn’t ready on this computer, so this call has no live transcript. The audio is kept. Turn it on in Settings › Recording.'

/** The code a refused transcription key carries, so the pop-up can say it (lib/no-ai.ts). */
export const NO_TRANSCRIPT_CODE = 'NO_TRANSCRIPT'

/** Said for what only our agent does (skills, flows, evals, texting, cloud coding...). No price: the app's pop-up opens the plans. */
export const NEEDS_SEAT_MESSAGE = 'This needs a plan. It runs on our agent.'
/** The code the refusal carries. */
export const NEEDS_SEAT_CODE = 'SUBSCRIPTION_REQUIRED'

/**
 * Shown when the person asks for something their own agent does and it isn't
 * set up. agents/chat-agent/hooks/usage-limit-gate.ts holds the same words (it
 * can't import from src; a test compares them).
 */
export const AGENT_NOT_SET_UP_MESSAGE = 'Your agent isn’t set up yet. It runs in Claude Code, on your Mac.'
/** The Settings tab that sets the agent up. */
export const AGENT_SETUP_PATH = '/account/setup-agent'
