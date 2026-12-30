// Serves /llms.txt — the emerging standard for giving LLMs and AI crawlers a
// concise, structured map of the site (https://llmstxt.org). The positioning
// prose is curated here; the Documentation and Blog sections are generated from
// the same Fumadocs loaders that feed the sitemap, so new content appears
// automatically instead of drifting out of date.

import { COMPETITORS, VS_COMPETITOR_SLUGS } from '@/data/vs-competitors'
import { hasDownload } from '@/lib/app-download'
import { blog, source } from '@/lib/source'
import { appUrl } from '@/lib/app-url'
import { basePlan, madeLines, money, paidPlans, yearlyPerMonth, type PlansData } from '@/lib/billing/plans'
import { getPlans } from '@/lib/billing/plans.server'
import { FREE_ACCOUNT_LINE } from '@/lib/billing/free-account'

const BASE = appUrl()

function docsSection(): string {
  return source
    .getPages()
    .slice()
    .sort((a, b) => a.url.localeCompare(b.url))
    .map((page) => {
      const desc = page.data.description ? `: ${page.data.description}` : ''
      return `- [${page.data.title}](${BASE}${page.url})${desc}`
    })
    .join('\n')
}

// The /vs pages, from the same data that builds them and the sitemap.
function comparisonsSection(): string {
  return VS_COMPETITOR_SLUGS.map((slug) => {
    const c = COMPETITORS[slug]
    // Name and link only: the pages still address sales teams until they are
    // rewritten, and this map describes the whole workspace.
    return `- [${c.name} alternative](${BASE}/vs/${slug})`
  }).join('\n')
}

function blogSection(): string {
  return blog
    .getPages()
    .slice()
    .sort((a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime())
    .map((page) => {
      const desc = page.data.description ? `: ${page.data.description}` : ''
      return `- [${page.data.title}](${BASE}${page.url})${desc}`
    })
    .join('\n')
}

/** Our agent's plans in one sentence, from the prices an admin sets. */
function plansSentence(plans: PlansData | null): string {
  const each = paidPlans(plans).map((p) => {
    const price = [
      p.month !== null && `${money(p.month)} per person a month`,
      p.year !== null && `${money(yearlyPerMonth(p.year))} a month paid yearly`,
    ].filter(Boolean)
    const ai = p.ai.kind === 'included' ? null : madeLines(p, basePlan(plans))[0]
    return `${p.name} is ${price.join(' or ')}${ai ? ` (${ai[0].toLowerCase()}${ai.slice(1)})` : ''}`
  })
  return each.length ? `Paid plans add our own agent, on our models: ${each.join('; ')}.` : 'Paid plans add our own agent, on our models; the pricing page has them.'
}

function buildLlmsTxt(plans: PlansData | null): string {
  return `# Native Intelligence

> Native Intelligence is an always-on agent for people who run a small business. They call or text it like someone who works for them. It drafts their email replies, keeps track of their customers and to-dos, and asks before it emails someone for them.

The owner reaches the agent by phone from a US or Canadian cell phone they have added, or in the app. It answers the owner's calls and texts, and texts them when it needs an answer. It can't pick up a shop's own phone, and it doesn't call people. Calling and texting the agent come with the paid plans.

The agent works inside an app that has a business's everyday tools in one place: email (Gmail and Outlook), team chat and calls, calendar and booking links, bot-free meeting capture with a live agent, tasks, projects and initiatives, docs, tables and files, and a CRM (companies, contacts, deals). Everything the team says and writes feeds a shared knowledge graph of decisions, commitments and facts, each with its source, so anyone can ask a question and get an answer drawn from calls, threads and documents at once. Agents act on that memory: they turn commitments into tasks, keep projects and customer records current, run flows on triggers (a new email, a channel message, a new document, a finished meeting, a schedule), and take on tasks such as writing code and opening a pull request. The workspace also includes a Studio for videos and ads and an SEO area, and the whole workspace is exposed over the Model Context Protocol (MCP). Web app plus a native macOS app for capture (Windows coming). ${FREE_ACCOUNT_LINE} That agent needs a Mac; the workspace itself also works on Windows. ${plansSentence(plans)}

## Key concepts

- **One workspace**: Mail, chat and calls, calendar, meetings, tasks and projects, docs and tables, and customers in one app, organized into workspaces and teams with roles.
- **Shared memory**: A knowledge graph built from the team's conversations and documents: decisions, commitments, open questions and facts, each with provenance.
- **Captures**: Call and meeting recordings with transcription, notes, and the tasks and decisions they produced. No bot joins the call; the desktop app records from the user's side.
- **Live agent**: An agent that listens during a call, looks things up in the workspace, answers questions in a heads-up display only the user sees, and stages next steps.
- **Tasks and projects**: Tasks with team-scoped identifiers (like ENG-42), custom workflow states, priorities and assignees, organized into projects and initiatives. Tasks can come from calls, email threads and chat messages.
- **Mail**: Gmail and Outlook in the workspace, with drafted replies, send later, and tasks from a thread.
- **Team chat and calls**: Channels, direct messages and calls for the team, with agents taking part.
- **Docs, tables and files**: Rich-text documents, user tables and files in one drive that agents can read and edit.
- **CRM**: Companies, contacts, deals and interaction history, filled in from calls. Two-way sync with HubSpot, or use the built-in CRM; other CRMs such as Attio connect over MCP.
- **Agents, skills and flows**: Agents with teachable skills, flows that run on triggers or schedules, and evals to test an agent before relying on it. Coding agents start with the full context of a task and open pull requests.
- **MCP and integrations**: Connect Gmail, Outlook, Google Calendar and Slack, or bring your own AI tools (Claude, ChatGPT, Cursor) to the workspace over MCP.

## Documentation

${docsSection()}

## Pages

- [Home](${BASE}): An always-on agent for a small business that you call or text: what it does, one day of its work, and what it costs.
- [Pricing](${BASE}/pricing): The free account and the paid plans with our agent.
- [AI Work Environment](${BASE}/ai-work-environment): What an AI work environment is and how Native Intelligence implements one.
- [Blog](${BASE}/blog): Product updates and writing.
- [Release Notes](${BASE}/release-notes): What's new in Native Intelligence.

## Comparisons

${comparisonsSection()}

## Blog posts

${blogSection()}

## Get started

${hasDownload() ? `- [Download for macOS](${BASE}/api/download): Native desktop app.\n` : ''}- [Sign up](${BASE}): Create a workspace for your team.

## Links

- Website: ${BASE}
- Discord: https://discord.gg/sHtYGtkWga
- X/Twitter: https://x.com/Dial8_ai
`
}

// The prices are rows an admin changes with no release: read when asked for.
export const dynamic = 'force-dynamic'

export async function GET() {
  return new Response(buildLlmsTxt(await getPlans()), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  })
}
