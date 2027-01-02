/**
 * Every kind of finding the fix list shows: who can fix it, in which order,
 * and its words. Client-safe and pure.
 *
 * Who can fix it is for a connected website on GitHub (`agent`, `answer`,
 * `ask`, `owner`). Everywhere else the person does it: the same row, with the
 * steps.
 *
 *   agent   the agent prepares it.
 *   answer  the agent needs facts only the person has (the questions tab).
 *   ask     often on purpose, so the agent never offers it unasked: the
 *           opened row has a button for a person who didn't mean it.
 *   owner   a setting or a fault outside the website's own files. Photos
 *           too: nothing here can look at a picture yet, and a description is
 *           never guessed.
 *
 * The three findings that say the crawl itself ended early are no findings
 * (CUT_KINDS): the page says them in a line at the top.
 */
import type { FixKind, RowGroup } from './types'

export type FixBy = 'agent' | 'answer' | 'ask' | 'owner'

interface KindCopy {
  by: FixBy
  /** Under "small things you can leave for later". */
  small?: true
  /** The row: n findings, `page` the first one's name. */
  row: (n: number, page: string) => string
  why: string
  explain: string
  plan?: string
  /** The fix, as something to do: "Repair 2 links". */
  task: (n: number, page: string) => string
  /** The fix, done: "Both links open the right page". */
  done: (n: number, page: string) => string
  steps: string[]
}

const all = (n: number, one: string, many: string) => (n === 1 ? one : n === 2 ? `Both ${many}` : `All ${n} ${many}`)

/** In the order the list shows them: what keeps pages out of search first, then dead links, titles, descriptions. */
export const FIX_KINDS = {
  readers: {
    by: 'agent',
    row: () => 'Some search tools can’t read your site',
    why: 'A file on your website called robots.txt turns them away',
    explain: 'Search tools read robots.txt before anything else, and stay away when it says so. People who ask them won’t be shown your website.',
    plan: 'Take out the lines that turn them away. Everything else in the file stays as it is.',
    task: () => 'Let search tools in',
    done: () => 'Search tools can read your site',
    steps: ['Find the file called robots.txt where your website is kept. With a website builder, look in its SEO settings.', 'Take out these lines and save.'],
  },
  readers_host: {
    by: 'owner',
    row: () => 'Your host turns some search tools away',
    why: 'It’s a setting at your host, and I can’t change it for you',
    explain: 'Your robots.txt lets them in, but a visit under their name got an error. I’m not the real one, so your host may already let the real one through. Check there first.',
    task: () => 'Let search tools through at your host',
    done: () => 'Your host lets search tools through',
    steps: ['Open your website’s project at your host, and find its firewall or bot settings.', 'Look for a rule that blocks AI bots.', 'Let the ones named here through, and save.'],
  },
  'blocked-page': {
    by: 'owner',
    row: (n, p) => (n === 1 ? `${p} turned me away` : `${n} pages turned me away`),
    why: 'Your host may be stopping search engines there too',
    explain: 'The page asked me to prove I’m a person, or said no. A search engine may get the same answer.',
    task: (n, p) => `Let visitors’ tools open ${n === 1 ? p : `${n} pages`}`,
    done: (n) => all(n, 'The page opens', 'pages open'),
    steps: ['Open your host’s security or firewall settings.', 'Look for bot protection that covers these pages.', 'Let search engines through, then look again.'],
  },
  'server-error': {
    by: 'owner',
    row: (n, p) => (n === 1 ? `${p} can’t be opened` : `${n} pages can’t be opened`),
    why: 'They answer with an error from your host',
    explain: 'Your website’s host gave an error instead of the page. Search engines drop pages that keep doing this.',
    task: (n, p) => `Get ${n === 1 ? p : `${n} pages`} working`,
    done: (n) => all(n, 'The page opens', 'pages open'),
    steps: ['Open the page yourself. If it works now, it may have been a short fault.', 'If it still fails, send its address to your host or whoever built the site: the cause is in their error log.'],
  },
  'redirect-loop': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} sends people in a circle` : `${n} addresses send people in a circle`),
    why: 'They never arrive anywhere',
    explain: 'Each address sends the visitor to the next one, and the last sends them back to the start.',
    plan: 'Send the address to a page that opens.',
    task: (n) => (n === 1 ? 'Break 1 circle of redirects' : `Break ${n} circles of redirects`),
    done: (n) => all(n, 'The address opens a page', 'addresses open a page'),
    steps: ['Find where your website’s redirects are set.', 'Take out the one that points back to the start, or point it at a page that opens.'],
  },
  'noindex-page': {
    by: 'ask',
    small: true,
    row: (n, p) => (n === 1 ? 'A page is hidden from search' : `${n} pages are hidden from search`),
    why: 'That’s usually on purpose',
    explain: 'The page tells search engines not to list it. That’s right for a thank-you page or a login, and wrong for a page you want found.',
    plan: 'Take out the line that hides it.',
    task: (n, p) => (n === 1 ? `Let search show ${p}` : `Let search show ${n} pages`),
    done: (n, p) => (n === 1 ? `Search can show ${p}` : all(n, '', 'pages can be found')),
    steps: ['Open the page where you edit your website.', 'Find its SEO or search settings.', 'Switch off “Hide from search engines”, sometimes called noindex, and publish.'],
  },
  'sitemap-other-site': {
    by: 'agent',
    row: () => 'Your sitemap lists another website',
    why: 'Search engines look there to find your pages',
    explain: 'A sitemap is the list of pages a website hands to search engines. Yours names another address, so yours aren’t on it.',
    plan: 'Make the sitemap list your own pages, at your own address.',
    task: () => 'Put your own pages in the sitemap',
    done: () => 'Your sitemap lists your own pages',
    steps: ['Find where your website’s address is set. The sitemap is made from it.', 'Change it to the address people use, and publish.'],
  },
  'broken-internal-link': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `A link on ${p} goes to a page that’s gone` : `${n} links go to pages that are gone`),
    why: 'People who press them get an error',
    explain: 'People who press them land on an error page, and search engines stop there too.',
    plan: 'Point each link at the page on your site that fits best. You’ll see where each one goes.',
    task: (n) => (n === 1 ? 'Repair 1 link' : `Repair ${n} links`),
    done: (n) => all(n, 'The link opens the right page', 'links open the right page'),
    steps: ['Open the page where you edit your website.', 'Find the link and change where it goes, or take it out.', 'Publish the page.'],
  },
  'broken-page': {
    by: 'owner',
    row: (n, p) => (n === 1 ? 'A page can’t be opened' : `${n} pages can’t be opened`),
    why: 'They answer with an error',
    explain: 'Something still points at these addresses, and there’s no page there.',
    task: (n) => (n === 1 ? 'Get 1 page back' : `Get ${n} pages back`),
    done: (n) => all(n, 'The page opens', 'pages open'),
    steps: ['If the page should exist, publish it again at this address.', 'If it moved, add a redirect from this address to the new one.', 'If it’s gone for good, take out the links that point at it.'],
  },
  'redirect-chain': {
    by: 'agent',
    row: (n) => (n === 1 ? 'An address takes two turns to arrive' : `${n} addresses take two or more turns to arrive`),
    why: 'Each turn is slower, and search engines may stop on the way',
    explain: 'The address sends people to another address, which sends them on again.',
    plan: 'Send each address straight to the page it ends at.',
    task: (n) => (n === 1 ? 'Send 1 address straight to its page' : `Send ${n} addresses straight to their page`),
    done: (n) => all(n, 'The address goes straight there', 'addresses go straight there'),
    steps: ['Find where your website’s redirects are set.', 'Point the first address at the last page.'],
  },
  'missing-title': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} has no title` : `${n} pages have no title`),
    why: 'Google makes one up for its results',
    explain: 'The title is the blue line people press in Google’s results, and the name on the browser’s tab.',
    plan: 'Write a title from what the page already says.',
    task: (n, p) => (n === 1 ? `Give ${p} a title` : `Give ${n} pages a title`),
    done: (n, p) => (n === 1 ? `${p} has a title` : all(n, '', 'pages have a title')),
    steps: ['Open the page where you edit your website.', 'Find the page’s title, sometimes called “SEO title” or “title tag”.', 'Write a few words that say what the page is, add your business’s name, and publish.'],
  },
  'duplicate-title': {
    by: 'agent',
    row: (n) => `${n} pages share a title`,
    why: 'People can’t tell them apart in Google’s results',
    explain: 'These pages have the same title, so their results look the same.',
    plan: 'Write a title for each from what it already says.',
    task: (n) => `Give ${n} pages their own title`,
    done: (n) => all(n, 'The page has its own title', 'pages have their own title'),
    steps: ['Open each page where you edit your website.', 'Find its title, sometimes called “SEO title” or “title tag”.', 'Write what this page is about and the others aren’t, and publish.'],
  },
  'missing-meta-description': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} has no description` : `${n} pages have no description`),
    why: 'Google picks a line from the page to show under the title',
    explain: 'The description is the text under the title in search results. With none, Google picks a line of its own.',
    plan: 'Write each one from what the page already says.',
    task: (n, p) => (n === 1 ? `Describe ${p}` : `Describe ${n} pages`),
    done: (n, p) => (n === 1 ? `${p} has a description` : all(n, '', 'pages have a description')),
    steps: ['Open the page where you edit your website.', 'Find its description, sometimes called “meta description”.', 'Write one or two sentences that say what the page offers, and publish.'],
  },
  'duplicate-meta-description': {
    by: 'agent',
    row: (n) => `${n} pages have the same description`,
    why: 'Search engines can’t tell them apart',
    explain: 'The same text stands under each of these pages in search results.',
    plan: 'Write one for each from what it already says.',
    task: (n) => `Describe ${n} pages in their own words`,
    done: (n) => all(n, 'The page has its own description', 'pages have their own description'),
    steps: ['Open each page where you edit your website.', 'Find its description, sometimes called “meta description”.', 'Write what this page offers and the others don’t, and publish.'],
  },
  'missing-h1': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} has no main heading` : `${n} pages have no main heading`),
    why: 'It tells people and search engines what the page is about',
    explain: 'The main heading is the largest line at the top of a page.',
    plan: 'Make the line that names the page its main heading, or add one from what the page says.',
    task: (n, p) => (n === 1 ? `Give ${p} a main heading` : `Give ${n} pages a main heading`),
    done: (n, p) => (n === 1 ? `${p} has a main heading` : all(n, '', 'pages have a main heading')),
    steps: ['Open the page where you edit your website.', 'Pick the line that says what the page is.', 'Set its style to “Heading 1” and publish.'],
  },
  'multiple-h1': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} has more than one main heading` : `${n} pages have more than one main heading`),
    why: 'Search engines can’t tell which one counts',
    explain: 'A page reads best with one main heading, and smaller ones under it.',
    plan: 'Keep the first and make the others one size smaller. The words stay.',
    task: (n, p) => (n === 1 ? `Keep one main heading on ${p}` : `Keep one main heading on ${n} pages`),
    done: (n, p) => (n === 1 ? `${p} has one main heading` : all(n, '', 'pages have one main heading')),
    steps: ['Open the page where you edit your website.', 'Keep “Heading 1” on the line that names the page.', 'Set the others to “Heading 2” and publish.'],
  },
  'canonical-conflict': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} names two different addresses as its own` : `${n} pages name two different addresses as their own`),
    why: 'Search engines may list the wrong one',
    explain: 'A page can tell search engines which address to list. These say two different things.',
    plan: 'Make both name the page’s own address.',
    task: (n, p) => (n === 1 ? `Name one address for ${p}` : `Name one address for ${n} pages`),
    done: (n, p) => (n === 1 ? `${p} names one address` : all(n, '', 'pages name one address')),
    steps: ['Ask whoever built the site: one address is set in the page and another by the host.', 'Both should be the address people use.'],
  },
  'orphan-page': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `No page links to ${p}` : `No page links to ${n} of your pages`),
    why: 'People can’t get there from your site',
    explain: 'The page is only in your sitemap. Visitors, and search engines, find pages by following links.',
    plan: 'Add one link to it from the page that fits best.',
    task: (n, p) => (n === 1 ? `Link to ${p}` : `Link to ${n} pages`),
    done: (n, p) => (n === 1 ? `Your site links to ${p}` : all(n, '', 'pages have a link')),
    steps: ['Pick a page on your site where people would want it.', 'Add a link to it there, or in your menu, and publish.'],
  },
  'no-outgoing-links': {
    by: 'agent',
    row: (n, p) => (n === 1 ? `${p} is a dead end` : `${n} pages are dead ends`),
    why: 'There’s no link to go on from there',
    explain: 'A visitor who lands on the page has nowhere to go next.',
    plan: 'Add one link to the page that fits best.',
    task: (n, p) => (n === 1 ? `Add a link to ${p}` : `Add a link to ${n} pages`),
    done: (n, p) => (n === 1 ? `${p} leads on` : all(n, '', 'pages lead on')),
    steps: ['Open the page where you edit your website.', 'Add a link to the page people would want next, and publish.'],
  },
  'duplicate-content': {
    by: 'answer',
    row: (n) => `${n} pages say the same thing`,
    why: 'Search engines show one and leave out the others',
    explain: 'The words on these pages are the same.',
    task: (n) => `Tell ${n} pages apart`,
    done: (n) => all(n, 'The page says something of its own', 'pages say something of their own'),
    steps: ['Decide which page people should find.', 'Write on the others what only they offer, or send their address to the first one.'],
  },
  'thin-content': {
    by: 'answer',
    row: (n, p) => (n === 1 ? `${p} says very little` : `${n} pages say very little`),
    why: 'People and search engines can’t tell what they offer',
    explain: 'There are only a few lines of text on them.',
    task: (n, p) => (n === 1 ? `Say more on ${p}` : `Say more on ${n} pages`),
    done: (n) => all(n, 'The page says more', 'pages say more'),
    steps: ['Open the page where you edit your website.', 'Write what people ask you about it: what it is, for whom, what it costs.', 'Publish the page.'],
  },
  'javascript-rendering-suspected': {
    by: 'owner',
    row: (n, p) => (n === 1 ? `${p} looks empty until it has loaded` : `${n} pages look empty until they have loaded`),
    why: 'Some search tools read a page before its text is there',
    explain: 'The page’s text is added by a script after it opens. Google can wait for that. Most AI search tools don’t.',
    task: (n) => `Put the text in ${n === 1 ? 'the page' : `${n} pages`} itself`,
    done: (n) => all(n, 'The page carries its text', 'pages carry their text'),
    steps: ['Ask whoever built the site to send the page’s text with the page (they’ll know it as “server-side rendering” or “prerendering”).'],
  },
  'images-missing-alt': {
    by: 'owner',
    small: true,
    row: (n) => (n === 1 ? 'A photo has no description' : `${n} photos have no description`),
    why: 'People who can’t see them don’t know what they show',
    explain: 'A photo’s description is read aloud to people who can’t see it, and shown when it doesn’t load.',
    task: (n) => `Describe ${n} ${n === 1 ? 'photo' : 'photos'}`,
    done: (n) => all(n, 'The photo has a description', 'photos have a description'),
    steps: ['Open the page where you edit your website, and press the photo.', 'Find its description, sometimes called “alt text”.', 'Write what the photo shows, in one line, and publish.'],
  },
  'title-too-long': {
    by: 'agent',
    small: true,
    row: (n) => (n === 1 ? 'A title is too long to show in full' : `${n} titles are too long to show in full`),
    why: 'Google cuts them off after about 60 letters',
    explain: 'The end of the title is cut off in search results.',
    plan: 'Shorten it, in the page’s own words.',
    task: (n) => (n === 1 ? 'Shorten 1 title' : `Shorten ${n} titles`),
    done: (n) => all(n, 'The title shows in full', 'titles show in full'),
    steps: ['Open the page where you edit your website.', 'Find its title, and bring it under 60 letters with the important words first.', 'Publish the page.'],
  },
  'title-too-short': {
    by: 'agent',
    small: true,
    row: (n) => (n === 1 ? 'A title says very little' : `${n} titles say very little`),
    why: 'A word or two doesn’t tell people what they’ll find',
    explain: 'There’s room for about 60 letters, and these use fewer than 10.',
    plan: 'Say what the page is, in its own words.',
    task: (n) => (n === 1 ? 'Say more in 1 title' : `Say more in ${n} titles`),
    done: (n) => all(n, 'The title says what the page is', 'titles say what the page is'),
    steps: ['Open the page where you edit your website.', 'Find its title and add what the page offers and your business’s name.', 'Publish the page.'],
  },
  'meta-description-too-long': {
    by: 'agent',
    small: true,
    row: (n) => (n === 1 ? 'A description is too long to show in full' : `${n} descriptions are too long to show in full`),
    why: 'Google cuts them off after about 160 letters',
    explain: 'The end of the text under the title is cut off in search results.',
    plan: 'Shorten it, in the page’s own words.',
    task: (n) => (n === 1 ? 'Shorten 1 description' : `Shorten ${n} descriptions`),
    done: (n) => all(n, 'The description shows in full', 'descriptions show in full'),
    steps: ['Open the page where you edit your website.', 'Bring its description under 160 letters.', 'Publish the page.'],
  },
  'meta-description-too-short': {
    by: 'agent',
    small: true,
    row: (n) => (n === 1 ? 'A description says very little' : `${n} descriptions say very little`),
    why: 'There’s room for two lines under the title',
    explain: 'A fuller description gives people a reason to press your result.',
    plan: 'Say more, from what the page already says.',
    task: (n) => (n === 1 ? 'Say more in 1 description' : `Say more in ${n} descriptions`),
    done: (n) => all(n, 'The description says more', 'descriptions say more'),
    steps: ['Open the page where you edit your website.', 'Write one or two sentences in its description that say what the page offers.', 'Publish the page.'],
  },
  'heading-order-skip': {
    by: 'agent',
    small: true,
    row: (n, p) => (n === 1 ? `${p}’s headings skip a size` : `Headings skip a size on ${n} pages`),
    why: 'People who listen to a page find their way by its headings',
    explain: 'A large heading is followed by a much smaller one, with a size left out between them.',
    plan: 'Use the next size down. The words stay.',
    task: (n, p) => (n === 1 ? `Put the headings of ${p} in order` : `Put the headings of ${n} pages in order`),
    done: (n) => all(n, 'The headings are in order', 'pages have their headings in order'),
    steps: ['Open the page where you edit your website.', 'Use “Heading 2” under “Heading 1”, and “Heading 3” under “Heading 2”.', 'Publish the page.'],
  },
  'canonicalized-page': {
    by: 'ask',
    small: true,
    row: (n) => (n === 1 ? 'A page asks search to show another one instead' : `${n} pages ask search to show another one instead`),
    why: 'That’s often on purpose',
    explain: 'The page names another address as the one to list. That’s right for a copy, and wrong for a page you want found.',
    plan: 'Make the page name its own address.',
    task: (n, p) => (n === 1 ? `Let search show ${p} itself` : `Let search show ${n} pages themselves`),
    done: (n, p) => (n === 1 ? `${p} names its own address` : all(n, '', 'pages name their own address')),
    steps: ['Open the page’s SEO settings where you edit your website.', 'Find “canonical address”, and clear it or enter the page’s own.', 'Publish the page.'],
  },
  'deep-page': {
    by: 'agent',
    small: true,
    row: (n, p) => (n === 1 ? `${p} is many clicks from Home` : `${n} pages are many clicks from Home`),
    why: 'Fewer people get that far',
    explain: 'It takes five clicks or more to get there from your home page.',
    plan: 'Add a link to it from a page closer to Home.',
    task: (n, p) => (n === 1 ? `Bring ${p} closer to Home` : `Bring ${n} pages closer to Home`),
    done: (n) => all(n, 'The page is closer to Home', 'pages are closer to Home'),
    steps: ['Pick a page near Home where people would want it.', 'Add a link to it there, and publish.'],
  },
  'slow-response': {
    by: 'owner',
    small: true,
    row: (n, p) => (n === 1 ? `${p} is slow to answer` : `${n} pages are slow to answer`),
    why: 'People leave when a page takes long',
    explain: 'Your host took more than a second and a half to start sending the page.',
    task: (n) => `Speed up ${n === 1 ? '1 page' : `${n} pages`}`,
    done: (n) => all(n, 'The page answers quickly', 'pages answer quickly'),
    steps: ['Look again in an hour: it may have been a busy moment.', 'If it stays slow, ask your host about caching, or a faster plan.'],
  },
  'rate-limited-page': {
    by: 'owner',
    small: true,
    row: (n) => (n === 1 ? 'A page told me to slow down' : `${n} pages told me to slow down`),
    why: 'Your host limits how fast a site can be read',
    explain: 'I couldn’t read them this time. Search engines read more slowly than I do, so they may be fine.',
    task: (n) => `Read ${n} ${n === 1 ? 'page' : 'pages'} again`,
    done: (n) => all(n, 'The page opens', 'pages open'),
    steps: ['Check again later. If it keeps happening, ask your host about its limit for visitors.'],
  },
  training: {
    by: 'agent',
    row: () => 'Who may use your pages to train AI',
    why: 'Your choice',
    explain: 'Some companies collect pages to train AI. Saying no doesn’t keep you out of ChatGPT or Google search.',
    plan: 'Change what robots.txt says to them. Nothing else in the file changes.',
    task: () => 'Change who may train AI on your pages',
    done: () => 'Your robots.txt says what you chose',
    steps: ['Find the file called robots.txt where your website is kept.', 'Add or take out the lines for GPTBot, ClaudeBot, Google-Extended and CCBot, and save.'],
  },
  questions: {
    by: 'answer',
    row: (n) => (n === 1 ? 'A question customers ask has no answer' : `${n} questions customers ask have no answer`),
    why: 'Tell me the answers and I’ll put them on the right page',
    explain: 'Your website doesn’t say, so people have to ask you or look somewhere else.',
    task: (n) => (n === 1 ? 'Add 1 answer' : `Add ${n} answers`),
    done: (n) => all(n, 'Your answer is on your website', 'answers are on your website'),
    steps: ['Copy your answers.', 'Paste each one into the page it belongs on, and publish.'],
  },
} satisfies Partial<Record<FixKind, KindCopy>>

/** Findings about the crawl itself: a line at the top of the page, never a row. */
export const CUT_KINDS: Record<string, string> = {
  'crawl-time-limit': 'I ran out of time before I had read everything.',
  'crawl-rate-limited': 'Your website asked me to slow down, so I stopped before I had read everything.',
  'crawl-page-limit': 'I stopped at the number of pages you chose. There are more.',
}

export type ListedKind = keyof typeof FIX_KINDS

export const KIND_ORDER = Object.keys(FIX_KINDS) as ListedKind[]

export function isListedKind(value: unknown): value is ListedKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FIX_KINDS, value)
}

export function kindCopy(kind: ListedKind): KindCopy {
  return FIX_KINDS[kind]
}

/** The kinds "Fix these" and a row's Fix may start: what the agent can prepare. */
export function agentCanFix(kind: ListedKind): boolean {
  const by = kindCopy(kind).by
  return by === 'agent' || by === 'ask'
}

/** The group a row is in, on the agent's own ground (a connected GitHub website) or off it. */
export function groupOf(kind: ListedKind, agentWorksHere: boolean): RowGroup {
  const copy = kindCopy(kind)
  if (copy.small) return 'small'
  if (!agentWorksHere) return copy.by === 'answer' && kind === 'questions' ? 'answer' : 'owner'
  return copy.by === 'agent' || copy.by === 'ask' ? 'agent' : copy.by === 'answer' ? 'answer' : 'owner'
}
