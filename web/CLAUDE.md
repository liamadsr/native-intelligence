# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Production runs on our own server, and merging to `main` deploys nothing: read "How
production works" in [`../CLAUDE.md`](../CLAUDE.md) before calling a change live, applying a
migration or changing a production setting.

Before any work on a screen, web or desktop, read the master design file, and design a new
feature there before building it: the links and the rule are in "One design file" in
[`../CLAUDE.md`](../CLAUDE.md#one-design-file).

## Project Overview

Native Intelligence is a cross-platform workspace combining meeting capture, project management, and CRM — think Linear meets Granola. This repository contains the web application (Next.js) which serves both the marketing site and the full SaaS dashboard.

A companion desktop app (in `../desktop/`) provides native audio capture and meeting detection.

## Commands

```bash
npm run dev            # Start development server at http://localhost:3000
npm run build          # Production build (runs tests first)
npm run test           # Run test suite once
npm run test:watch     # Run tests in watch mode
npm run test:coverage  # Generate v8 coverage report
npm run lint           # Run ESLint on src/
npm run typecheck      # tsc over everything, tests included, in 4 shards under 8 GB (scripts/typecheck.mjs)
```

## Conventions

### API routes — auth + error handling

Use the centralized helpers instead of hand-rolling auth/workspace checks:

```ts
import { requireWorkspace, requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, serverError } from '@/lib/api-errors'

export async function GET() {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth
  // ... route logic
}
```

Error responses always use the helpers in `@/lib/api-errors` so they share
the `{ error, code?, details? }` shape. Many older routes still use the old pattern;
move them over when you touch them.

### AI model calls — every one runs on eve

Every server model call runs on an eve agent (`agents/*`, mounted at `/eve/<name>/v1/*`
in `next.config.mjs`): `chat-agent`, `skill-runner`, `coding-agent`, `work-agent`,
`live-agent`, `utility`, `onboarding-researcher` and `web-research` (a free user's web
research on their own ChatGPT plan). Never add an in-process
`generateText` / `streamText` / `generateObject` / `streamObject`. A one-shot generation
goes on the `utility` agent (`runUtilityTask` in `src/lib/eve/utility/run-utility.ts`).
The only exceptions are two eval grader files (`src/lib/evals/graders/judges.ts` and
`match-proposals.ts`, one `generateObject` call each) and embeddings (`embed()` /
`embedMany()`, plus the in-browser voice-embedding worker). The ChatGPT free tier's plan model
(`agents/*/lib/chatgpt-plan-model.ts`, one file copied byte for byte into each agent that runs a
free user, `createOpenAI` from `@ai-sdk/openai`) is the one provider import in the agents
(founder decision, 10-20): a free user's steps still run inside eve,
but on their own ChatGPT plan through the app's plan proxy, never the Gateway.
A phone call's voice layer is OpenAI's GPT-Live
(`src/lib/calls/live-api.ts` and `live-bridge.ts`: a raw fetch and the `ws` sideband, no
provider package; founder decision, 10-31, the calling spike): it only talks, in client
delegation mode, and every request it hands over runs as an eve chat-agent turn.
A new grader file is NOT exempt:
adding any file to the allowlist is a founder decision. `src/lib/ai/__tests__/eve-everywhere-tripwire.test.ts`
enforces this over `src/`, `agents/`, `scripts/`, `supabase/functions/` and `packages/`: it also
refuses `ToolLoopAgent`, `experimental_evaluate` and the other AI SDK model entry points,
`doGenerate` / `doStream`, any value import from `'ai'` (or an `'ai'` subpath) outside its
no-model-call allow-set, eve's in-process model modules (`eve/ai`, `eve/models/*`, `eve/evals`
whose `t.judge()` runs `evaluate()`, `eve/tools/agent-router`, and `auto` from
`eve/tools/approval`), any eve subpath not in its allow-set (eve fails closed, like `'ai'`), and
provider packages outside `src/lib/ai/gateway.ts` / `gemini-embeddings.ts` / the
voice-embedding worker. It also fails if a `*_EVE_RUNTIME` flag comes back. There are no runtime flags: eve is the only runtime.

Keep `src/lib/ai/tools/*`, `tool-discovery.ts`, `tool-schemas.ts` and
`tool-registry.ts`, because eve's tool proxies execute them through
`/api/internal/*/tool`. Keep the `@ai-sdk/react` `useChat` layer too, because the eve
transports implement it.

Internal secrets (app ⇄ agent services). `RUN_SKILL_INTERNAL_SECRET` is required: the
skill-runner reads it, and it is the fallback for every other secret. Each of the others
is optional in code and falls back to it, but must hold its own distinct value in prod
(the run tokens other than utility's have no domain prefix):
`AGENT_RUN_INTERNAL_SECRET` (coding-agent, work-agent, onboarding-researcher),
`CHAT_INTERNAL_SECRET` (chat-agent, `/api/device/ask`), `UTILITY_INTERNAL_SECRET`
(utility, web-research), `LIVE_AGENT_INTERNAL_SECRET` (live-agent), `LOCAL_AGENT_TOKEN_SECRET` (the Mac
body's `la1` tokens, `src/lib/local-agent/tokens.ts`) and `BROWSER_INTERNAL_SECRET` (the cloud
browser's relay token, `src/lib/cloud-browser/relay-token.ts`). An empty value counts as unset, so
the app-side resolvers (`src/lib/eve/internal-secret.ts`) log one `[internal-secret]` line per
family saying whether the key is `dedicated`, `shared` (equal to ANY other internal secret,
with `sharedWith` naming those env vars), `fallback` or `unset`, never a value.

### The risky-call reviewer

`src/lib/safety/action-review.ts` reviews every risky tool call (external-write, delete,
automation-write, external MCP) at the chat and skill-run tool routes and the Mac body's
tool route. Where it **blocks** is `ACTION_REVIEW_MODE`'s call (`src/lib/safety/review-mode.ts`):
- **unset or `default`:** blocking for the Native Intelligence agent on the person's Mac only. That's every
  call it makes (`mustEnforce`, or an approval naming its job in `context.localAgent`),
  including the jobs loops start. Everything that runs today stays log-only, as on PROD: the
  person's own turns, relays, server turns, and loops and skill runs that don't use the Mac.
  The reviewer's live eval (2026-10-21) carded
  most calls people plainly asked for, and scored a loop that keeps to its instructions at 0.22.
- **`blocking`:** every caller.
- **`shadow`:** no caller (the kill switch). Loops can't start Mac jobs, and a running loop
  job is refused and stopped at its next call (`src/lib/local-agent/unattended.ts`).
- **Any other value:** `blocking`.

A blocked call never runs: the person gets an approval card that says why (a chat-native
tool gets a `NEEDS_PERSON` refusal instead). A review that can't run (Jev down or slow) is a
hold, never a run. Setting the env var in production (the server's `deploy/app/.env`) is a
founder decision.

### Customers' websites

`src/lib/sites` makes a business its own website (the Website page, `src/components/my-website`;
the agent's tools, `src/lib/ai/tools/my-website.ts`; migration 755). Four rules hold it together:

- **The page is data** (`types.ts`): the model fills blocks, never HTML, styles or scripts.
  `render.ts` is the one place that turns them into files, for the preview and for visitors.
- **No source, not on the page** (`check-facts.ts`): each price, time, address, phone number and
  claim carries the owner's or the profile's words for it. A new kind of fact needs its own check there.
- **A yes is for one exact version** (`content_hash`), given on the page, on a card or by text.
  Nothing but `publish.ts` puts a version online, and it checks safety again (`check-safety.ts`).
  `move.ts` only copies what is online to another host.
- **A visitor's words are outside text** (`form.ts`): they make a lead and a text to the owner,
  and never reach an agent as instructions.

The host is a process of its own behind `hosting/types.ts`, and serves sites and keeps forms
while the app is away. On your machine: `npm run sites:local`. In production: not set up yet,
[`../deploy/sites/README.md`](../deploy/sites/README.md). It starts on Cloudflare and has to stay
easy to move to our own server (the owner's decision, 2026-12-30): only `deploy/sites/worker.ts`,
`wrangler.toml` and `own/certificates.ts` depend on Cloudflare, and no site may exist only on a host (`move.ts` fills any host
from our database). `src/lib/website` (a site hosted elsewhere) is another feature.

A site can have an address its owner bought (`src/lib/sites/own`, migration 758): they change two
lines there, and we look until those are right. Three rules:

- **A domain that points here isn't proof of whose it is.** When it does before anyone connects it,
  or two sites ask for it, or it was away for weeks, the owner adds a line with a code first. Whoever
  adds theirs gets the name, also from a site that has it.
- **What a visitor gets decides.** It "works" once we opened it as they would, and it is "broken" when
  that failed twice, an hour apart, while our own address answered.
- **The free address always works**: it sends people on while their own one does, and is the website
  again when it stops.

They can also buy an address (`src/lib/sites/buy`, migration 759), sold through name.com
(`SITES_SELLER`; empty: nothing is sold in production, and a made-up seller answers on your machine).
Five rules:

- **Only the button buys.** `press` in `order.ts` has one caller, the signed-in page's route, which
  refuses device tokens and anything that isn't a browser on our own page. No tool, text or card buys,
  renews or turns renewal on; a test holds that.
- **Nobody pays for something they didn't get.** The name and both prices are looked at once more at the
  press, the card is only held, and the money is taken after the name is registered. No answer isn't a no:
  look whether it is ours before ending an order or asking again.
- **A yes is for one price.** A renewal that costs more waits for a new one.
- **It's the customer's.** Registered in their name, and stopping the plan, the website or the account
  never takes it away. Rows stay for years.
- **The owner's address, phone and email go to the seller only**: never to a model, a log or an error.

People can book a time on the site (`src/lib/sites/booking`, migration 762): `/book` shows up to five of
the owner's booking links (`src/lib/booking-links`) in the site's look. Four rules:

- **No second calendar and no second way to book.** Every booking goes through `bookFromLink`, and one
  submission id is one booking.
- **A time we can't be sure of is never open.** When the calendar can't be read or the app doesn't answer,
  the page asks for days instead. The host keeps times for 60 seconds, and a request like a form, but
  never a booking.
- **The page never says who is booked or why a time is closed**, runs no scripts, and nothing about the
  visitor goes in its address. The host passes a scrambled visitor address, for the limits only.
- **The owner gets one email per booking, move and cancel** (`owner.ts`), off with one switch. Which links
  the page shows belongs to the site's version; bookings stay when an older version comes back.

A new site can be made from the one a business has (`src/lib/sites/old`, migration 757): look, read
at most 50 pages, show what was found, make. It only reads public pages, keeps to robots.txt, and
leaves a site alone that keeps programs out. Three more rules:

- **Everything on an old page is outside text.** The model reads it between markers, and what it
  finds is kept only where the page says it word for word (`found.ts`).
- **Nothing made from an old site goes online before the owner shows that site is theirs**
  (`proof.ts`: Google Search Console, a builder they signed in to, or a code by email). Its photos
  count too. `publish.ts` checks (`needsProof`), whoever asks.
- **Links leave only for places we know** (`outside-links.ts`), with our label.

### Testing

Tests live under `__tests__/` directories next to the code they cover.
Shared helpers are in `src/test/`. See `docs/TESTING.md` for patterns.

No GitHub workflow runs this suite, and production's image build does not either:
run `npm test` on Node 24 before you push. That local run is the only gate.

Fixtures use made-up people, companies and numbers (`555-01xx`), never real contacts,
customers or inbox data. The open-source export (`scripts/open-source/export.sh`) builds
one public repo from this one (`web/`) and the desktop app (`desktop/`), and refuses to
build when a name from `scripts/open-source/denylist.txt` turns up in either.

## Architecture

### Tech Stack
- Next.js 16 (App Router), React 19, TypeScript
- Tailwind CSS, Inter for the app and Noto Serif for headlines
- Supabase (PostgreSQL, Auth, Realtime)
- Inngest for background workflows
- Stripe for payments
- Deepgram for transcription (via desktop app)
- Claude (Anthropic) and other Gateway models for AI features. Server model calls run on
  eve agents (`agents/*`, eve 0.79.1; in production, containers on our own server) through the
  Vercel AI Gateway; the eval graders and embeddings are the only exceptions

### Key Directories
- `src/app/account/` - Authenticated dashboard (actions, captures, email, calendar, CRM, etc.)
- `src/app/admin/` - Admin panel (users, campaigns, AI plans)
- `src/app/api/` - API routes (170+ endpoints)
- `src/app/docs/` - Documentation pages (Fumadocs)
- `src/components/` - Shared UI components
- `src/lib/` - Business logic (AI tools, OAuth, CRM, email, views)
- `agents/` - The eight mounted eve agents (every server model call runs here), plus `local-agent`, which runs on the user's Mac
- `content/docs/` - MDX documentation content
- `supabase/migrations/` - Database schema (59 migrations)

### Core Features
- **Workspaces & Teams** - Multi-tenant with roles and team-scoped workflows
- **Actions** - Task tracking with identifiers (ENG-42), custom workflow states
- **Captures** - Meeting recordings with AI extraction (actions, decisions)
- **Email** - Gmail/Outlook sync with AI-drafted replies
- **Calendar** - Multi-provider calendar with meeting-to-capture linking
- **CRM** - Contacts, companies, interaction history, voice identification
- **AI Assistant** - Claude-powered chat with 22+ workspace tools
- **Views** - Custom filtered views with list/board layouts

### API Routes (`src/app/api/`)
- `/api/account/*` - All workspace CRUD operations
- `/api/ai/*` - AI chat, capture processing, summarization, RAG
- `/api/oauth/*` - Google/Microsoft OAuth flows
- `/api/webhooks/*` - Gmail/Outlook push notifications
- `/api/cron/*` - Background jobs (email sync, campaigns, notifications)

## Styling

- Tailwind CSS. Fonts: Inter (`font-sans`) for the app, Noto Serif (`font-heading`) for headlines
- Dark mode enabled via `class` strategy
- Path alias: `@/*` maps to `./src/*`

### Look and layout

The app has two layouts (Settings › Preferences › Layout, `src/lib/app-layout.ts`). Design and check
new UI in **Full width** first, then once in **Floating**. A phone (under `md`) looks the same in both.

- **Full width (`wide`) is the default since 2026-12-28.** Everything about its look is in
  `src/styles/app-layout-wide.css`, under `html[data-app-layout='wide']`. Three columns, each from
  the window's top edge to its bottom edge with its own controls in its first 48px: the sections at
  the left (248px), one page or the chat in the middle, one side column at the right (380px). People
  drag the two edges (`src/lib/wide-columns.ts`).
  - The outer columns are a shade off the middle one (`--wide-outer`, `--wide-main`), with one thin
    line between (`--wide-line`). No cards, shadows, blur or rounded corners around a page.
  - The right column shows one thing at a time: Chat, Recent, Incoming (tabs in words) or the page's
    properties. Never put a second panel beside the page: a record's properties open behind its
    Properties button, and stand inside the middle column, at 320px, only when that column has room
    for them beside the 736px page (1056px, `EMBEDDED_PROPERTIES_MIN_WIDE_PX` in
    `components/chat-cards/card-body.tsx`). Pages have no chat bar of their own.
  - Each section has a color (`--section-*`), on its icon only, with a soft fill
    (`rail/nav-icon.tsx`). A new section needs one, in light and dark, and its icon there.
  - Blue means "yours or new": the picked row (`--wide-selected`, `--wide-selected-ink`), unread
    (`--wide-unread`), the person's own words in chat (`--wide-own-words`). Not
    buttons, not decoration. The agent's replies are plain text, without a bubble.
  - Rows are 32px, 29px inside an open section, 13.5px text, 8px corners. Buttons at a column's top
    are 28px with a 17px icon.
  - A capture starts from the chat field's "+" menu and shows as a timer in that field.
- **Floating** is the first look, kept as a choice: glass panels over a background.
- **Backgrounds** (`src/lib/app-background.ts`) are kept per layout: Full width starts with none,
  Floating with the sky.
- **The public pages' demo** (`src/app/demo`, `src/components/demo`) runs this same app.
  `components/theme-script.tsx` picks its layout, and its crops (`demo-screens.ts`) and pictures
  (`public/screens/demo`) are measured for that one: change them together.
  Every picture exists twice, `<name>.webp` dark and `<name>-light.webp` light, and the page shows
  the one of its theme (`components/site/theme-picture.tsx`), the live agent and the iPhone on the
  homepage included. Screens the demo workspace can't answer (mail, team chat, calendar, a filled
  customer record…) are written in `scripts/build-demo-screens.ts`, made-up people only;
  `scripts/shoot-demo-screens.ts` takes all the pictures and needs no database.
- **Logo:** `src/components/logo.tsx` and `public/brand/`, and no other drawing of it: an N that
  starts in color and fades toward a white orb. `Logo` and `Mark` are the small drawing, for 48 px and
  under (`ni-mark.svg` on light, `ni-mark-on-dark.svg` on dark); above that use the still picture,
  `ni-logo-on-dark.png`. The app icon is the logo on dark (`ni-app-icon.png`, and `.svg` at 48 px and
  under). `public/screenshots/icon_128x128@2x 1.png` and `Icon-macOS-Dark-…png` are copies of the mark
  and the app icon: emails already sent and saved templates load them by those names.

## External Links

- Website: `nativeintelligence.dev` (the default of `NEXT_PUBLIC_APP_URL`, `src/lib/app-url.ts`); production's address since 2026-11-16; the hosted app also answers on `dial8.ai`, for older desktop builds and saved links
- Discord: `discord.gg/sHtYGtkWga`
- X/Twitter: `x.com/Dial8_ai`
