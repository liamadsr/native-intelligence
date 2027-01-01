# Models and jobs

Status: plan (2026-12-05). Nothing is built. The owner asked for one place that shows every
AI job, what runs it, where it runs and what it costs, with full control over each, and for
the environment flow to carry the choice of agent (built-in, the person's Claude Code, the
person's Codex, a local model). Five decisions at the end are still the owner's; each has a
default the plan is written against.

## The three words

- **Job:** a kind of AI work the product does. "Main agent, my messages", "Dreamer",
  "Email drafts". Defined in code, one catalog.
- **Engine:** what does the thinking. Five kinds: our models (server, through the Gateway),
  the person's ChatGPT plan (server), Claude Code on a computer, Codex on a computer, a
  local model on a computer (Ollama, LM Studio, or a server the person added by URL).
- **Environment:** a place agent work runs: a cloud sandbox, or one of the person's
  computers. Unchanged in meaning.

A job's setting is an engine, a model and effort where the engine offers them, and a rule
for when the engine can't be reached. **Where a job runs is never picked on its own: it
follows from the engine.** Our models and the ChatGPT plan run on the server; the other
three run on the computer they live on.

## What exists today

- **Almost every model is a constant in code.** `SURFACE_MODELS`
  (`web/src/lib/ai/model-defaults.ts:28`) fixes one model per surface; `tierModel`
  (`model-route.ts:116`) fixes one per tier; `resolveUtilityModel`
  (`web/src/lib/eve/utility/spec.ts:506`) ignores who is asking. No env var names a model.
- **Four choices are stored:** the main agent's model (`user_metadata.agent_model`,
  `web/src/lib/ai/agent-model-store.ts`), a helper run's model (`agent_run.helper_model`),
  a skill's tier (`recipe.agent_config.model_tier`), a coding chat's model and effort on a
  Mac (`local_agent_session.requested_model`, migration 721).
- **The main agent's pick covers every turn in the home thread,** the person's own messages
  and also check-ins, Dreamer reports and relays (`chat-run-rebuild.ts`,
  `agentModelForTurn`). In November that made each scheduled turn a $0.22 to $0.37 Sonnet
  call, against about $0.09 for the Dreamer run that caused it.
- **Per-workspace and per-flow model pickers were removed on 2026-10-15** (migration 345).
  This plan brings back a per-person version with Auto as the default on every row.
- **Models are resolved at run time already.** Every eve agent fetches a spec from the app
  (`defineDynamic`), so a setting can feed the spec builders with no agent rebuild, as long
  as the model is in `CHAT_MODELS` and each agent's `KNOWN_CONTEXT_WINDOWS`.
- **Only coding can run on a computer.** A Mac accepts agent jobs in a shared folder
  (`local_agent_session`), nothing else. Presence is a 60 s heartbeat
  (`user_device.last_seen_at`, online within 120 s).
- **Three offline rules exist and none can be chosen:** chat's job waits up to 6 h, a flow's
  job is skipped (`MAC_OFFLINE`), an action's Start is refused. One fallback to the cloud
  exists (`cloud-fallback.ts`), for coding from chat, on the person's yes.
- **An environment has no engine.** `environment.worker` (migration 658) is the nearest
  thing: a per-Mac default coding agent, checked against `offered_workers`. No client
  writes it, and it is read only as the default of two pickers (`code-tab.ts:181`,
  `start-agent-with.tsx:54`). The 658 header and `start-agent/route.ts:93` say a chat
  start reads it; the code does not (`store.ts:1589`).
- **Local models are native only.** The choice is in the desktop tray, saved in
  `<app_data>/local-agent/model.json`; only Ollama (`127.0.0.1:11434`) and LM Studio
  (`127.0.0.1:1234`) exist, each accepted only when the process on its port is signed by
  its maker (`workers.rs:556-617`, `978-1006`). No Tauri command lets the page read the
  detected servers. The server learns one boolean per job.
- **The ChatGPT plan is connected only at sign-in** and used only for accounts with no
  subscription (`chatgpt/plan-models.ts`). It is refused for coding.
- **Run records don't say what ran where.** `flow_run` and `tracked_job` hold neither model
  nor place; `agent_run.helper_model` is shown nowhere; per-model cost is admin only.
- **Our own Anthropic key silently stopped being used on Nov 20.** The check for it
  (`detectGatewayCredentialFallback`, `web/src/lib/ai/auth.ts`) is not on the agents' path.
- **Local agents, coding agents and local models run on macOS only**
  (`config.rs:464`). The rest of the desktop app builds on Windows.

## 1. The job catalog

`web/src/lib/ai/jobs/catalog.ts` replaces `SURFACE_MODELS` as the one list. Each entry:

    key          'dreamer'
    label        'Dreamer'
    group        'conversations' | 'background' | 'skills' | 'coding' | 'fixed'
    owner        'person' | 'workspace'
    default      { engine: 'ours', model: <id>, effort?: <level> }
    models       the model ids this job may use (tools needed, window needed)
    engines      which engines it may use
    urgency      'now' | 'soon' | 'whenever'    (drives the default offline rule)
    lockedReason set on fixed rows

Jobs, with today's model as the default:

| Group | Job | Default today | Engines allowed |
|---|---|---|---|
| Conversations | Main agent, my messages (app, Slack, text, team chat) | Haiku 5.5 | ours, ChatGPT plan |
| Conversations | Main agent, scheduled turns (check-ins, Dreamer reports, relays) | follows the pick today; becomes Haiku 5.5 | ours, ChatGPT plan |
| Conversations | Meeting copilot and meeting replies | Flash | ours, ChatGPT plan |
| Conversations | Quick asks from a device, guests, phone calls | Flash / Haiku 5.5 | ours |
| Background | Dreamer | Flash, thinking | ours, ChatGPT plan, local (phase 4) |
| Background | Background helpers and work runs | by tier | ours, ChatGPT plan |
| Background | Look-ahead, daily digest, meeting prep | Flash | ours, ChatGPT plan, local (phase 4) |
| Background | Memory (capture pass, tone, teammate summary) | Flash | ours, ChatGPT plan, local (phase 4) |
| Background | Notes from recordings (extraction, titles) | Flash | ours, ChatGPT plan, local (phase 4) |
| Background | Email and outreach drafts | Flash | ours, ChatGPT plan, local (phase 4) |
| Background | Knowledge (claims, links, briefs) | Flash | ours (workspace-owned) |
| Background | Document reading | Sonnet 5.5 | ours (workspace-owned) |
| Skills | Skills and flows | by the skill's tier | ours, ChatGPT plan |
| Coding | Cloud coding runs | Sonnet 5.5 | ours |
| Coding | Coding on a computer | the environment's agent (section 3) | ours, Claude Code, Codex, local |
| Fixed | Quick decisions, search index, transcription, call voice, draft and code review, evals | as today | locked |

- **Workspace-owned jobs stay on Auto in this plan.** They run for a workspace with no one
  person behind them, so a person's setting can't apply. They are listed, locked, with the
  reason shown.
- **The reviewers keep their rule:** a different vendor from the writer. When a writer's
  model changes, `pickReviewerModel` already follows.
- **Studio's per-shot model and the evals judge are linked to, not absorbed.**
- The daily digest's model was not traced; the first package confirms it.

## 2. A person's setting, and the one resolver

**Table `ai_job_setting`** (migration, next free number; re-list main's first, they collide):

    user_id        uuid, FK auth.users
    job_key        text, checked against the catalog in code
    engine         'ours' | 'chatgpt_plan' | 'claude_code' | 'codex' | 'local'
    model          text null    (null = the engine's default)
    effort         text null
    device_id      uuid null    (required for the three computer engines)
    if_unavailable 'wait' | 'fallback' | 'skip'
    wait_minutes   int null     (for 'wait'; then falls to wait_then)
    wait_then      'fallback' | 'skip' null
    updated_at
    PRIMARY KEY (user_id, job_key)

- Per person, across their workspaces, as a Mac's environment row and today's
  `agent_model` already are. Service role writes; the person reads their own rows.
- No row means Auto: the catalog default.
- "Fallback" always means the job's catalog default on our models. There is no second
  picker for it.
- `user_metadata.agent_model` moves into this table as the row for "Main agent, my
  messages". **Scheduled turns get no row, so they go back to Haiku 5.5.** That is the one
  behaviour change of phase 1, and it is the cost fix.

**Resolver** `resolveJob(jobKey, { userId, workspaceId })` in
`web/src/lib/ai/jobs/resolve.ts` returns `{ engine, model, effort, place, deviceId, payer,
rule, source: 'setting' | 'auto' }`. It applies, in order: the catalog's allowed engines
and models, the plan gate for premium models (`premiumAllowed`, as today), the ChatGPT
free tier's fixed models, then the person's row. Every spec builder calls it:
`chat-run-rebuild.ts`, `run-work-spec-rebuild.ts`, `skill-run-rebuild.ts`,
`spec-rebuild.ts`, `resolveUtilityModel`, `start-helper.ts`, the live agent's route.
`surfaceModel()` stays as a thin wrapper for callers with no person.

**API:** `GET /api/account/ai-jobs` (catalog, the person's settings, engines and their
status, 30-day cost per job), `PUT /api/account/ai-jobs/[key]`, `DELETE` to reset.
`/api/account/agent-model` stays as a wrapper for one release.

## 3. Engines and environments

**An environment is a place; the engine is who works there.** The engine goes on the
environment only where it has one meaning: a computer.

- **A computer's environment gets "Agent on this computer":** Native Intelligence (the
  default), Claude Code, Codex, each offered only when that computer reports it
  (`offered_workers`). This is `environment.worker` with its first real writer, in
  `edit-environment-dialog.tsx`. Model and effort for the chosen agent sit beside it, from
  the same offer.
- **Which model Native Intelligence's own agent uses on that computer** is shown on the
  same row: our models, or the local model picked on that computer.
- **A cloud environment shows one fixed line:** "Runs on our models". A person's Claude
  Code or Codex can't run there: their sign-in lives on their computer and is never sent
  to our server.
- **Order for a coding start, unchanged except the last step:** the agent picked for this
  start, else the one this task last ran with, else the computer's agent, else Native
  Intelligence.
- **A job the main agent starts on a computer still runs Native Intelligence's agent**
  (`explicitWorker: null`), until phase 5 decides otherwise. The two comments that say a
  chat start reads `environment.worker` are corrected.
- **Jobs with no environment** (the main agent, the Dreamer, drafts, skills) take their
  engine from the job's row. The page says so on each.

**Engines tab** of the new page (section 5), one card per engine:

- **Our models.** What they cost this period, and whose key pays. An admin sees a warning
  when calls meant for our own key are billed to credits (the Nov 20 case).
- **ChatGPT plan.** Connect and disconnect here, not only at sign-in. A paid account can
  connect one and choose it per job; coding stays refused on it.
- **Each computer.** Online or last seen; the coding agents found and whether they are
  allowed there; the local model servers found, their models, and which one is picked.

**Local model servers, with a URL.** The new part the owner asked for:

- A computer's card lists Ollama and LM Studio when found, and **"Add a server"**: a name
  and a base URL of an OpenAI-compatible server. It works for another port on the same
  computer and for a machine on the local network.
- **The rule that the page can't move where a folder's contents go stays.** The page sends
  a request; the desktop app shows a native confirmation naming the URL on that computer;
  only the person's yes there saves it to `model.json`. Picking a model works the same way.
- A server on a fixed port keeps its maker's signature check. An added server has none to
  check, so its card says "Added by you" and the native confirmation says the same.
- An address outside the computer must be a private network address; a public one is
  refused. A model that can't call tools, or whose window is unknown or under 32K, is
  refused as today.
- **Desktop changes:** `LocalServer` becomes a struct that carries a URL; `model.json`
  gains a `servers` list; a new read-only command `local_models_list` returns servers and
  models to the page; a new `local_models_request_change` opens the native confirmation.
  A new capability flag in the heartbeat lets the page offer this only to builds that
  have it. Older builds read a custom choice as unreadable and refuse to launch, which is
  the existing safe behaviour.
- **Windows:** the page says "computer" throughout. As built, the desktop's local agent is
  off on every system but macOS (`local_agent/mod.rs` `LOCAL_AGENT_RUNS_HERE`): no model
  can be picked, changed or added there, no model call is answered, no coding or
  background job starts, and its status says none of `localModels`, `localModelCalls`,
  `backgroundJobs`. The page offers none of it on a Windows computer (`engines.ts`, even
  if a row says otherwise) and its card says so in two sentences (`WINDOWS_NOTES`).
  Authenticode in place of the Developer ID check is not built.

## 4. When the engine can't be reached

One rule replaces the three fixed ones, for every job bound to a computer.

- **Wait:** hold the job until the computer is back, up to `wait_minutes`; then fall back
  or skip (`wait_then`).
- **Fall back:** run now on our models with the job's default.
- **Skip:** drop this run. A scheduled job runs at its next time.

Defaults by urgency: `now` falls back; `soon` waits 15 minutes then falls back; `whenever`
waits 4 hours then skips. Coding keeps today's behaviour as its default (wait 6 h for a
person's job, refuse an action's Start), because a fallback moves code to the cloud and
`cloudFallbackFor` already asks first.

- **Mechanics:** the heartbeat sends a `device/online` event when a computer goes from
  offline to online. A waiting job is an Inngest step that waits for that event with a
  timeout. Nothing polls.
- **Table `ai_job_wait`** (user, job, device, started, expires, status) so the page can
  list what is waiting and the person can run it now or cancel.
- **A fallback is recorded** on the run (`fell_back_from`) and shown in Activity. A job
  that fell back never does so silently.
- A computer that is online but full (`MAC_FULL`, `FOLDER_BUSY`) counts as unavailable.

## 5. The page

**Settings › Models**, route `web/src/app/account/settings/models/`, registered in both
`navSections` (`settings-shell.tsx`) and `settingsViews` (`settings-overlay.tsx`; a page
missing there falls back to Preferences without an error). Three page tabs
(`DetailTabs`, as Custom fields uses): **Jobs**, **Engines**, **Activity**.

- **Jobs.** Grouped rows as in the catalog. Each row: the job and where it runs; a picker
  for engine and model; the offline rule, only when the engine is on a computer; cost over
  30 days. A changed row is marked and has Reset. Saves at once, rolls back on failure,
  as the other settings do. A shared select component is built once for this page.
- **Engines.** Section 3.
- **Activity.** Running now, waiting for a computer, and the last 7 days: job, engine,
  model, place, who paid, cost, and whether it fell back.
- **What moves here:** Preferences › Assistant › Model becomes a link to this page.
  Settings › Environments keeps places, and its computer dialog gains "Agent on this
  computer" with a link to Engines. The composer's coding pickers stay; they are the
  per-start choice.
- UI is shown to the owner before any merge.

## 6. What a run records

`ai_usage_logs` gains `job_key`, `engine`, `place` ('server' | 'sandbox' | 'device'),
`device_id`, `payer` ('credits' | 'own_key' | 'chatgpt_plan' | 'own_agent' | 'local') and
`fell_back_from`. `agent_run` gains `job_key`. The page's cost and Activity read these.

- **`payer` needs the Gateway's answer on the agents' path.** The agents' usage code
  (`src/lib/chat/eve-usage.ts`, `agents/chat-agent/lib/turn-usage.ts`) reads only the
  generation id today. It gains the own-key check, so `own_key` against `credits` is known
  per call and `detectGatewayCredentialFallback` fires for agents too.
- A local model's and a coding agent's runs are logged with zero cost and their payer, so
  they appear in Activity.

## Phases

Each phase is one pull request that works on its own.

1. **Catalog, settings, resolver, page (Jobs and Activity), cost.** Server models only.
   The scheduled-turns split lands here. One migration.
2. **Engines and environments.** The Engines tab, the ChatGPT plan in settings, "Agent on
   this computer", local model servers with a URL. Web and desktop; needs a desktop
   release.
3. **The offline rule.** Wait, fall back, skip, for the jobs that can already run on a
   computer (coding, a flow's computer step). One migration.
4. **Model calls on your computer.** A server job stays on the server and sends only its
   model calls to the person's local model: an adapter in the eve agents posts to an
   internal route, the request is queued for the device, the desktop app answers from the
   local server. This opens the local engine to the background jobs marked in section 1.
   Tools stay on the server; a job on a local model keeps today's rule that every risky
   call is held.
5. **Claude Code and Codex for background work.** Gated on decision 2.

**Separate, not a setting:** the home thread is rewritten to the prompt cache on every
scheduled turn, because turns are hours apart and the cache lasts 5 minutes. Options to
investigate: a longer cache lifetime on those calls, or a short context for scheduled
turns in place of the whole thread. A cheaper model reduces the cost and leaves the cause.

## Work packages (phase 1)

Written so that no two packages edit the same files. A goes first; B, C and D start from
A's merged types and run side by side.

| Package | What | Files it owns |
|---|---|---|
| A. Core | Catalog, resolver, migration, API routes, their tests. The resolver's return type and the API's response shape are the contract for B, C, D. | `web/src/lib/ai/jobs/*`, the migration, `web/src/app/api/account/ai-jobs/*`, `agent-model-store.ts` |
| B. Wiring | Every spec builder and `resolveUtilityModel` call the resolver; main agent split into messages and scheduled turns; `SURFACE_MODELS` reduced to the wrapper; drift and tripwire tests kept green. | `chat-run-rebuild.ts`, `run-work-spec-rebuild.ts`, `skill-run-rebuild.ts`, `agent-run/spec-rebuild.ts`, `eve/utility/spec.ts`, `start-helper.ts`, `model-defaults.ts`, live-agent route |
| C. Ledger | The new usage columns, stamped on every path; the own-key check on the agents' path; the cost query per job. | `chat/eve-usage.ts`, `agents/*/lib/turn-usage.ts`, `ai/auth.ts`, usage writers |
| D. Page | Settings › Models with Jobs and Activity, the shared select, both registrations, the Preferences link. Built against A's API shape. | `web/src/app/account/settings/models/*`, `settings-shell.tsx`, `settings-overlay.tsx`, `assistant-section.tsx` |
| E. Review | An agent that did not write the code reviews the whole diff, then the full suite runs. | none |

Done for phase 1 means: a person changes a job's model on the page and the next run of
that job uses it and shows it in Activity with its cost; with no rows, every job runs on
exactly the model it runs on today, except scheduled turns of a person who had a pick;
`tsc -p tsconfig.build.json` and the full vitest suite pass on Node 24.

Phase 2 splits the same way: web Engines tab; environment dialog and `worker` writer;
desktop (`workers.rs`, `tray.rs`, `commands.rs`, heartbeat capability).

## Gates

- The migration is applied on production on the owner's word, before the code rolls out.
- Merged is not live; the roll-out is the owner's call.
- Phase 2's desktop part needs a release, which the owner makes.
- No new server setting is needed in any phase.

## Decisions for the owner

1. **Per person or per workspace.** Default: per person. Workspace-owned jobs stay on Auto
   until a workspace-level setting is wanted.
2. **Claude Code and Codex without a click.** Today only a person may start them, because
   our risky-call reviewer can't see their own shell and file tools. Default: keep that,
   and build phase 5 only if a restricted mode is acceptable (our tools only, no shell).
3. **Why the pickers were removed in October.** Default: it was too many choices with no
   view of cost, which Auto on every row and a cost column answer. If the reason was
   another one, phase 1 changes.
4. **A local model server on another machine on the network.** Default: allowed, on a
   private address, with the native confirmation. The alternative is the same computer
   only.
5. **Whether the server may know a local model's name.** Today it learns only that one was
   used. Default: report the name, so Activity and the page on another device can show
   it. It is a label; no prompt or file goes with it.

## Built in phase 2

Built in this worktree, not merged and not rolled out. Where the code disagreed with the
plan above, the code won; each such place is listed under "Where the code changed the plan".

**Engines tab** (`web/src/app/account/settings/models/engines-tab.tsx`; tabs Jobs, Engines,
Activity, `?tab=engines` opens it). The answer comes from `GET /api/account/ai-jobs/engines`
(`web/src/lib/ai/jobs/engines.ts`):
- **Our models:** the cost over 30 days. For an admin only, a warning when calls meant for
  our own key were billed to the Gateway's credits over 7 days. It reads the new SQL
  function `ai_usage_own_key_fallbacks` (migration 731).
- **ChatGPT plan:** Connect and Disconnect for a paid account. Connect is
  `/auth/chatgpt?connect=1`: the same sign-in and token handling, saved with
  `saveConnection`, and a plan already linked to another account is refused.
  Disconnect is `DELETE /api/account/chatgpt-connection`: `removeConnection` revokes the
  refresh token best-effort, then deletes the row. A free account sees one line; any other
  account sees no card.
- **Each computer:**
  - online (a heartbeat within 120 s) or when it was last seen;
  - its coding agents and whether each is allowed;
  - its local model servers with their models, "Added by you" and the one in use;
  - "Use our models";
  - "Add a server by address";
  - on Windows, two plain sentences: local models and coding agents run on macOS only
    (nothing else of the card's model part is shown or offered there).

**The page only asks.** A change of local model is a row in `local_model_request`
(migration 731). The computer's relay takes it with its pending work, calls
`local_models_request_change`, and the desktop shows a native confirm. Only the person's
yes there writes `model.json`. The relay reports the answer, and the page follows it.

**Desktop** (`desktop/src-tauri/src/local_agent/`):
- `servers.rs`: a `servers` list in `model.json`. Old files still read.
- Two new commands, both in `APP_COMMANDS`:
  - `local_models_list`: read-only.
  - `local_models_request_change`: native confirm ("Use it" / "Not now").
- Added servers are http only. The name is resolved, and every address must be private:
  RFC 1918, link-local, loopback or unique-local. Requests are pinned to the checked
  address. A redirect, credentials in the URL, a model without tools or with too little
  context are refused.
- The heartbeat says `localModels`.
- **Windows is off:** the local agent's actor is built with `enabled: false` there, so
  every ask is refused ("unavailable in this build"), the fixed-port check refuses with
  "add it in Settings › Models", and the status advertises no local model or background
  capability. Authenticode is not built.

**Environment dialog** (`web/src/components/environments/edit-environment-dialog.tsx`):
- **A computer:** "Agent on this computer". The choices are Native Intelligence, then
  Claude Code or Codex only when the computer reports it. A saved agent no longer reported
  stays listed, marked. It is saved by PATCH `{worker}`, with a link to Engines.
- **A cloud environment:** the fixed line "Runs on our models".
- **Fallback for a coding start:** a coding start with no agent asked falls back to the
  computer's saved agent, while the computer still offers it (`savedComputerAgent`,
  action Start route). A chat start never does.

**Jobs tab:**
- Each row says where it runs.
- An engine picker appears only when more than one engine can really be chosen: a paid
  account with a connected plan, for drafts, memory, notes from recordings, briefings,
  the Dreamer and helpers.
- On the plan, the plan's model replaces the model and effort pickers.
- The resolver puts a job set to the plan on it while the plan is connected, else Auto
  (`plan_not_connected`). Utility jobs and work runs honour it.

**Migration 731** (`web/supabase/migrations/731_local_models_and_engines.sql`):
- `user_device.local_models`, `local_model_request` and `ai_usage_own_key_fallbacks`.
- Additive, guarded, safe in either order with the code.
- Run on PGlite after 730, twice, with the table rules asserted
  (`migration-731.pglite.test.ts`, 7 tests).
- Apply 730 first.

### Where the code changed the plan

- An environment stores only `worker`. Model and effort are picked when a conversation
  starts (migration 721's offers). The dialog shows the offer's models as information,
  not as a setting.
- The worker choice lives in the web dialog, not in the desktop tray.
- The plan engine is wired only for the jobs whose runtime reads it: utility jobs and
  helper work runs. The main agent, meetings, skills and coding stay on our models, and
  coding is refused on the plan.
- The coding-start fallback lives in the action Start route, not in `createSession`.
- The own-key warning needed a SQL function: `checkOwnKeyBilling` only reports to Sentry.

### Not verified

- A real Ollama or LM Studio, local or on the network.
- A real second computer answering a request.
- A Windows build: `cargo check --target x86_64-pc-windows-msvc` stops at `ring`
  without the toolchain.
- A live connect and disconnect of a ChatGPT plan.

## Built in phase 3

When a job's computer isn't available, the person can now choose what happens: wait (for
15 minutes, 1 hour, 4 hours or 1 day, then fall back or skip), fall back now, or skip.
Coding on a computer is the one job on a computer today, so it is the one that shows
the rule.

- **One decision.** `decideUnavailable` in `web/src/lib/ai/jobs/offline.ts` answers every
  start, from every origin (a person's, an action's Start, a loop's step), for every
  reason (offline, a full computer, a busy folder). It returns `wait`, `fallback` or
  `skip`. `web/src/lib/local-agent/computer-rule.ts` reads the person's saved rule and
  acts on the answer. The chat and Code tab start (`local-agent-tools.ts`,
  `code-start.ts`) and the action and loop start (`unattended.ts`) call it in place of
  the three fixed rules.
- **Today's rules are the defaults.** With nothing saved, coding behaves exactly as
  before:
  - a person's start waits 6 hours, then expires;
  - an action's Start is refused and a loop's step is skipped while the computer is
    offline;
  - a full computer or a busy folder refuses or skips.

  The catalog holds these as `rule` plus `originRules`. `offline.test.ts` ("today's three
  rules, unchanged when nothing is saved") and the existing unattended and chat tests
  prove it.
- **The computer coming back.** The heartbeat sends `device/online` once per
  offline-to-online change (`web/src/lib/local-agent/presence.ts`). The beat that ends an
  offline spell wins a conditional write on `last_seen_at`, so two beats at once send one
  event. A beat while online costs nothing more.
- **Waiting.** Each wait is an `ai_job_wait` row plus the Inngest function `ai-job-wait`.
  The function sleeps in `step.waitForEvent('device/online')` for that person's computer
  until the wait ends. Run now or Cancel stops it through `cancelOn`. Nothing polls and
  there is no cron.
- **Migration 732.** It adds the `ai_job_wait` table: each person reads only their own
  rows, and only the service role writes. It also adds `agent_run.fell_back_from`. The
  code tolerates both being missing.
- **Fallbacks are recorded.** A run that fell back carries `fell_back_from`, and so do its
  usage rows, through `LogUsageParams.ledger.fellBackFrom`. Activity marks it "Fell back
  from your computer".
- **The page.**
  - The Jobs tab shows the rule under the coding row only. The row stays locked for its
    model. Before migration 729 the rule shows as words with no control, and a save is
    the usual 503.
  - Activity gains "Waiting for a computer": what waits, on which computer, since when,
    until when, and what happens then. Each row has "Run now on our models" (only when a
    cloud environment can take it) and "Cancel".

### Where the code changed the plan

- **A coding fallback is only ever offered.** Moving code to a cloud sandbox needs the
  person's yes (`fallbackNeedsYes`). A saved "use our models" (now or after a wait)
  therefore ends the computer job and says in its chat that the cloud can run it. The page
  words it as "offer our models". Run now is that yes: it starts one cloud coding run in
  the project and environment linked to the folder (`cloudFallbackFor`). With none linked,
  Run now is hidden and the route answers 409 `NO_FALLBACK`.
- **Nothing waits on a full computer or a busy folder.** Neither sends an event when it
  frees up, so a saved wait applies its "then" at once. With nothing saved, both skip.
- **A saved rule applies to every origin.** With one saved, an action's Start or a loop's
  step can wait too: it queues for the rule's wait and is listed. Unsaved, each origin
  keeps its own default.
- **The rule is kept on the job's `ai_job_setting` row.** For coding the row holds the
  rule alone (engine `ours`, the rest empty). Resetting the rule deletes the row, which is
  right while coding has no other setting. A job with both a model and a rule (phases 4
  and 5) needs a reset that clears only the rule.
- **The table names what waits, not only the job.** It has `subject_kind` and
  `subject_id`, unique together, with one kind today: `local_agent_session`. It also holds
  `then_action`, `label`, `reason` and `resolved_at`, and cascades from the device.
- **The queued session's life follows a saved wait.** It lasts the wait plus 5 minutes,
  with a cap of 24 hours and 15 minutes. Today's 6 hours (person) and 15 minutes (loop)
  are unchanged.
- **Notifications go through the existing report path.** When a wait ends, the job's
  turn fails with the reason, in its own chat. A Run now cloud run reports like any coding
  run. No new channel was added, and Activity lists what waits.

### Not verified

- A real Inngest run:
  - the `waitForEvent` match on `userId` and `deviceId`;
  - `cancelOn` from Run now and Cancel;
  - the timeout at the wait's end.

  Tests cover these with a step mock only.
- A real computer going offline and coming back, and how often the heartbeat sends
  `device/online` in production.
- Migration 732 on the server's Postgres. It ran on PGlite only, applied twice.
- The page in the running app. It was checked in the screenshot harness only.
- A Run now that starts a real cloud coding run.

## Built in phase 4

A background job can now think on a model on one of the person's computers. The job stays
on our server: its agent loop, its tools and its data. Only its model calls go to the
computer, one at a time, and come back whole.

- **The engine.** `local` is in `ENABLED_ENGINES`. The jobs that take it are the ones
  section 1 marks: the Dreamer, helpers and work runs, briefings, memory, notes from
  recordings, drafts. Never the main agent, meetings, quick asks, skills, coding or the
  reviewers. A setting names a computer (`deviceId`); its model is a label only, since the
  computer runs its own confirmed choice.
- **The adapter.** `agents/*/lib/local-model.ts`, one file copied byte for byte into
  `utility` and `work-agent` (drift test in `agents/utility/lib/__tests__/`). It is an
  OpenAI-compatible model (`createOpenAI`) pointed at the app's internal route
  `/api/internal/local-model/v1/chat/completions`, with the agent's existing internal
  secret and run token on its own fetch. No new secret and no new setting. The tripwire's
  allow-list gained these two files the way it already allows the ChatGPT plan model.
- **The transport: a queue, not a stream.** The route cleans the request
  (`src/lib/local-agent/local-model-wire.ts`: text messages, function tools, sampling
  settings; nothing else), writes it as a `local_model_call` row (migration 733) and
  rings the person's doorbell (`model_call`). The computer's relay sees it in its pending
  list, claims it once, hands it to Rust (`local_models_call`), and posts the answer. The
  route reads it, clears the row's request and answer, checks the answer
  (`checkChatReply`: one message, tool calls only to tools that were offered, JSON object
  arguments), logs its usage, and answers the agent, as a stream when the agent asked
  for one. The relay's channel is request and answer, the jobs are not waiting on a
  person, and an untrusted answer is easier to check whole.
- **Limits.** A request of at most 4 MiB (about 100K tokens fit), an answer of at most
  1 MiB, both enforced by the route, the table and the desktop. A call nobody picks up in
  45 seconds, or not answered in 5 minutes, or whose computer stops checking in, ends at
  once with a plain reason. The route answers 424 (computer unavailable), 502 (answer
  malformed) or 413 (too large): none is a status the AI SDK retries. A one-shot has ONE
  deadline (`utilityCallClock`, C7): the caller's own limit when it gives one (never
  stretched), the local call and its fallback inside it; the token carries `until`, and
  the queued call expires then even if the caller's abort never arrives. The token counts
  a computer reports are clamped (S8).
- **When the computer isn't there.** Phase 3's `decideUnavailable` decides
  (`src/lib/ai/jobs/local-route.ts`). A work run waits in the `ai_job_wait` table
  (subject `agent_run`) while it holds no slot, and is dispatched again when the computer
  comes back. A one-shot never waits: its caller is waiting. A fallback runs on our models
  and is recorded `fell_back_from: 'local'`. Before every step the work agent asks the
  route whether the computer is still there (`/ready`): if not, the rest of the run falls
  back or fails with the sentence; it never hangs holding a slot.
- **Safety.**
  - Only the person's own computer, with an app that says `localModelCalls` and a model
    picked there on a model server ON THE COMPUTER ITSELF (`readLocalComputers`,
    `chosenServerOnThisComputer`; the save refuses anything else with
    `DEVICE_NOT_READY`, the route with a 424 sentence, and the desktop refuses the call).
    A server elsewhere on its network is for the agent on that computer only; the
    Engines card labels it "On your network: for the agent on this computer only". Only the person's own runs: a teammate's run or a flow's stays
    on its own model. The workspace-wide jobs (knowledge, document reading) are locked.
  - Risky tool calls are held: a work run on a computer's model goes through the
    reviewer with `mustEnforce` and an always-hold, so a risky call never runs without the
    person (`work-run/tool/route.ts`, `route.local-model.test.ts`).
  - The desktop sends the call to the confirmed server and model only
    (`desktop/src-tauri/src/local_agent/model_calls.rs`): a request naming another model
    or any address is refused, only allowed fields pass, the POST carries
    `content-type` alone, with no proxy and no redirect, one call at a time.
- **What a call records.** One usage row per call: engine `local`, place `device`, the
  device id, payer `local`, the tokens, no cost. Activity shows them as "Your computer".
- **The page.** The Jobs tab offers "A local model on <computer>" for each capable
  computer; set to one, the row shows the model and the computer, the rule control, and
  one sentence: a smaller model on your computer may do this less well than ours, and
  there it has Native Intelligence's tools only: it can't send, share or post anything,
  or reach the web (S2: `off-server-tools.ts` withholds `web_fetch`, `web_search`, the
  board's status changes and Google's URL inspection; the wire never offers them and
  refuses an answer that calls one). A computer's card on the Engines tab lists the jobs thinking on its model. With
  no capable computer, nothing about it shows.
- **Live try.** `web/scripts/local-model-live-try.ts` drives one call, shaped as the
  agent posts it, through the route's wire code and the desktop's answering code. Its
  default runs against a fake loopback server; `--real ollama:<model>` uses the model on
  the computer.

### Not verified

- A real call: a real agent on a real model on a real computer through production's
  relay. The live try runs the fake variant only.
- Migration 733 on the server's Postgres. It ran on PGlite only, applied twice.
- How a small local model handles the agents' real prompts and tools.
- Windows: the local agent is off there by design (no capability advertised); nothing of
  phase 4 was run on Windows.
- The page in the running app. It was checked in the screenshot harness only.

## Built in phase 5

Background jobs on the person's own Claude Code, on their own computer. The job's TASK is
handed over; no model call is proxied, no login is seen or stored, and our server never
sends anything through a person's plan token.

**Which jobs.** The Dreamer and helpers (work runs: `OWN_AGENT_ENGINE_JOBS`). Not briefings
(its look-ahead is a one-shot), drafts, memory, chat, meetings, calls, reviewers or
workspace-wide jobs. `ENABLED_ENGINES` gains `claude_code` only.

**The restricted mode** (`web/agents/local-agent/workers`, `LOCAL_AGENT_RESTRICTED=1`):
- Claude Code starts with `--permission-mode dontAsk --tools "" --allowedTools mcp__ni__*
  --disallowedTools <every built-in> --disable-slash-commands --max-turns 100
  --strict-mcp-config` and only our
  MCP server `ni`, whose manager tools are `report` and `finish {summary}`.
- Checked while it runs: each turn's `init` line must list only `mcp__ni__*` and
  `EndConversation` (which can't be removed while any tool remains, and only ends the session),
  and only the `ni` server. Any other `tool_use` stops the job. A `can_use_tool` for anything
  but ours is denied.
- The fence: outbound 443 (the vendor's API; Seatbelt can't filter by host) and the MCP port
  on this computer only; no listening, no UDP, no other local port. The folder is an empty
  scratch folder per job, read-only.
- **Codex, from desktop 0.2.123.** Until then Codex was not offered: its `apply_patch` tool
  could not be turned off. The adapter now starts it restricted (its own features switched
  off, a read-only sandbox, every item checked; see "Built: Codex for background jobs"). On
  an older app the page says: "Update the Native Intelligence app on <computer> to use Codex
  for these jobs."

**The computer's own yes** (`desktop/src-tauri`): one per (agent, background jobs), asked by
a native confirm ("Don't allow" is the default) when the page asks
(`local_agent_background_request`), kept in model.json `backgroundAgents`, and taken back from
the page, the tray's "Let Claude Code Run Background Jobs" item, or by turning the agent off
in the tray. A background start without it is refused (`BACKGROUND_NOT_ALLOWED:`) and never
asks at run time. The status says `backgroundJobs` (older apps are never offered) and
`backgroundAgents`.

**The hand-over** (`src/lib/agent-run/own-agent-run.ts`): at dispatch, a run whose job is set to
Claude Code on a ready computer (online, the capability, the agent offered, its yes, fewer
than 2 background jobs, decided atomically by 734's trigger under a per-computer lock, S5)
becomes a `background` session (migration 734: no folder, no
conversation; `createBackgroundSession`, the one start nobody clicks, guarded by
`person-agent.test.ts`). Otherwise phase 3's rule: wait, fall back to our models
(`fell_back_from='claude_code'`) or skip. The session's tools are the run's own ceiling
(less eve-only tools and the off-server withheld ones, S2) plus `get_job_brief` (its whole
system prompt and task); every call runs through the work run's own tool execution with the
risky-call reviewer enforcing and always holding, and stops on the kill switch or a paused
workspace. A work run's bounds apply: at most 200 tool calls per job and the worker write
budget (`background-tools.ts`), 100 agentic turns per launch (`--max-turns`), and a work
run's 90 minutes of wall time from the session's start (the reaper). `finish` settles the run through
`settleWorkRun` (lifted from the outcome route), so the Dreamer reaches its home turn and a
helper its report exactly as on eve. A sign-in, plan or rate limit mid-run falls back once
when the rule falls back, else fails; never a retry loop. One usage row per session: zero
cost, engine `claude_code`, place `device`, payer `own_agent`. Activity says "Your Claude Code
on <computer>".

**The page.** Jobs: "Your Claude Code on <computer>" in the picker of the Dreamer and helpers,
the agent's own models and efforts, the rule, and one sentence: it runs with your Claude
subscription, with Native Intelligence's tools only: it can't send, share or post anything,
or reach the web.
Resetting the engine (`?part=engine`) and the rule (`?part=rule`) are separate, one button
each. Engines: per computer and coding agent, "Background jobs: On/Off" with Ask and Turn off;
Codex's sentence; a Windows card says coding agents run on macOS only, and offers no background job.

### Not verified
- A real run on a real Claude subscription, above all: that a real Claude Code's `init` line
  lists only our tools under these flags (if it lists more, the job stops: fails safe), the
  claim, the MCP calls, `finish` settling the run.
- The native confirm and the tray item on screen (tested behind the confirm seam).
- Migration 734 on the server's Postgres (PGlite only, applied twice).
- No token counts: the worker reports none, so usage rows carry zero tokens.
- The mid-run failover's reading of the agent's error text is a heuristic.

### Found in earlier phases
- `usageProviderLabel` (phase 4) threw on a missing model id; fixed.
- The run reaper failed a `queued` run older than 90 minutes, including one parked on a longer
  wait (a 6-hour wait): fixed after the review (C1, below).
- `run-waits.ts` stamped `fell_back_from='local'` for every engine's fallback: fixed after the
  review (C13: the wait stores the engine the job was set to, and the stamp reads it).
- A rule change on the page sent only the rule, so a PUT dropped the job's computer engine;
  fixed (the rule PUT carries the engine part).

## Fixed after the review (2026-12-06)

Each item has a test beside its code. Migrations 729–734 were edited in place (unapplied
everywhere); their PGlite tests pass.

- **A job's model is on the computer itself (S1).** The desktop answers a server job's call
  only with a model on a server on the computer; the server and the page don't offer a
  computer whose picked model is on its network, and say why in one sentence.
- **Nothing a local or own-agent job does leaves the workspace unheld (S2).** See phase 4's
  page sentence and phase 5's tools; the web-research one-shots can't be routed to a local
  model (`buildUtilitySpec` refuses an `agent` kind on one).
- **The computer's confirms (S3, S4).** The confirm comes first and a server is probed only
  after the yes; one confirm at a time; "Not now" is the default button. The text says
  plainly what a yes sends: what the agent and any background job set to that model work
  with, which can include mail, contacts and notes.
- **The two-background-jobs limit is atomic (S5):** 734's trigger counts and refuses
  (`OWN_AGENT_FULL`) under a per-person-and-computer lock; the hand-over treats it as a full
  computer.
- **Every new mutating route refuses a cross-site request (S6).**
- **A computer's model call keeps no data past its use (S7):** request and answer cleared on
  every end and on expiry, and swept by the reaper's cron (`sweepLocalCalls`).
- **The reaper (C1):** a run with a wait is measured from the wait's end; a run handed to a
  computer is judged by its session (and gets a work run's 90 minutes from the session's
  start); dead waits and sessions are still reaped; the chat-launch recovery skips a run
  that waits.
- **A PUT changes only the parts it names (C2),** and the server clears a rule that no longer
  applies.
- **Waits (C3, C4, C5, C13):** the sleep is cut into 10-minute pieces with a check after each,
  and the computer is checked once more before the rule's outcome (no lost wake-up);
  Run now sends before the wait reads ran; a cancelled or reaped job's wait reads
  `cancelled` with why; a duplicate start returns the existing wait; the wait stores the
  engine the job was set to.
- **An own-agent session's end (C6):** every ending without a result that the computer
  caused applies the person's rule, and an interrupted session is ended so it frees its
  place.
- **One deadline for a local one-shot (C7)** (phase 4's limits).
- **"Off our models" is read from the run row (C8);** a failed read changes nothing.
- **The hand-over (C10):** check first, ring last; a failure after the session is made ends
  it.
- **Windows (C11):** the Rust status advertises no local model or background capability off
  macOS, and the page offers none of it there (section 3's Windows line).
- **With no `worker` in the body a start uses our agent (C12);** the saved agent is only the
  pickers' default.
- **Tests (T1, T2):** the plan-models scan in both `local-model.ts` copies; the migration-338
  test reads `work-run-tool-call.ts`.
- **`firstStepCacheRule` is unchanged;** its comment states the break-even (about 78% of the
  affected scheduled turns must be a single call) and that the mix is to be measured from
  usage rows after roll-out.

## Built: the main agent on your Claude Code

The main agent's turns can be answered by the person's own Claude Code on their own
computer, chosen per job: `main_messages` (their own messages from Slack, by text and in team
chat) and `main_scheduled` (the turns it takes on its own in the home thread: check-ins, the
digest, the Dreamer's and helpers' reports, relays). The TURN is handed over, as in phase 5:
our server calls no model there, never sees the sign-in and sends nothing through the
person's plan. The computer's side is phase 5's, unchanged (restricted Claude Code, only the
MCP server `ni`, `report` and `finish {summary}`, the fixed "call get_job_brief first"
instructions): no desktop release. **No migration:** the session is 734's `background` row
with no run, and the turn it answers (the newest, when it answers many) is in its key.

**The session's subject** (`src/lib/local-agent/chat-turn-key.ts`, `store.ts
createChatTurnSession`): `own-agent-turn:<m|s>:<conversation>:<home_turn row>`, no folder,
no conversation, no run, `started_by` the person (their message) or the agent (a scheduled
turn), the person's words kept for the reviewer, a 5-minute queue. `authorizeMacBody` serves
it to the two tool routes as a `chat_turn` (a run's job stays a `work_run`); every other door
refuses it, as any background job. `person-agent.test.ts` holds its one caller.

**Its tools** (`background-tools.ts`, the tool routes): `get_job_brief` first (the main
agent's own system prompt for the turn, the conversation so far, the new message and how to
answer: the finish summary IS the reply, at most 8,000 characters; a scheduled turn may
finish with `[quiet]`), then the main chat's ceiling for its class on a coding agent, less
the tools withheld off our servers (at most 64, then search/call). Each call: the turn must
still wait for it (else 409 and the session stops), the kill switch and a paused workspace,
200 calls per turn, then the Mac body's worker path (the write budget, the blocking reviewer
on the person's stored words, every risky call held as their card in the home thread; a
scheduled turn is unattended, so an outward call gets `NEEDS_PERSON`).

**The wait** (`src/lib/chat/own-agent-turn.ts`, run by `src/lib/inngest/{home-turn,
slack-turn,text-turn,team-chat-turn}.ts` between the claim and the send):
- `own-agent-start`: the job on Claude Code and the computer ready (online, `backgroundJobs`,
  Claude Code offered and allowed, fewer than 2 background jobs) → the session, then the ring.
  Not ready: the person's messages run on our models at once; a scheduled turn follows its
  rule, `skip` skips it (the row fails unsent, so what it carried waits for the next turn),
  a wait runs on our models now (a waiting turn would hold the thread's lease).
- `own-agent-check-n` / `own-agent-wait-n`: woken by the session's end
  (`local-agent/own-agent-turn.settled`) or every 15 s, at most 48 times; the row's lease
  is touched at every look. **Claim deadline 45 s**: not taken by then, the session is
  cancelled where it stands and the turn runs on our models. **Ceiling 10 minutes**: the
  computer is asked to stop; its end is the answer.
- the send step: the session's finish becomes the read result, and the SAME finish path
  writes it (`home-turn:<row>`, its source line "<label> · Claude Code on <computer>";
  a channel turn posts it back). Metadata: `answered_by`, `answered_engine`,
  `own_agent_session`, `answered_model`; a turn that fell back carries `fell_back_from` and
  `fell_back_reason`.

**No fall-back once it started.** A session that ended without a finish after its computer
took it may already have changed something, and no durable "it wrote" marker exists without
a migration, so the rule is stricter than "after a write": once claimed, the reply tells the
person what happened and that nothing was run again on our models.

An answer stands whatever became of the session right behind it (a stop, the app quitting).
A turn that failed before it called any tool but the brief's (it isn't signed in, say) says
nothing was done, instead of warning that something may have been.

**Its end** (`settleActionRunStatus` → `settleOwnAgentChatTurn`): one usage row per turn once
the computer took it (zero cost, feature `ai_chat`, engine `claude_code`, place `device`,
payer `own_agent`, the turn's job), the turn woken, and the agent ended, unless the
conversation goes on in it (next).

**One session per conversation** (reason `app_message` only; `store.ts`
`continueChatTurnSession`, `own-agent-turn.ts` `continueOpenSession`). A session that
answered a message typed in the app stays open, and the next message goes into it as its next
turn, so a conversation is one Claude Code session, not one per message. Each message used to
start its own: a launch, `get_job_brief`, `finish` and a closing line are three requests to
the model, and the computer announced a new job every time (at most 20 an hour).
- **Which session:** same conversation, computer, agent, model and effort; answered within the
  last hour, at most 4 hours old and 30 messages long; its last reply is in the thread.
  Otherwise that one is ended and the turn gets a new session, as every other reason's does.
- **The move:** the row takes the new turn's key, request and words in one conditional write,
  then the message is queued and the computer rung. The row goes first because the tool
  routes read the turn from it. `waiting` with no signal is a session that hasn't answered
  yet; every turn that ends leaves a signal (`device.ts applyDerived`).
- **What it is told** (`own-agent-turn-brief.ts followUpText`): the message, the time, and
  whatever else was said in the thread since its last answer. It answers with its last
  message, with no `finish`: one request instead of three, plus any tools it uses. Idle for nine minutes or more (the
  app parks a job at ten and resumes it), it is asked for a `finish`, since a resumed process
  asks for one anyway.
- **Not taken:** a message the computer refuses, or doesn't take within 25 s, is taken back
  and the turn starts over once in a new session. Nothing of it ran.
- **The two places on a computer:** an open session that only waits is not counted as a
  background job, and is ended when another job needs its place. It is reaped 75 minutes
  after its last answer.
- **In the chat**, "Claude Code on <computer>" is drawn when who answers changes, not above
  every reply (`message-time.ts withDayLines`).

Timed with the real Claude Code CLI (2.1.358, Linux) on this adapter against a stand-in model
that takes a fixed time per request: three requests plus about 0.3 s for a new session, one
plus 0.02 s for an open one, two plus about 0.2 s for a parked one. Not timed: the computer's
own launch (the fence, the login), and the server's steps around the turn.

**eve continuity.** After Claude Code's answer is written, the thread's eve session is
released (only while the row still names the one the turn was planned on). The next server
turn makes a fresh session primed with the stored thread, the answer included; an open window
whose mint no longer names its handle's session drops it and re-mints with the history
primer (`conversationLeftHandle`, home thread only). Tested: `home-turn-server.test.ts`
"continuity", `eve-chat-transport-conversation-left.test.ts`.

**What the agent can't do on Claude Code:** the tools withheld off our servers (`web_fetch`,
`web_search`, `update_action`, `complete_action`, `create_actions_batch`,
`get_url_inspection`), every tool the Mac body never gets (`MAC_EXCLUDED_TOOLS`: relays,
helpers, local agents, the browser and screen tools, cards, live-meeting tools), the
attended-only tools on a scheduled turn, and eve's own pickers (`ask_user`) and attachments.

**The person's messages typed in the app's chat** (migration **735**, reason `app_message`).
Only their own home thread, on their own token (no teammate, guest, focus, persona, skill,
surface, server or relay), plain text with no file, reply or reaction, and no eve turn still
running in the window. The window never streams Claude Code: the message becomes a home turn,
and the reply arrives as the turn's `home-turn:<row>` message through the chat's live
conversation (`use-live-conversation.ts`, held while useChat is busy, merged by id).
- **The mint** (`api/account/chat/eve-session`, `ownAgentTakesAppMessages`): `handOver: true`
  only on a home mint with nothing focused, with `main_messages` set to Claude Code
  (`readConversationJobSetting`, the caller's client) and the computer ready now (the same
  readiness the turn's start checks, on the service client). Never throws: a failed read is no.
- **The transport** (`eve-chat-transport.ts startSend` → `hand-over-stream.ts`): POSTs
  `{ messageId, parts }` to `api/account/chat/hand-over` instead of an eve turn; emits nothing
  (useChat stays `submitted`, the thinking state); polls `GET ?messageId=` every second; closes on
  `answered` or `quiet`, errors with "Your agent couldn't answer this one. Send it again to
  retry." on `failed`, a refused POST (the route's words), 6 failed reads in a row or 30
  minutes. Stop POSTs `hand-over/stop` and closes. The window writes nothing itself.
- **The route** (`app-message-hand-over.ts handOverAppMessage`): requireWorkspace, the run
  token (its user, `handOverClaimsOk`), the home thread, the job on Claude Code, then
  `persistEveTurn` (the browser's own write: role user, `onSend`, panel titles) with
  `metadata.handed_over = true`; a row the autosave wrote first gets the mark; an assistant row
  under the id is 409 `MESSAGE_CONFLICT`. Then the event `home/app-message-turn.requested`, id
  `app-message:<conversation>:<message>` (Inngest drops a repeat). Refusals: 409
  `NOT_MAIN_AGENT`, 409 `NOT_CLAUDE_CODE`, 400 `NOT_TEXT` / `EMPTY`.
- **The turn** (`src/lib/inngest/app-message-turn.ts`): no debounce, concurrency 1 per
  conversation, the thread's lease (waits 30 × 20 s; still busy: a skipped row `busy`, which the
  chat reads as failed). The plan carries every handed-over user row no earlier app_message row
  carried (`text_message_ids`), so two messages sent while the first waits become one turn, and a
  retried event finds nothing new. Then own-agent-start / the waits / the send, as above (job
  `main_messages`; not ready → our models at once, the reply marked `fell_back_from`). The words
  ride no step output (redacted plan, hydrated in the step, finished in the step). The turn's
  body: `[YOUR MESSAGE · <tag>] The person wrote to you in the app's chat:` and the words; on
  Claude Code the brief's `message`. Token principal `home_turn` / reason `app_message`, in
  HOME_TURN_ACTING_REASONS: writes inside Native Intelligence run, outward calls are held as
  cards. The reply never routes to a text or banner (`ROUTED_HOME_TURN_REASONS` leaves it out):
  it was asked in the chat.
- **Stop** (`stopAppMessageTurn`): before a row exists, a skipped row (`error 'stopped'`)
  carries the message, so the turn finds nothing new; while Claude Code works on it, its session
  is asked to stop and its end is the reply. A turn that fell back to our models is not stopped
  (its reply still arrives).
- **A second message** while the first is pending is queued by the chat (there is no eve turn
  to steer) and goes out as its own hand-over after; the server runs it behind the first.
- `agent_ask`, `agent_answer` and `guest_ask` are NOT wired: `ownAgentTurnJob` returns null
  for them (and for any guest's turn): another person's words never drive the owner's Claude
  Code, and are answered by the owner's agent on our models.

**The gate: the in-app hand-over switches on by itself once 735 is applied; nothing else
waits for it.** 735 widens `home_turn_reason_check` with `app_message` and adds the marker
`public.home_turn_takes_app_message()` (`select true`, executable by `service_role` only).
`appMessageTurnsReady` (`src/lib/chat/app-message-ready.ts`) calls it through rpc, keeps a
yes for the life of the process and a no or an error for 60 s, and is asked only after the
cheaper checks say the job is on Claude Code (an ordinary mint never pays for it). Until it
answers yes: the mint says no `handOver`, so the message runs on our models through the
ordinary eve turn (`rebuildChatSpec` records it as a fallback from claude_code, the reply and
the usage row); the hand-over POST is refused with 409 `APP_MESSAGE_TURNS_OFF` before anything
is written; Stop does nothing. Slack, texts, team chat and the scheduled turns use reasons the
check already takes and never ask the marker (tested with it saying no).

Values written into constrained columns, checked against the migrations: `home_turn.reason`
`app_message` (the 333 → 720 check; widened by 735, and every row with it sits behind the gate:
the turn's row, its `busy` skip row, the stop row); `status` `skipped` (333's check allows it);
`error` `busy` / `stopped` (only `home_turn_error_length`, at most 1,000 characters);
`dedupe_key` `app_message:<40 hex>:stopped` (60 characters, the limit is 200);
`text_message_ids` at most 10 per turn (`CHANNEL_TURN_MAX_MESSAGES`; 413's cap is 20);
`chat_messages.ui_message.metadata.handed_over` (jsonb, no check). `HomeTurnSkip` is a type
only: the skip reason lands in `error`.

### Not verified
- A real turn on a real Claude Code and subscription: the claim within 45 s, the brief, the
  calls, the finish written as the reply.
- The in-app path end to end in a browser: the thinking state while it waits, the reply
  arriving through the live conversation and the stream closing, Stop, a second message
  queued behind the first, a reload while one waits (the waiting state is not restored; the
  reply still lands).
- An open app window re-attaching after a release (pure check tested, not the live window).
- Inngest's `waitForEvent` `if` expression and the event-id dedupe on the real Inngest server
  (tested with fakes).
- A handed-over message keeps only its text: mention chips and other metadata the chat's own
  save adds are not on the handed row unless the autosave wrote it first.
- The deploy-reload guard does not know a hand-over is pending (a roll-out reload drops the
  waiting state; the reply still lands).
- Turns that carry a yes on a card (`approval`) and calls stay on our models.
- The usage row of a turn that fell back: `rebuildChatSpec` stamps `fellBack` for a
  `main_messages` spec on Claude Code and the meter carries it to the ledger
  (`fellBackFrom`), but only once `keys.ts` maps `app_message`; not run against a real agent.

## Built: conversations on a local model

The main agent's turns (`main_messages`, `main_scheduled`) and the replies it gives when it
attends a meeting (`meetings`, `meeting_reply`) can run on the model on the person's own
computer. Unlike Claude Code above, the TURN stays ours: the chat agent runs it on eve as
always, and only its model steps go to the computer, through the local-model adapter
(`agents/chat-agent/lib/local-model.ts`, byte-identical to the utility's and the work
agent's) → `/api/internal/local-model/v1/chat/completions` → the `local_model_call` queue →
the desktop app. **No migration, no desktop change:** the queue's `utility` subject carries a
chat call (733 allows only `agent_run` and `utility`), its conversation on the usage row.

**Who may call** (`local-model-caller.ts`, family `chat`): the chat agent's own secret and run
token, re-derived on every call. Only the person's own turns (`localConversationJob` in
`src/lib/ai/jobs/local-route.ts`): never a teammate's chat, a guest, a relay, a device ask, a
phone call or the idle compaction. The conversation must still be bound to the token, the
person a member, the person's CURRENT setting for the turn's job a computer, and that job
allowed on one; the computer is the setting's, never the request's. A call waits at most
4 minutes for the computer (`CHAT_LOCAL_CALL_MS`). `/ready` answers the chat family
`local` or `ours`, never a refusal: a conversation is always answered.

**Where a turn runs** (`chat-run-rebuild.ts localConversationTurn`, spec fields `jobEngine`,
`computerModel`, `fellBack`): on the person's ChatGPT plan, the plan; set to the computer and
the computer ready, the computer (the spec's model is still the job's default on ours: what a
step runs on if the computer goes mid-turn). Otherwise our models, recorded as a fallback with
the reason: the computer gone or without a model (by its rule; `skip` and `wait` cannot apply
to a message the person is waiting on, nor to a scheduled turn that already started), a
message with a file or picture (the computer's model is sent text only), a chat during a live
meeting. A Claude Code setting that reaches the chat is a fallback too (the hand-over above
happens before the chat runs), so the usage row of a turn that fell back from Claude Code now
says so. Each step asks `/ready` first (`agents/chat-agent/lib/chat-model.ts localChatStep`);
a computer that went away clears the turn's state and the rest runs on ours, recorded as
"your computer wasn't there when this turn needed it".

**Fitting 32K** (measured: `src/lib/chat/__tests__/chat-run-rebuild-local-model.test.ts`,
characters / 4, every section at its worst): prompt 6,022 tokens (stable sections capped at
16,000 characters in all, per-turn context at 8,000), the 10 starting tools 5,242: 11,264 of
the 20,000 budget. A step adds at most the three newest tools `search_tools` found
(`LOCAL_DISCOVERED_TOOLS`; the three largest the registry has are 5,697 + 4,791 + 2,197).
The local turn's first line names its own model and computer, no helper roster, no web
(`web_search`/`web_fetch` answer "not on the computer's model"), no `show` and no quick
helpers. The session is never compacted to 32K: it keeps our model's window, and the route
sends the computer a bounded VIEW of it (`local-model-wire.ts boundChatRequest`): the system
and tools whole, 4,000 tokens kept for the answer, tool results cut to 12,000 characters
(3,000 if still too big), the newest messages that fit starting at one of the person's own,
and a note saying how many earlier ones were left out. A turn whose instructions leave no
room, or whose newest message alone is too large, is refused in a sentence (413).

**What it may not do** (`off-server-tools.ts withheldOnLocalChat`, the tool route's
`local-turn.ts`): the tools withheld off our servers plus the cloud browser (`open_browser`,
`run_browser_task`) are never offered to the computer, and refused if called
(`WITHHELD_ON_LOCAL_MODEL`). Every risky call (any class `riskClassOf` gives, a chat-native
reviewed tool, any external MCP call) is held as the person's card, enforced whatever
`ACTION_REVIEW_MODE` says: in the chat they are typing in, or on a home turn in the home
thread with a ping, including what a home turn otherwise runs on its own (its own deletes, a
read-shaped app call, the person's own calendar). Whether a call's turn is on the computer is
read server-side from the person's current setting and the computer's state; the agent's
`localTurn` flag can only add holds. A failed read goes by the agent's flag (held when it says
local; failing closed would hold every person's risky calls), and a "not set to a computer" is
read once per turn per process. On such a turn `start_helper`, `answer_guest`,
`message_local_agent` and `stop_local_agent` are refused (`WITHHELD_ON_LOCAL_MODEL`), and the
quick `helpers` tool starts nothing on a turn whose job is set to the computer, on it or fallen
back from it. Never on the computer (nor handed to Claude Code): a home turn that carries
another person's words (`guest_ask`, `agent_ask`, `agent_answer`; `THIRD_PARTY_HOME_TURN_REASONS`
in `local-route.ts`). A turn handed to Claude Code is bounded by its reason exactly as on our
models (`background-tools.ts chatTurnMayCall` → `serverTurnMayCall`: the digest reads, the
check-in keeps its set); turns it never takes by design (`approval`, the third-party reasons)
are not stamped `fell_back_from`.

**Billing** (`chat-usage-meter.ts`, `agents/chat-agent/lib/turn-usage.ts`): each call on the
computer is one free usage row written by the local-model route (engine `local`, place
`device`, the computer's id, payer `local`, the job). The chat meter skips a turn wholly on
the computer, bills only our steps of a mixed one (`local_steps` in metadata) and puts
`fell_back_from` on the ledger and `fell_back_reason` in metadata for a fallback.

**Meetings.** A reply the agent gives when it attends a meeting (`meeting_reply`) waits 30 s
in all on a computer: 15 s for the computer, 15 s for our model if the computer drops it.
**The live copilot follows Meetings too (2026-12-07; it stayed on our models before).** The
owner asked for it after a Reprocess failed on our models. The live agent's three turns (a
copilot tick, a note taken on request, the pass after a meeting, which Reprocess runs again)
are signed to the computer when the Meetings setting names one that is ready
(`turn-composition.ts resolveLiveAgentModel`, `routeLocalJob` with `canWait: false`): the run
token's model is `local-model/<device>`. The agent (`agents/live-agent/agent.ts`) wraps its
model events in the same `localAwareModelEvents` the other agents use (a fourth byte-identical
`lib/local-model.ts`), asks `/ready` before each step and gets `local` or `ours`, never a
refusal: a turn of a call that is happening can't wait for a computer. Its calls are the
caller family `live` (`local-model-caller.ts`), job `meetings`, feature `live_agent`. On a
computer: web search is off, the session's own model (for a step that falls back) is Flash,
the window is the computer's reading (32K when unread), a tick and a note get three times
their deadline, and the route's wall is 13 minutes (`turn-budget.ts liveTurnBudget`,
`LOCAL_TURN_WALL_SECONDS`), inside the token's 15. An eval capture never runs on a computer, and neither does a team call's capture (its server
turns live inside a five-minute lease, and its notes are the whole call's). A local turn whose
steps ran on our models (the computer went away) is logged as ours with `fell_back_from: local`;
moving Meetings off the computer mid-turn makes the next step ours; no call outlives the
turn's token; the abandoned-capture finalizer waits 14 minutes for a pass, past the 13-minute wall.
Not proven: a real call's ticks on a computer (a tick may land after the moment it was about),
and a long meeting's after-meeting pass inside a small window.

**A long meeting is read in parts on the computer (2026-12-07).** Found the same day on
production: the after-meeting pass puts the whole transcript into its first prompt, and a
one-hour meeting (978 transcript segments) on a computer's model with a 32K window reported
exactly 32,756 input tokens on its first call (a second Reprocess of it: 32,757). The local
server had cut the prompt to its window without a word, so the instructions or part of the
meeting were gone and the notes came out wrong. The pass's own overhead without the transcript
(system prompt and tools) measured about 15–16K tokens, so a 32K window holds only about 10K
tokens of transcript. Built (`src/lib/live-agent/local-transcript-fit.ts`,
`local-batch-condense.ts`, the live-agent route): for a batch signed to a computer, the route
checks the fit with the window that came with the model (`resolveLiveAgentRoute`, the same
device read, no second one). Tokens are counted at 3 characters each; the pass may read
window − 18K (overhead) − 4K (its answer) tokens of notes, transcript and its context block.
A meeting that fits runs as before. One that doesn't is split on line boundaries into even
parts of at most half of min(window, 32K), and each part is condensed on the same computer by a
`meeting_condense` utility call (job `meetings`, feature `live_agent.condense`, pinned with the
turn's `local-model/<device>` slug), one after another, to its share of what is left after the
person's own notes (those always go in whole). The pass then reads "notes of each part", named as
such. More than 8 parts, a share under 600 tokens, a part that fails or comes back empty, the
computer going away, condensing past 6 minutes, or notes that still don't fit: the pass runs on
our model with the whole transcript, its usage row `fell_back_from: local`. Condensing comes out
of the turn's 13-minute wall. Any live turn whose first prompt is larger than the computer's
window also moves to our model before it starts. Not proven: a real long meeting on a real
computer (how long the parts take on a laptop, and whether the notes hold what the pass needs).

**The chat during a call follows Meetings (2026-12-07).** What the person types to their agent
during one of their own calls is a chat-agent turn in the capture's conversation. It used to be
refused the computer ("a chat during a live meeting runs on our models"); now where it runs is
the Meetings setting's call, not the main agent's messages': `local-route.ts localTurnJob`
(the model-call and tool sides) and `chat-run-rebuild.ts` (`callChat`) name `meetings` for such
a turn, decided server-side from the conversation (`live-turn-gate.ts isLiveCallConversation`).
A call that ended within 15 minutes still counts on the model-call side, so a turn that started
during it is not refused half-way. The turn keeps the note-taker's line (`tell_note_taker`) on
the computer's short tool list. Its model on OUR models is still the main agent's pick.

**A meeting's calls go first on the computer (2026-12-07).** Found the same day on production:
during a recorded meeting a Dreamer run on the same computer (steps of 1 to 3.5 minutes) was
answered one call at a time in the order the calls arrived, and 8 of the meeting's calls sat
behind a Dreamer call for more than 45 s and were expired as "didn’t pick up (it may be asleep,
or the app closed)" while the computer was busy. Those windows lost their live notes. Built
(`local-model-calls.ts`, `relay-core.ts`, `inngest/dreamer.ts`; no migration, no setting):
- *Order.* The device's pending list is ordered by job (`localCallPriority`, from the catalog's
  urgency): `meetings` first, then jobs someone waits on now (`main_messages`), then `soon`
  (scheduled turns, drafts, helpers, briefings), then `whenever` (the Dreamer, memory), oldest
  first within each (the 24 oldest are read, and the first 4 listed, as 4 were before). The page no longer chains calls in
  the order it first saw them: it keeps the server's latest list and, when no call is in flight,
  takes the first one, so a meeting's call listed later overtakes background calls that haven't
  started. Still one call at a time; a call in flight is never interrupted. The wire is
  unchanged (`{ id }` items): an older page answers in the new order it is told, a newer page
  answers an older server's oldest-first list in that order.
- *Background held during a meeting.* While a meeting uses the computer, the calls of every job
  that isn't `now` (`heldDuringMeeting`; a recording's own title and notes, `recording_notes`, are
  never held: they follow the meeting's pass) are left out of its list, and listed again when the
  meeting stops (`meetingHoldOn`, read only when such a call would be listed): a `meetings`
  call on that computer in the last 3 minutes, or the person's Meetings job set to that computer
  and one of their captures open and written in the last 3 minutes (a live recorder writes on
  every utterance, so this covers the minute before the first call, and a capture left open by
  a dead recorder stops holding after 3 minutes), or started in the last 10 minutes whether
  written or not (`MEETING_START_HOLD_MS`, 2026-12-08: in a real meeting nobody spoke for the
  first four minutes, the capture went unwritten, and a scheduled turn was taken 3 min 19 s in,
  before the meeting's first call). A failed read holds nothing. A Dreamer run set
  to a computer the meeting is using waits to start: it looks again every 10 minutes, and skips
  its slot (`in_meeting`) after an hour.
- *A queued call is not "not picked up".* The 45 s pick-up clock runs only while the computer is
  free to take the call. Only once 45 s have passed does the waiter read why it is still waiting
  (no extra read on an ordinary call): held for a meeting, or another of the computer's calls
  claimed inside its answer time on a computer still checking in, or one that ended lately (the
  clock then runs from that end). A call kept waiting that way gives up after 3 minutes in all
  (`LOCAL_CALL_QUEUE_MS`; a chat turn's call stops at 4, a live turn's at its lease), with the
  reason "your computer was busy with another model call" or "…with a meeting", and the job is
  told "<computer> was busy with a meeting, so this model call stopped waiting for it", never
  "asleep". A call's `expires_at` now covers that wait (3 + 5 + 1 minutes), so the sweep never
  ends a call still in line; the route's `maxDuration` is 540 s.
Not proven: nothing here ran on a real computer. Owed: a real recorded meeting on a local model
with a Dreamer run on the same computer (the meeting's calls taken first, the Dreamer's held and
then carried on), and whether a work run's step that waited its turn and then answered slowly
is cut by the agent's own fetch (Node's default five-minute wait for a response's headers)
before the route's limits.

**Two calls at once on the computer (2026-12-07).** A call in flight can't be interrupted, so
even with the order above a meeting's call that arrives while a background step is answering
waits for it. The desktop app now answers two calls at once (`CALLS_AT_ONCE` in
`model_calls.rs`, from the release after 0.2.119) and says so in its status
(`localModelCallsAtOnce`; a desktop before it says nothing and stays at one). The server's
pending list marks the calls a meeting or a person waits on (`waitedOn`: priority 0 or 1), and
the page (`takeModelCalls` in `relay-core.ts`) takes up to two, of which at most one is a call
nobody waits on: background work never holds both, so the next meeting or chat call starts at
once. Two waited-on calls run together (two chats, or a chat beside a meeting). Whether the two
are answered side by side or one waits inside the model server is that server's setting, not
ours: Ollama's `OLLAMA_NUM_PARALLEL` (chosen from memory on Apple's MLX engine when unset, 1
elsewhere) and LM Studio's "Max Concurrent Predictions" (4 by default, its llama.cpp engine
only). Ollama multiplies a model's context allocation by that number. No setting of ours.

Not proven: nothing ran on a real computer. Owed: two calls answered together on a real model
server and how much slower each is, memory with two contexts on a 32K window, and a call that
waits inside a model server that answers one at a time (it is claimed, so its five-minute
answer clock and the desktop's 290-second limit run while it waits).

### Not verified
- A real local model answering a real chat turn end to end (adapter → route → queue → desktop
  → answer streamed): every piece is tested with fakes, never together.
- A real model's behaviour inside the bounded view and the 32K window (tool choice with 10
  starting tools, the left-out note) and its speed against the 4-minute call deadline.
- The mid-turn fallback with a real computer going to sleep; a card made from a local turn's
  hold on a real home turn, and its ping.
- `eve build` for the chat agent: it could not run on the build machine (microsandbox's local
  database refused to start: migrations it applied are missing), unrelated to this change.
- A scheduled turn the rule says to skip is not stopped before it starts: the home turn's
  writer does not check yet; one that starts runs on ours and says so.

## Built: local models found for you, one per job

The owner's ask (2026-12-06): find the Ollama and LM Studio models already on the person's
Mac and offer each as its own option for each job, instead of one chosen model per computer.
Since 2026-12-07 the row is two steps (the owner's word): the first picker says where only ("A local model on
<computer>", one line per computer), and picking it saves nothing; the second picker then lists that computer's
models by their own names, and a pick there saves. What follows describes each model's line in that second picker.

Each model is "<model> on <computer>" in the job's picker, with its server (and its window,
when known) on a grey line under it, grouped by computer; past 12 options the picker has a
search box and "Show all (N)". **No migration**: the setting row already stores `model`.
**web/agents/local-agent did not change**, nor the three adapters (`agents/*/lib/local-model.ts`),
so nothing is re-vendored.

**One yes per model server.** Ollama, LM Studio and an added server on this computer each need
one confirm on the Mac before any job may send them text (`servers.rs jobs_confirm_text`:
it names the server and its address, says the job's instructions, the person's messages and
what the job reads go to it; for Ollama or LM Studio that it stays on the computer, and for
Ollama that the app may open it for a job when it isn't running; for an added server, as the
older confirm for added servers says, that its maker could not be checked and that jobs use it
only if it is on this computer). The yes is kept in `model.json` (`allowedServers`), and only
that list counts: the model chosen for the agent on this computer is NOT a yes for its server's
other models. The chosen model itself needs none: a call naming no model, or the chosen one,
goes to it exactly as in 0.2.118 (no usable check either). So a person from 0.2.118 keeps their
chosen model for jobs (the web counts it allowed: `jobModelsOf`), and any other model asks for
the server's yes first. What the app reports as `allowed` (the server list, the tray's check
marks, the Engines tab's "Jobs may use its models" and Turn off) is that list only, so Turn
off really takes the yes back. An added server on the person's network never gets one
(`ON_YOUR_NETWORK`): it stays for the agent on this computer only. The yes is taken back,
without a confirm, from the tray (Model › "Jobs may use …", a `jobs:<id>` item) and from the
Engines tab ("Turn off").

**Found on disk** (`desktop/src-tauri/src/local_agent/installed.rs`, macOS only; nothing on
Windows): the default paths checked, and how:
- Ollama: `/Applications/Ollama.app`, `~/Applications/Ollama.app`, or an `ollama` command in
  `/opt/homebrew/bin` or `/usr/local/bin`, canonicalised: a link into `Ollama.app` counts as
  the app; a command that is not the app's (Homebrew's formula) is reported but never started
  (not signed by the maker). Models: `~/.ollama/models/manifests/<registry>/<ns>/<model>/<tag>`
  (`registry.ollama.ai/library/qwen3/1.7b` is `qwen3:1.7b`), or under `OLLAMA_MODELS`;
  `-cloud` models and embedding-only names are left out. Verified on this Mac: the app, both
  links (`/opt/homebrew/bin/ollama` and `/usr/local/bin/ollama` → the app's own binary) and the
  three models on disk, read by the scan (`model_calls.rs live_detect`, ignored test) and the
  same three that the running Ollama server listed.
- LM Studio: `/Applications/LM Studio.app` or `~/Applications/LM Studio.app`. Reported as
  installed, but its models on disk are NOT offered and the app is NEVER opened for a job
  (`installed.rs can_start`): not proven (not installed on this Mac; its folder names
  `<publisher>/<model>` probably differ from the ids its server lists, and opening the app
  doesn't necessarily start its server). While its server runs, its models are listed from the
  server as before. The scan of `~/.lmstudio/models/<publisher>/<model>/` (else
  `~/.cache/lm-studio/models`) is kept, unit-tested only, for when it is proven.
- Not looked for: llama.cpp, Jan and the like (no maker-signed app to check the listener
  against, so the port's owner can't be proven).

**Started on a call.** A job's call names its model (`model` in the queued request). The
desktop sends it to an allowed server on this computer that has it running, else, for Ollama
only, if its app is installed and the model is on disk, opens the maker-signed app
(`codesign --verify` against the port's own Developer ID requirement, then `open -g -a`) and
waits at most 45 s for its server to answer with the maker's process.

**The usable-model rule on the desktop** (`model_calls.rs check_usable`, before a call to a
job's own model that isn't the chosen one): tools, not a cloud model, a context window of at
least 32,768 tokens as the call will load it (Ollama: loaded with no options, then `/api/ps`,
else the Modelfile's `num_ctx`; LM Studio: `loaded_context_length`, else for a model not
loaded yet `max_context_length`). Model information and a load only, never a generation. The
window is remembered and reported (`contextWindows`), and the picker says when a model's window
is too small (disabled, with the sentence). The chosen model is NOT checked: it is called as in
0.2.118 (an Ollama at its default ~4K context, or an LM Studio model not loaded, keeps working
as it did).

**Heartbeat cost.** The relay asks `local_models_list` once a minute; the app reuses its last
look at the servers (ports, `lsof`, `codesign`, the model folders) for 5 minutes
(`LOOK_AGAIN_AFTER`), and looks again right after a change of the model or of a server's yes,
after a model call (it may have opened Ollama), and when asked with `fresh: true`. The list
never makes the tray's Model menu appear for a person who never used it (`ServersSeen` only
refreshes a menu already there).

**The server's side.** Every call re-derives the model from the person's CURRENT setting
(`resolveJob` in the completions route): the request's model is never trusted, only the
setting's, and only when the setting is local on that very computer. A model no longer on the
computer, a server whose yes was taken back, a window under 32,768 or an app too old each
answer 424 with a sentence (`jobModelProblem`), shown in the job's row too. The chat is bounded
by the model's reported window (`localWindowTokens`: 32,000 to 131,072), not a fixed 32K. Saving
a local job with a model needs the computer to support it (`computer.perJob`) and the sentence
to be empty (400 `DEVICE_NOT_READY` otherwise). A computer with the capability whose yes for
the model's server hasn't arrived yet (the confirm is up, or the heartbeat with the answer is
on its way) is told so ("… hasn't confirmed yet: answer the question on …"), never "update the
app".

**Limit: the setting stores the model's name only.** With the same name on two servers of one
computer, the desktop's order decides which one answers (Ollama, then LM Studio, then the added
servers, among those allowed for jobs), except the chosen model's name, which goes to the
chosen server. The picker shows one option per name, on the server that will answer.

**Wire, and older apps/servers:**
- Desktop status and heartbeat: `localModelPerJob` (sent only with `localModels` and
  `localModelCalls`; capability `localModelPerJob` in `MAC_CAPABILITIES`).
- `local_models_list` servers gain `installed`, `diskModels`, `allowed`, `contextWindows`.
- `POST /api/account/local-models` takes `{deviceId, serverForJobs: {server, jobs}}`; the
  desktop request is `(ollama|lmstudio|<added url>, no model)` for a yes, `off:<id>` to take it
  back. Refused with 409 `APP_TOO_OLD` for a computer without the capability.
- The queued `local_model_call` carries `model` only for a computer with the capability.
- An older desktop never reports the capability, so it gets no per-job options, no `model` in a
  call, and keeps the one chosen model as before. An older server never sends `model`, so a new
  desktop uses its chosen model as before. `{server:'ollama'}` with no model, which used to be
  refused ("pick one of its models"), is now the server's yes for jobs.

**Note for the conversation work:** `chat-run-rebuild.ts` still gives a local turn
`computerModel: { window: LOCAL_MODEL_WINDOW_TOKENS }` (32K); the route bounds each call by the
real window, so a larger model only gets more room at the route, not in the turn's own budget.

### Not verified
- LM Studio on a real Mac (its folder layout, its `/api/v0/models/<publisher>/<model>` id, the
  start and the window read). Hence no disk models offered and no start for it: only its
  running server's own list, checked like any other per-job model.
- An `ollama` from Homebrew's formula (not the app): unit-tested only.
- The desktop app's own confirm, tray item and Engines buttons with a person clicking them: the
  confirm and the take-back are tested through the actor, the page with a harness.
- A per-job call end to end through our server's relay (route → queue → desktop → answer): the
  desktop half ran for real (`scripts/local-model-live-try.ts --real job:ollama:qwen3:1.7b`), the
  server half with fakes.
- The Windows build: `cargo check --target x86_64-pc-windows-msvc` stops in `ring`'s build
  script on this Mac (no Windows SDK); the new code is behind `cfg(target_os = "macos")` and
  checked by reading.

Released in desktop 0.2.119 (2026-12-07, macOS). Nothing on this list was tried in the released app:

- [ ] Settings › Models › Engines: each server's state (Running / Installed, not running), its models with their
      window, and "Not allowed for jobs yet" with Allow.
- [ ] Allow: one confirm on the Mac naming the server and its address; then "Jobs may use its models".
- [ ] A job's first picker lists "A local model on <this Mac>"; picked, the second lists each model with Ollama
      (and the window) under it; past 12 options, the
      search and Show all work. Pick one; the row says it runs there.
- [ ] Run that job (or Dreamer's next run): it answers from the Mac; the usage row is engine `local`.
- [ ] Quit Ollama, run it again: the app opens Ollama in the background and the job still answers.
- [ ] Take the yes back from the tray: the job's row says the server doesn't have the yes any more, and its next
      call is refused with that sentence.
- [ ] The agent on this computer still answers on its chosen model, and a job set to that model still runs with
      no yes for its server (even at Ollama's default context).
- [ ] On Windows: the app builds and runs; no local models are listed (macOS only).

## Built: one setting for every job (2026-12-07)

- "Everything", at the top of Settings › Models › Jobs (`everything-row.tsx`): the row's two steps (where, then the
  model there) applied to every job at once. Places are the ones some job's row offers, each saying how many jobs can
  run there; our models offer Auto plus every model some job can run.
- A job takes the choice only when its own row offers that place enabled (`placeOptions`, `apply-to-all.ts`); the rest
  stay as they were. Our models with a model a job can't run (not in its list, or held by the plan): Auto. Claude Code
  with a model its computer doesn't offer the job: Claude Code's default. Effort goes back to Auto everywhere.
- One request, `PUT /api/account/ai-jobs/bulk`: each item is the single save's body or an engine reset, checked and
  written by the very steps the single save uses (`src/lib/ai/jobs/save-setting.ts`, which `[key]` now calls too); a
  refused job is reported with its code and never stops the others.
- One line says what happened ("9 jobs now run on qwen3:32b on Maple Mac. 2 stay as they were, as they can't run
  there: …"; since 2026-12-28 the ones that stay are a list, each with where it runs), names refused jobs with why, and offers Undo (the saved jobs' engine parts put back). The rows update in
  place. Nothing of its own is stored: the trigger shows the choice every job shares, else "Choose where everything
  runs". Hidden when fewer than two jobs can be set (a free ChatGPT account, before migration 729).
- Not offered from it: a model whose server still needs the computer's yes (set it up on one job first), connecting
  the ChatGPT plan, and setting up a computer.

## Built: the page becomes "Model providers" (2026-12-08)

Settings › Models is now Settings › Model providers (the nav label, the page's h1 and its title), with two tabs:
Models and Activity. The Engines tab is gone: `?tab=engines`, which the ChatGPT connect flow still lands on, opens
Models. Its top is "Configured providers" (`providers-section.tsx`): one row per place that can run a job (our models,
with their cost; the ChatGPT plan when connected; each computer's local model servers that are allowed, chosen or
added by the person; each Claude Code with background jobs on), each with a Manage button that opens what the Engines
cards held (`provider-details.tsx`: the server's models, Allow / Turn off, Use our models, Disconnect, the coding
agents). An "Add provider" menu lists what can still be added: connect the ChatGPT plan, a computer's local model
server or Claude Code (both still asked on the computer, as before), a server's address, or the desktop app when
there is no computer. Below come "All jobs" (the Everything row, its long sentence behind its info button) and the
jobs, each row down to its name, one line and its pickers; where it runs, the notes about local models, Claude Code
and Auto, its rule when a computer is off, its cost and why it is locked moved into an info button beside its name
(`info-popover.tsx`, open on hover or focus, pinned by a click). Saves, resets, setups and the computer's asks are
unchanged; after one, both the providers and the jobs are read again. The server's sentences that said "the Engines
tab" now say "Configured providers".

## Built: Claude Code on a computer whose own agent is on a local model (2026-12-08)

Found the day the page went live: the owner's computer, its own agent on a local model, offered no coding agent,
so Add provider listed neither Claude Code nor Codex and gave no way to learn they exist.

- **Why the desktop offered none.** A local model keeps the computer's folders on it, and a coding agent sends
  what it reads to its maker. The desktop therefore refused every coding agent while the model was local, and
  said so by offering none.
- **What changed on the desktop.** That reason holds for a job in a folder and not for a background job, which
  is given an empty scratch folder and only our tools. So coding agents stay offered on a local model, a
  background job starts and keeps running there (the switch to a local model no longer stops it), and a job in
  a folder is still refused at its start, with the sentence it always had. The server reads no model mode for a
  coding agent, so nothing changes there. Needs a desktop release.
- **What changed on the page.** Add provider lists a coding agent the computer doesn't offer, not pickable,
  with how it gets there: install and allow it, or, when the computer's own agent is on a local model, update
  the app first (an older one offers none there). Codex says why it can't run background jobs. The job
  pickers' Claude Code line says the same. The menu's search matches the words typed in a name or description,
  no longer letter by letter.
- **Not done.** A coding job in a folder on a computer set to a local model: still refused. Relaxing it would
  let a folder yes given earlier send that folder to the agent's maker after the person picked a local model
  to keep things on the computer; that is the owner's decision.

## Built: coding agents on by default, one-click setup (2026-12-09)

The owner's decision: no per-agent tick in the menu bar. The desktop app
(0.2.122 on) offers every coding agent it finds installed, and the Coding
Agents submenu is gone.

- **Setup is one click on the page plus one yes on the computer.** Add
  provider › Claude Code asks the computer, which checks the agent is installed
  (no process), shows the one native confirm, and only after the yes checks it
  is signed in (no model turn, 30 s at most) and sends a test message (60 s at
  most). It keeps the yes only if the test answers. A no holds off asking again
  for a few minutes. Each failure comes back as one sentence the page shows as is.
- **What consent is left.** The native confirm for background jobs, and the
  native confirm before a coding agent works in a folder. A page alone can take
  a yes back; it can never add one.
- **Taking it back.** Removing the agent under Configured providers forgets its
  background yes and its folder yeses and stops its jobs. The app menu's
  Turn Off Agents on This Mac forgets every yes.
- **The page's reasons.** An agent a computer doesn't offer says one of two
  things: update the app (before 0.2.122), or it isn't installed there.
- **Not changed.** A job in a folder is
  still refused while the computer's own agent is on a local model.
- **Release.** The bundled adapter has to be vendored again from main after the
  merge (`desktop/scripts/local-agent-bundle.sh`): until then a setup stops with
  "too old to check it".
- **Not proven:** a setup against the real Claude Code, the real confirm
  window, Windows.

## Built: Codex for background jobs (2026-12-09)

The worker adapter starts Codex restricted for a background job, as it does Claude Code
(registry `backgroundJobs: true`), from desktop 0.2.123.

- **Where Codex is offered.** Wherever Claude Code is, on the same jobs (the Dreamer,
  helpers, the main agent's two jobs) and under the same conditions: the computer's app says
  `backgroundJobs`, offers Codex, and the person said yes to Codex there. One more: the app
  is at least 0.2.123 (`runsCodexBackgroundJobs`). An older or unknown version shows Codex as
  unavailable with "Update the Native Intelligence app on <computer> to use Codex for these
  jobs.", and the server refuses a Codex yes, a Codex start and a Codex claim there with the
  same sentence.
- **What a Codex job records.** Its session's worker is `codex`; its usage rows, its run's
  fall-back stamp and a chat turn's marks name the `codex` engine.
- **Not verified.** A real Codex job started from the page.

## Built: GitHub Copilot as a third own agent (2026-12-10, web side)

GitHub Copilot joins Claude Code and Codex as the person's own coding agent: engine
`copilot`, worker `copilot`, named "GitHub Copilot" ("your GitHub Copilot on <computer>").
One table holds the three agents (`CODING_AGENTS` in `web/src/lib/environments/types.ts`:
id, label, and the app version each needs), and the job catalog's
`OWN_AGENT_JOB_ENGINES` in `web/src/lib/ai/jobs/catalog.ts`. Every list of own agents
(the job picker, the Everything row, places, Engines, Add provider, the Code tab's agent
picker, usage, activity, fall-back records) reads those two.

- **Where it is offered.** Wherever Codex is, on the same jobs (the Dreamer, helpers, the
  main agent's two jobs, and the agent for coding on a computer), under the same
  conditions, from desktop app 0.2.127 (0.2.126 lists it, and stops every job at its first
  step). An older or unknown app shows it as unavailable with
  "Update the Native Intelligence app on <computer> to use GitHub Copilot for these jobs.",
  and the server refuses a GitHub Copilot yes, start and claim there with that sentence.
  The person's yes is per agent: a yes for Claude Code or Codex never counts for it.
- **The database.** Migration 737 adds `copilot` to the six lists that name engines or
  workers (`ai_job_setting` engine and device checks, `ai_usage_logs` engine and
  fall-back, `ai_job_wait` engine, `agent_run` fall-back) and to the usage trigger's
  lists. Before it is applied nothing changes, and choosing GitHub Copilot for a job is
  refused with "GitHub Copilot can be chosen for jobs once the database is updated."
  (503 `ENGINE_UNAVAILABLE`).
- **The worker is another change.** The Mac app's registry entry and its adapter come
  with the local agent's own change. The registry lists no models for GitHub Copilot, so a
  job's model is checked against what the computer reports; with no computer to ask, only
  its default model and effort can be saved.
- **Not verified.** A real GitHub Copilot job started from the page.

## Built: the person's own agents on a par with our models (2026-12-26)

The aim: the main agent works the same whichever model answers. All three own agents take one
path on the server (`own-agent-turn.ts`, `own-agent-turn-brief.ts`, `background-tools.ts`), so
what follows holds for each, and `OWN_AGENT_JOB_ENGINES` drives the tests: a new agent is run
through the same conversation, brief and spec tests by being added there.

**What it is told.** A session's brief used to be our models' stable prompt and the thread.
It now also has the standing instructions (`agents/chat-agent/instructions.md`, read at run
time), what the person told us about themselves, and `context`: the sections our models get
before a message (the clock, the Now file, the log, their environment, approvals' outcomes,
guests' notes, and what came with the message). `rebuildChatSpec`'s `ownAgent` builds it, says
which agent is answering, and names what isn't available there instead of describing our web
tools and helpers.

**What came with the message** (the record they had open, a selection, a mention, the mail they
are replying to) goes with the hand-over (`handed-context.ts`), is kept on the message's row, and
is in the brief. An open session is told again only when it changed.

**A message too long to hand over** (12,000 characters or 15,000 bytes) goes to our models. It
used to be refused, and so was its retry.

**Its tools.** What our models start with (`find`, the calendar, captures) is listed first; the
list was alphabetical after the board's, and stops at 64. `search_tools` no longer names a tool
the turn's reason would refuse. A team chat's turn keeps that surface's exclusions
(`isToolExcludedForSurface`), which only our models' turn had.

**Long tool results.** Each CLI gives its model only so much of one result. Found with the real
programs and a text of known length: Claude Code 2.1.358 puts one over 50,000 characters in a
file, Codex 0.180.0 cuts the middle out past about 12 KB, GitHub Copilot 1.0.129 puts one of
20,000 bytes or more in a file. A background job can't open the file. So Codex answered without
most of the thread, and GitHub Copilot without any of its brief. Now (`brief-parts.ts`) a brief
longer than the agent reads at once is handed over in parts. From desktop 0.2.127 the adapter
raises Claude Code's and Codex's limits for every tool, and cuts GitHub Copilot's results to
19,000 bytes with a note.

**GitHub Copilot stopped every background job at its first step**: it guesses a tool's kind from
its name, and called our `get_job_brief` a `read`, which the adapter took for its own. Ours are
now known by name whatever their kind (`copilot-acp.ts ourToolKindOk`). Needs desktop 0.2.127,
so that is the version it is offered from.

### Not on a par yet

- No live text or tool steps, and a second message waits for the first.
- Attachments, replies to one message, reactions, a persona, a skill or a focus, phone
  calls and meetings go to our models, and so does a turn whose computer is away. The chat doesn't
  say so (`fell_back_reason` is stored), and that turn doesn't get what came with the message.
- No web, status changes on actions, `remember`, `update_now`, skills, cards, helpers or browser:
  held back on purpose (`off-server-tools.ts`, the caller's class).
- A yes on a card runs its follow-up on our models.
- Our usage limit stops a turn that costs us nothing.
- Nothing is remembered from these chats overnight (the pass reads eve's sessions).

### Not verified

A real model behind any of the three, a computer's own app, and the browser.

## Built: every job that can run on your own coding agent (2026-12-28)

The owner's decision: whatever can technically run on the person's own Claude Code, Codex or
GitHub Copilot may, and choosing it under "All jobs" moves all of it. Until now only the main
agent (both jobs), the Dreamer and the helpers could. Meetings, Look-ahead and prep, Memory,
Notes from recordings and Drafts now can too: nine of the eleven jobs a person sets, the same
nine a computer's own model takes (`OWN_AGENT_ENGINE_JOBS`).

The line held to is unchanged: the unmodified program runs on the person's computer with their
own sign-in. We never see or keep that sign-in, and no model call of ours goes through their
plan. What is handed over is the task.

**One short task** (`src/lib/local-agent/own-agent-task.ts`, migration 742). A caller that waits
(a title, a draft, a memory pass, one meeting turn) writes an `own_agent_task` row and starts the
same restricted background session as every other handed-over job, its key naming the row. The
agent reads `get_job_brief`, and hands in `submit_answer`, whose input is the answer's own JSON
Schema: a wrong shape is refused with what is wrong, so it can be put right. The caller polls. The
private text is cleared when it stops waiting, and `local-agent-purge` deletes the row after a day.
Without migration 742 all of this runs on our models.

**One-shots** (`src/lib/eve/utility/own-agent-utility.ts`): `runUtilityTask` hands the kind's own
prompt and message over. Not picked up, failed or out of time: the job's "if it can't be reached"
rule. A one-shot can't wait, so a `wait` rule applies its `then` at once. "Continue writing" is
streamed on our models and arrives whole from an agent.

**Meetings** (`src/lib/live-agent/own-agent-live-turn.ts`): each copilot turn, the person's "note
this" and the pass after the meeting. The same prompt, ceiling and guards, since the tool route and
this path share `live-tool-call.ts`. A turn that wrote nothing runs on our models whatever the rule
says; one that wrote is never run a second time.

**What stays on our models**, and none of it counts as a fallback:

- Skills and flows (a run can belong to the workspace, with nobody's plan to run on) and cloud
  coding (the cloud sandbox has no sign-in of the person's).
- Inside Meetings: replying to someone in a call, chat typed during a call, and the captures of
  calls and evals. Inside Drafts: text for a web form. All are needed within seconds.
- The web-research kinds (they need our web tools) and any one-shot whose message carries a file.
- The locked jobs: quick asks, the reviewers, the workspace's own work.

**The page** names every job that stayed and where it runs, under "All jobs", and the locked ones
behind its info button. Meetings' and Drafts' rows say which parts stay on our models.

**What to expect.** An agent needs some seconds to start, so a nudge is often late: one older than
45 seconds is dropped, and an assist-only copilot's reads are refused after 25. At most two
background jobs run at once on one computer, and a third goes by the rule. The desktop app shows a
notice for each session (20 an hour at most). A long meeting uses many short sessions, all counted
against the person's plan.

### Not verified

No real agent has done any of this: the tests stand in for the computer. To see on a real one: a
draft, a memory pass, a meeting with the copilot on (how many nudges arrive in time, how many
notices show) and the pass after it. Migration 742 was run twice on PGlite, not on the server.
