/**
 * The pop-up for a person with no AI: they asked for something and it can't
 * run without a plan (a free account, a plan that ended, a demo workspace).
 * One pop-up, one id, the button that fixes it. Which refusal says what is
 * decided here and nowhere else; the fetch interceptor (workspace-fetch.ts)
 * shows it, so a caller shows nothing of its own (`saysNoAi`).
 *
 * A paying person who used up the month isn't this: they get the window with
 * credits (usage-limit-store.ts).
 *
 * Design: "No AI", page own-claude in the master design file.
 */
import { AGENT_SETUP_PATH, FREE_ACCOUNT_REASON, NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE, NO_TRANSCRIPT_CODE } from '@/lib/billing/free-account'

export const NO_AI_TOAST_ID = 'no-ai'
export const CHOOSE_PLAN_PATH = '/account/settings/billing'
export const RECORDING_SETTINGS_PATH = '/account/settings/recording'

/** The `error` of every refusal of the usage check (lib/ai/auth.ts). */
export const USAGE_LIMIT_ERROR = 'Usage limit exceeded'

/** Sent with a request the app makes by itself: a refusal opens nothing. */
export const QUIET_HEADER = 'x-ni-quiet'
export const QUIET_HEADERS = { [QUIET_HEADER]: '1' } as const

/** Work nobody pressed a button for, whichever window sends it. */
const QUIET_PATHS = ['/api/local-agent/', '/api/ai/index-content', '/api/account/onboarding/research'] as const

export type NoAiCase =
  | 'not_set_up'
  | 'needs_plan'
  | 'no_transcript'
  | 'demo_only'
  | 'demo_budget'
  | 'not_active'
  | 'used_up'
  | 'not_on_chatgpt'

interface NoAiWords {
  title: string
  description: string
}

/** No price in any of these. */
export const NO_AI_WORDS: Record<NoAiCase, NoAiWords> = {
  not_set_up: { title: 'Your agent isn’t set up yet', description: 'Choose a plan, or use your own Claude Code.' },
  needs_plan: { title: 'This needs a plan', description: 'It runs on our agent, not in your own Claude Code.' },
  no_transcript: { title: 'This call has no transcript', description: 'The audio is kept. For the words, choose a plan or turn on transcription on this computer.' },
  demo_only: { title: 'Your AI is for the demo only', description: 'Choose a plan to use it here too.' },
  demo_budget: { title: 'The demo’s AI is used up for this month', description: 'Choose a plan to use the agent in a workspace of your own.' },
  not_active: { title: 'Your plan isn’t active', description: 'Choose a plan to use the agent again.' },
  // Someone without a paid plan at a limit of their own.
  used_up: { title: 'You’ve used up your AI for now', description: 'Choose a plan to keep going.' },
  not_on_chatgpt: { title: 'This needs a plan', description: 'It doesn’t run on your ChatGPT plan.' },
}
/** Where on-device transcription can't run (a browser). */
export const NO_TRANSCRIPT_PLAN_ONLY = 'The audio is kept. For the words, choose a plan.'

const CASE_OF_REASON: Record<string, NoAiCase> = {
  subscription_required: 'not_active',
  demo_workspace_only: 'demo_only',
  demo_cost_limit_exceeded: 'demo_budget',
  chatgpt_plan_unsupported: 'not_on_chatgpt',
}

/** The refusals by code: "this needs a paid seat". */
const SEAT_CODES: ReadonlySet<string> = new Set([NEEDS_SEAT_CODE, 'NEEDS_SEAT'])

/** The statuses a refusal of this kind comes with. */
const STATUSES: ReadonlySet<number> = new Set([400, 403, 429])

/** What the pop-up says about a refusal, or null when it isn't one (or is a paying person's, who gets the credits window). Pure. */
export function noAiCase(status: number, body: unknown): NoAiCase | null {
  if (!STATUSES.has(status) || !body || typeof body !== 'object') return null
  const { error, code, reason, message, isPaidPlan } = body as { error?: unknown; code?: unknown; reason?: unknown; message?: unknown; isPaidPlan?: unknown }
  if (code === NO_TRANSCRIPT_CODE) return 'no_transcript'
  if (typeof code === 'string' && SEAT_CODES.has(code)) return 'needs_plan'
  if (status !== 429 || error !== USAGE_LIMIT_ERROR) return null
  if (reason === FREE_ACCOUNT_REASON) return message === NEEDS_SEAT_MESSAGE ? 'needs_plan' : 'not_set_up'
  const known = typeof reason === 'string' ? CASE_OF_REASON[reason] : undefined
  if (known) return known
  return isPaidPlan === true ? null : 'used_up'
}

/**
 * Whether an error's words are a refusal the app has shown already (this
 * pop-up, or a paying person's credits window): the caller then says nothing.
 */
export function saysNoAi(said: unknown): boolean {
  const words = typeof said === 'string' ? said : said instanceof Error ? said.message : ''
  return words.includes(NEEDS_SEAT_MESSAGE) || words.includes(USAGE_LIMIT_ERROR)
}

/** An error's words for a line on the page, or null when the app has said it already. */
export function unlessShown(words: string): string | null {
  return saysNoAi(words) ? null : words
}

/** Whether a refusal of this request opens the pop-up: something a person just asked for. */
export function asksOutLoud(method: string, path: string, headers: Headers): boolean {
  return method.toUpperCase() !== 'GET' && !headers.has(QUIET_HEADER) && !QUIET_PATHS.some((quiet) => path.startsWith(quiet))
}

async function canTranscribeHere(): Promise<boolean> {
  try {
    const { getLocalModule, LOCAL_STT_MODULE_ID } = await import('@/lib/local-modules')
    return (await getLocalModule(LOCAL_STT_MODULE_ID)) !== null
  } catch {
    return false
  }
}

/** Show it, in place of the one already up. It stays until pressed or closed. */
export async function showNoAi(what: NoAiCase): Promise<void> {
  const [{ toast }, { openAppPage }] = await Promise.all([import('@/lib/toast'), import('@/lib/navigation-events')])
  const { title, description } = NO_AI_WORDS[what]
  const here = what === 'no_transcript' && (await canTranscribeHere())
  const second =
    what === 'not_set_up'
      ? { label: 'Set up Claude Code', path: AGENT_SETUP_PATH }
      : here
        ? { label: 'Turn it on', path: RECORDING_SETTINGS_PATH }
        : null
  toast.info(title, {
    id: NO_AI_TOAST_ID,
    description: what === 'no_transcript' && !here ? NO_TRANSCRIPT_PLAN_ONLY : description,
    duration: Infinity,
    action: { label: 'Choose a plan', onClick: () => openAppPage(CHOOSE_PLAN_PATH) },
    ...(second ? { cancel: { label: second.label, onClick: () => openAppPage(second.path) } } : {}),
  })
}
