/**
 * The crawlers the readers check asks about (readers.ts says how). Safe to
 * import from client components.
 *
 * `bot` is the name in robots.txt and `userAgent` what a visit sends, both as
 * their maker prints them on `source` (read 2027-01-01). Anthropic prints no
 * full string, so its visit sends the name in the usual form. Google-Extended
 * has none of its own: it only exists in robots.txt.
 */

export type ReaderGroup = 'search' | 'ai'

export interface ReaderName {
  bot: string
  /** What the person knows it as. */
  name: string
  /** Its possessive in a sentence ("ChatGPT’s search"). */
  search: string
  group: ReaderGroup
  userAgent: string | null
  source: string
}

export const READERS: readonly ReaderName[] = [
  {
    bot: 'Googlebot',
    name: 'Google',
    search: 'Google',
    group: 'search',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    source: 'https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers',
  },
  {
    bot: 'bingbot',
    name: 'Bing',
    search: 'Bing',
    group: 'search',
    userAgent: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    source: 'https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0',
  },
  {
    bot: 'OAI-SearchBot',
    name: 'ChatGPT search',
    search: 'ChatGPT’s search',
    group: 'ai',
    userAgent: 'Mozilla/5.0 (compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot)',
    source: 'https://developers.openai.com/api/docs/bots',
  },
  {
    bot: 'Claude-SearchBot',
    name: 'Claude search',
    search: 'Claude’s search',
    group: 'ai',
    userAgent: 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0)',
    source: 'https://support.claude.com/en/articles/8896518',
  },
  {
    bot: 'PerplexityBot',
    name: 'Perplexity',
    search: 'Perplexity',
    group: 'ai',
    userAgent: 'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    source: 'https://docs.perplexity.ai/guides/bots',
  },
]

/** Collect pages to train AI. The owner's choice, never a problem. Read from robots.txt only. */
export const TRAINING_BOTS: readonly { bot: string; userAgent: null }[] = [
  { bot: 'GPTBot', userAgent: null },
  { bot: 'ClaudeBot', userAgent: null },
  { bot: 'Google-Extended', userAgent: null },
  { bot: 'CCBot', userAgent: null },
]

/**
 * The rows the page shows: every name above, and Google's AI answers, which
 * read a site as Googlebot and so share its result.
 */
export const READER_ROWS: readonly { bot: string; name: string; group: ReaderGroup; as?: string }[] = [
  ...READERS.filter((r) => r.group === 'search').map(({ bot, name, group }) => ({ bot, name, group })),
  { bot: 'Googlebot', name: 'Google’s AI answers', group: 'ai', as: 'Googlebot, the same as its search' },
  ...READERS.filter((r) => r.group === 'ai').map(({ bot, name, group }) => ({ bot, name, group })),
]

export type ReaderOutcome = 'reads' | 'robots' | 'host' | 'noindex' | 'not_visited'

export interface ReaderCheck {
  bot: string
  robotsAllowed: boolean
  /** robots.txt's own lines that turn it away. */
  robotsLines: string | null
  outcome: ReaderOutcome
  statusCode: number | null
}

export function readerName(bot: string): ReaderName | undefined {
  return READERS.find((r) => r.bot === bot)
}

/** Whether this name is kept out, as far as the check saw. */
export function turnedAway(check: Pick<ReaderCheck, 'outcome'>): boolean {
  return check.outcome === 'robots' || check.outcome === 'host' || check.outcome === 'noindex'
}
