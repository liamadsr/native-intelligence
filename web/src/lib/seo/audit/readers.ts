/**
 * Who can read the website (the site audit's readers check): for each search
 * engine and AI search crawler, what robots.txt says to its name, and what
 * the home page answers a visit under it.
 *
 *   robots.txt   read once. A crawler follows its own group; with none, `*`'s
 *                (robots.ts, the rules our own crawl follows).
 *   the visit    one request per name, and only on a website the workspace
 *                connected or named as its own (`visit`). Anyone else's: its
 *                robots.txt only, and the row says so.
 *
 * WE ARE NOT THE REAL CRAWLERS. A host may treat the real ones differently
 * (they prove themselves by address), so an answer here is what this name got
 * from us, never a promise; the page says so under the list.
 *
 * The names and what each is for come from its maker's own page, read
 * 2027-01-01 (`source`). Left out on purpose: ChatGPT-User, Claude-User and
 * Perplexity-User fetch a page because a person asked for it, and their
 * makers say robots.txt may not apply to them.
 *
 * Training crawlers are never a problem: whether companies may train on the
 * pages is the owner's choice, and saying no doesn't keep a site out of
 * search.
 */
import 'server-only'
import { classifyFetch } from './classify-fetch'
import { crawlFetch, type CrawlFetch } from './fetch'
import { parseRobotsTxt } from './robots'
import { READERS, TRAINING_BOTS, type ReaderCheck } from './reader-names'
import { analyzeHtml } from './page-analyzer'

/** Redirects a visit follows before it gives up. */
const MAX_HOPS = 4
/** robots.txt text kept for a row. */
const MAX_LINES_CHARS = 2_000

async function visit(
  homeUrl: string,
  userAgent: string,
  fetchImpl: CrawlFetch,
): Promise<{ status: number; refused: boolean; noindex: boolean }> {
  let url = homeUrl
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await fetchImpl(url, {
        userAgent,
        wantBody: (status, type) =>
          (status < 300 || status >= 400) && type.includes('text/html'),
      })
      const location = res.header('location')
      if (res.status >= 300 && res.status < 400 && location) {
        url = new URL(location, url).href
        continue
      }
      const cls = classifyFetch(
        res.status,
        Boolean(res.header('cf-mitigated')),
        res.body.slice(0, 4_000),
      )
      const ok = cls === 'ok' && res.status >= 200 && res.status < 300
      const robots = ok
        ? [
            analyzeHtml(res.body, url, res.status, 0).robotsMeta,
            res.header('x-robots-tag'),
          ]
            .filter(Boolean)
            .join(',')
            .toLowerCase()
        : ''
      return {
        status: res.status,
        refused: !ok,
        noindex: /\b(noindex|none)\b/.test(robots),
      }
    }
  } catch {
    // No answer at all: the same to a crawler as an error.
  }
  return { status: 0, refused: true, noindex: false }
}

/**
 * Every name's check. `ours` is what the home page answered our own visit: a
 * site that is down for everyone turns nobody away in particular, so its
 * names are left at what robots.txt says.
 */
export async function checkReaders(
  args: { origin: string; robotsText: string | null; visit: boolean },
  deps: { fetch?: CrawlFetch } = {},
): Promise<ReaderCheck[]> {
  const fetchImpl = deps.fetch ?? crawlFetch
  const home = new URL('/', args.origin).href
  const own = args.visit
    ? await visit(home, 'Mozilla/5.0 (compatible; NativeIntelligenceBot/1.0; site audit)', fetchImpl)
    : null
  const out: ReaderCheck[] = []
  for (const bot of [...READERS, ...TRAINING_BOTS]) {
    let allowed = true
    let lines: string | null = null
    try {
      const robots = parseRobotsTxt(args.origin, args.robotsText, bot.bot)
      allowed = robots.isAllowed(home)
      lines = robots.blockedBy(home)?.slice(0, MAX_LINES_CHARS) ?? null
    } catch {
      // More rules than can be followed: nothing certain to say, so nothing is said against the file.
    }
    const base = { bot: bot.bot, robotsAllowed: allowed, robotsLines: lines }
    if (!allowed) {
      out.push({ ...base, outcome: 'robots', statusCode: null })
      continue
    }
    if (!args.visit || !bot.userAgent || !own || own.refused) {
      out.push({
        ...base,
        outcome: own?.noindex ? 'noindex' : 'not_visited',
        statusCode: null,
      })
      continue
    }
    const seen = await visit(home, bot.userAgent, fetchImpl)
    out.push({
      ...base,
      outcome: seen.refused ? 'host' : seen.noindex ? 'noindex' : 'reads',
      statusCode: seen.status,
    })
  }
  return out
}

/** robots.txt as it is now ('' files and refusals included): null when the site has none. */
export async function readRobotsTxt(
  origin: string,
  deps: { fetch?: CrawlFetch } = {},
): Promise<string | null> {
  const fetchImpl = deps.fetch ?? crawlFetch
  let url = new URL('/robots.txt', origin).href
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const res = await fetchImpl(url, {
      accept: 'text/plain,*/*;q=0.5',
      maxBytes: 500 * 1024,
      fresh: true,
    })
    const location = res.header('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).href
      continue
    }
    if (res.status >= 500 || res.status === 429)
      throw new Error(`robots.txt answered ${res.status}`)
    return res.status >= 200 && res.status < 300 ? res.body : null
  }
  return null
}
