# The app as containers

One image that runs the web app (`web/`) and its eight eve agents, the stack that
runs it on the server (`compose.yaml`), and a container test of the same image
(`smoke/`). Production has run here since 2026-11-11; before that the app ran on
Vercel, "the earlier host" below.

The server itself (its public Caddy in `../edge/`, the self-hosted Inngest in
`../inngest/`, Supabase in `../supabase/`, backups) is set up by
[`../README.md`](../README.md). Step 20 there is how this stack was set up and
rehearsed next to the earlier host; step 21 is the switch of the real names.

## On the server

```text
deploy/app/
├── compose.yaml      the stack: proxy, web, worker, eight agents, cron (project ni-app)
├── .env              its settings (root only, never in git; .env.example lists them)
├── deploy.sh         build the image here and roll it out; --rollback goes back
├── auto-deploy.sh    automatic deploys of main (off unless switched on), see below
├── check-settings.sh run on your own machine: checks .env before the switch
└── proxy/Caddyfile   the stack's router
```

The edge Caddy (`../edge`) is the only thing with public HTTP ports (the one other
container with public ports is LiveKit, `../livekit`, for the media of calls, which
is not HTTP). It sends every name
in `APP_HOSTS` (its `.env`) to this stack's proxy, `ni-app-proxy`, the one
container of the stack on the shared network `ni-edge`. The proxy sends
`/eve/<name>/v1/*` to that agent, `/api/inngest` and the live calls
(`/api/calls/live`, `/api/calls/meeting/status`) to the worker, and everything else
to web. The app's containers sit on their own network, `ni-app`, which has a way out
to the internet and nothing else on it.

The app calls itself through its public address: web reaches the agents at
`$NEXT_PUBLIC_APP_URL/eve/<name>/v1/*`, the agents call web back at
`$NEXT_PUBLIC_APP_URL/api/internal/*`, and both reach Supabase and Inngest at their
public names. All of that leaves the container, enters the edge Caddy on this same
server, and comes back in. It works because Docker sends a container's request for
the server's own public address to the published ports (checked: a container on its
own network got `401` from `sb.nativeintelligence.dev/auth/v1/health`).

| To | Command (from this folder) |
|---|---|
| Ship what is checked out | `git pull` as the checkout's owner, then `sudo ./deploy.sh` |
| Go back to the image before | `sudo ./deploy.sh --rollback` |
| See what the automatic deploys did, or why they hold | `sudo ./auto-deploy.sh status` ([Automatic deploys](#automatic-deploys)) |
| See what runs | `sudo docker compose ps` |
| Read a part's log | `sudo docker compose logs -f --tail 100 web` (`worker`, `cron`, `agent-chat-agent`, `proxy` …) |
| Which commit runs | `sudo docker image inspect ni-app:live -f '{{index .Config.Labels "org.opencontainers.image.revision"}}'` |
| Restart one part | `sudo docker compose restart agent-chat-agent` |
| Call one scheduled job now | `sudo docker compose exec cron node /app/deploy/app/cron/call.mjs /api/cron/<name>` |

Run git as the checkout's owner, never as root. When `git pull` says "Permission
denied", files in the checkout are owned by root (something was copied in or run as
root): find them with `sudo find . ! -user <owner>` from `/opt/native-intelligence` and
give them back. A script that opens several ssh connections in a row can fail with
exit code 255: the firewall allows about six new ones in 30 seconds, so wait a minute.
More of these under "Day to day" in [`../README.md`](../README.md#day-to-day).

Logs are Docker's own, capped at 5 files of 20 MB per container (step 6 of
`../README.md`); nothing ships them anywhere else. Errors also go to Sentry when
`NEXT_PUBLIC_SENTRY_DSN` was set when the image was built.

### deploy.sh

Builds the image from the checkout (about ten minutes the first time, less once its
layers are cached) while the running one keeps serving, keeps the running image as
`ni-app:previous`, then replaces the containers: the agents one by one (each stops
before its new one starts: eve's file store allows one process per agent, so a
reply streaming from that agent at that moment is cut), the worker and web without
a gap (a second container starts beside the first, takes requests once healthy, and
the first stops with its grace period), and the scheduler last (a job that is
running is let finish). web's old container gets 120 s. The worker's is stopped
after web, and gets up to 95 min (`WORKER_GRACE`): it runs the live calls, the
person's phone calls and the meeting agent's meetings, and it exits as soon as the
last one ends, at once when it holds none. `drain.sh` says how many it is waiting for
(`waiting for 1 live call …`, then every minute). `--now`, with any of the modes,
gives it 900 s instead, as before 11-30, which cuts a call still going then. Liam,
11-30: "go with the quick fix for meetings during deploys"
(`../../docs/plans/agent-joins-meetings.md` §9, option B). `--rollback` swaps the two images and rolls out
again, without a build. One request can still fail in a replacement: one already
sent to the old web or worker on a kept-open connection at the moment it closes.
Every image is labelled with the public address it was built for (`ni.app-url`),
and `deploy.sh` refuses to put one into service while `.env` names another: the
rehearsal's image, built for the test address, never serves production.

One deploy at a time: `deploy.sh` takes the lock `/run/ni-app-deploy.lock` (a folder only root can write to, so no other user can hold it) and
stops at once, saying so, while another deploy holds it (by hand, or the automatic
deploys below).

Merging to `main` does not deploy here. Someone runs `git pull` and `deploy.sh` on
the server, or the automatic deploys below do, when the owner has switched them on.

### Automatic deploys

`auto-deploy.sh` rolls out what is merged to `main` by itself, within minutes. It is
**off** until someone switches it on, on the server, and stays as it was across
reboots. Nothing outside the server can start it or reach it: a systemd timer on the
server runs it every two minutes, and each run asks GitHub, as the checkout's owner,
whether `main` moved (`git fetch origin main`).

**What switching it on means.** With it on, a merge to `main` runs its code on the
production server, inside the app's containers, without a person in between. The
holds below cover what reaches further: the database, the other stacks, and this
server's own deploy tooling, which runs as root. Everything else in the merge (the
app, and what `cron/` puts into its image) goes out by itself.

What is new is measured from **what serves**, not from the checkout: the commit on
the image `ni-app:running`, which `deploy.sh` tags only after a finished roll-out.
When that cannot be read (no such image, no commit on it, a commit the checkout does
not have), the run holds: roll out by hand once, and it knows again. So a checkout
someone pulled by hand is still "something to deploy", and every check below covers
everything between what serves and `origin/main`. When `origin/main` serves, the run
ends without a word.

When all is well, it moves the checkout to exactly the commit it checked (`git merge
--ff-only`, as the owner: `git pull` without a second fetch), builds (`deploy.sh
--build-only`, while the old version keeps serving), rolls out (`deploy.sh
--no-build`, as that file's header describes), and then checks that the new commit
serves: `ni-app:running` must carry it, and `/api/version`, asked through the stack's
proxy from inside its container, must answer with its first eight characters.

What it never does: touch the database, add or change a setting, roll back, or roll
out anything while a deploy runs. It holds the same lock as `deploy.sh` for its whole
run: while someone deploys by hand, a run does nothing and the status says `waiting:
a deploy is running`; while it deploys, `deploy.sh` by hand stops at once.

**Holds.** The run changes nothing, and says why in the status (and once in the
log), until a person resolves it. Any error while checking holds too; it never
counts as "nothing to hold".

| Holds when | What a person does |
|---|---|
| Between what serves and `origin/main`, a file in `web/supabase/migrations/` is added, changed, renamed or removed | Apply the migrations (below), then `sudo ./auto-deploy.sh acknowledge <commit>`, with the commit the hold names. |
| The same for `web/supabase/functions/` or `web/supabase/templates/` | These are mounted from the checkout into the Supabase stack (`../supabase/compose.override.yaml`: the `stripe-webhook` function, and the mail templates' file server): they change the moment the checkout moves, whatever happens to the build. Read the change, then `acknowledge <commit>`. |
| The same for `deploy/edge/`, `deploy/supabase/`, `deploy/inngest/`, `deploy/backup/`, `deploy/livekit/` or `recorder/` (but `recorder/test/`, `recorder/e2e/` and `recorder/README.md`) | Other stacks. Edge reads its folder (`Caddyfile`) when Caddy starts; Supabase's compose files and mounted files, and Inngest's `sync.sh`, take effect when those containers are next created or started; the backup container has its files built in, so its next `up --build`; LiveKit's (its configuration is in its compose file) its next `up -d`, and its scripts are run by a person, as root; the call recorder (`recorder/`, run by `../livekit`) once its image is built again there (`docker build -t ni-recorder:local ../../recorder`, then `up -d --no-build recorder`: step 23, R3, which also says why not `--build`). A reboot restarts the first three, so a broken file there takes its stack down at the next reboot even though the app's build is fine. Read the change, `acknowledge <commit>`, and once the checkout has moved, roll that stack out by hand (Day to day in [`../README.md`](../README.md#day-to-day)). |
| The same for the server's own deploy tooling: **everything in `deploy/app/`** except the few paths named on the right | These run as root on the server in this same run (`deploy.sh`) or the next (`auto-deploy.sh`, `check_settings.py`), set what the containers may do (`compose.yaml`, and any other file Compose reads beside it by itself, such as a `compose.override.yaml`: privileges, mounts), decide what a build may take from the checkout, where the other stacks' settings files lie (the `Dockerfile`, whose first line names the program that drives the build, and `Dockerfile.dockerignore`, which that program applies), or say where traffic goes (`proxy/` sits on the edge network). A file or folder that is new there is held too, whatever its name: the rule lists what is let through, not what is held. Read the change, then `acknowledge <commit>`. Let through, because they only ever run inside the containers with the rights `compose.yaml` gives them: `cron/`, `smoke/`, `healthcheck.mjs`, `eve-origin.mjs`, and the app itself; and `tests/`, `README.md`, and `.env.example` (next row). |
| The new `deploy/app/.env.example` names a setting `.env` has no line for (names only; no value is read out or shown) | Copy the line into `.env` (`sudo nano .env`) and fill it in where needed. The next run sees it. |
| The new commits remove `deploy/app/.env.example`, make it a link or a folder, or give it a line that is neither `NAME=value` nor a comment (`export NAME=`, an indented line: forms the reader of settings skips but Compose takes) | The settings the new commits need cannot be checked, and that is not "no new setting". Put the file right on `main`, or roll out by hand once sure. |
| The new commits add a path that exists untracked or ignored in the checkout (`deploy/app/.env` is one: the fast-forward would overwrite it) | Look at it and move it away, or roll out by hand. |
| `origin/main` is not a plain step forward from what serves or from the checkout (history was rewritten), the checkout is not on `main`, has changes of its own, or holds files its owner does not own | Look as the owner (`git status`, `git log --oneline HEAD...origin/main`) and put the checkout right by hand. The hold says which. |
| What serves cannot be told | Roll out by hand once (`git pull` as the owner, `sudo ./deploy.sh`). |
| A commit's build failed (below) | That commit only; a newer one on `main` goes ahead. |
| A roll-out was left half done, the checkout was moved during the run, or what serves went anywhere but forward (a rollback, below) | Everything, until `clear-failure`. |
| `git fetch` failed | Usually the network: the next run tries again. |

A hold names how many files wait, the first eight of each kind, and the commit;
`sudo ./auto-deploy.sh status` lists every one (`held` in the state folder).
`acknowledge <commit>` records each of them by its mode and content at that commit,
in a root-only file, and prints every one. It covers exactly those: a later change
to one of them (its content or its mode, or a file becoming a link), or another file,
is held again. It takes only a commit of `origin/main` as the last run fetched it, at
or after what serves: it does not fetch, so a newer commit than the last run saw is
never covered. An earlier commit of that range only covers less.

**Applying a held migration.** Either pull first (as the owner) and apply the file
as "Apply a database migration" under [Day to day](../README.md#day-to-day) says, or
apply it straight from the commit the hold names, without moving the checkout, from
`/opt/native-intelligence` as its owner:

```bash
git show <commit>:web/supabase/migrations/<file> | sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 --single-transaction
```

then the second step, the schema reload, as that row says. Then `sudo
./deploy/app/auto-deploy.sh acknowledge <commit>`. Both ways work: what is held is
measured from what serves, not from the checkout.

**Failures.** A run's output is in `runs/`. It tells two kinds apart by the step
that failed, because it runs the two halves of `deploy.sh` one after the other:

- **The build** (`deploy.sh --build-only`) failed, or the run stopped during it: the
  old version still serves the app, nothing was replaced. That commit is not tried
  again; a newer one on `main` is. But the checkout has moved, so files other stacks
  use from it (the held kinds above) are already the new ones: they were
  acknowledged before the run moved it.
- **The roll-out** (`deploy.sh --no-build`) failed, or the run stopped during it (a
  reboot, the service's two-hour limit), or the checkout could not be moved, or it
  was moved by someone between the checks and the build or during the build (then
  nothing was rolled out), or the new commit does not serve afterwards: it may be
  half done, so nothing is rolled out on top. Everything holds until a person has looked (`sudo docker compose ps`,
  then `sudo ./deploy.sh --no-build` or `--rollback`) and run `sudo
  ./auto-deploy.sh clear-failure`.

Each step is recorded as the failure before it starts, so a run that is killed
leaves the right kind behind. `clear-failure` forgets the record and the mark of a
rollback (below), and the acknowledgements with them unless only a build had failed;
it takes what serves now, and what served before it, as where the next run starts,
so one `clear-failure` is enough after a `--rollback`; and it says in one line what
the next run would roll out: `origin/main` as last fetched, and whether that is or
contains the commit that failed (so after a half-done roll-out it tells you the same
commit is about to go out again; switch off first if it must not). Only the run in which
a deploy fails exits non-zero; every other run exits 0 and the status file and the
pings carry the state, so that systemd does not report a failure every two minutes.

**Rollbacks.** When what serves went anywhere but forward (a `sudo ./deploy.sh
--rollback`, whoever made the roll-out before it, or an older commit rolled out by
hand), the next run holds everything, naming both commits, and drops every
acknowledgement: a newer merge does not lift it, so a rolled-back change cannot go
out again with an unrelated one. Only `clear-failure` does, and it says what would
go out next. Three things tell a run so, and the first two need no run to have seen
it happen: they hold for a deploy and a rollback made by hand between two runs, for
what was done while automatic deploys were off, and at the very first run.

- **The mark of a rollback.** `deploy.sh --rollback` leaves the file `rolled-back`
  in the state folder (once that folder exists, so from `install` on). The next run
  takes it and holds everything, whatever was rolled out by hand after the rollback.
  A mark left while automatic deploys are off waits: `status` shows it, `on` says
  so, and the first run holds on it.
- **The images.** `deploy.sh` keeps what served before the last roll-out as
  `ni-app:previous`, and `--rollback` swaps it with what serves. So the commit on
  `ni-app:previous` is what serves or an earlier one, unless the last roll-out went
  back (a rollback, or an older commit rolled out by hand). It remembers one step:
  a second roll-out by hand covers it, which is what the mark is for. When that
  image is there but carries no commit the checkout knows, a rollback cannot be
  ruled out, and that holds everything too (once: `clear-failure` settles it). When
  docker does not answer, the run holds and the next one asks again.
- **What the last run saw serving** (`seen`), which what serves now must be or come
  after.

Each is judged once; the record of the failure keeps the hold until `clear-failure`.
Rolling forward again by hand (a second `--rollback`, or a newer `deploy.sh`) does
not clear a hold a run has already recorded. Not covered: an older commit rolled
out by hand with a plain `deploy.sh` (no `--rollback`, so no mark) and then a second
roll-out by hand, all between two runs or while it is off.

| To | Command (from this folder) |
|---|---|
| Put the service and timer in place (once, and after they change) | `sudo ./auto-deploy.sh install`: enables and starts nothing |
| Switch it on | `sudo ./auto-deploy.sh on` (enables the timer and sets the switch) |
| Switch it off | `sudo ./auto-deploy.sh off`: a deploy running now finishes what it started |
| What serves, what it did, and why it holds | `sudo ./auto-deploy.sh status` |
| What a run would do now, changing nothing | `sudo ./auto-deploy.sh run --dry-run` (fetches and checks; no move, no build, no state) |
| Release a hold on migrations, other stacks' files or the deploy tooling | `sudo ./auto-deploy.sh acknowledge <commit>` |
| Forget a failure or a rollback (it says what the next run would roll out) | `sudo ./auto-deploy.sh clear-failure` |

"On" is two things, both on the server: the timer is enabled, and the switch file
`/var/lib/ni-auto-deploy/on` exists. Every run reads the switch file first, so a
timer enabled by anything else still deploys nothing. Installing never sets either.

Everything it keeps is in `/var/lib/ni-auto-deploy`: `status` (the last run's time;
the state: `idle`, `deployed <commit> at <time>`, `waiting`, `holding: <reason>` or
`failed: <commit>: <reason>`; what a person does; and the commit that serves;
readable by anyone), `log` (one line per change of state), `runs/` (each deploy's
own output, the newest 30), `failed`, `seen` (what served at the last run, and what
`ni-app:previous` carried then), `rolled-back` (the mark `deploy.sh --rollback`
leaves, until a run takes it), `deployed`, `acknowledged`, `held`, and `settings`.
`systemctl status ni-auto-deploy` and `journalctl -u ni-auto-deploy` have systemd's
side.

`settings` holds three addresses, each optional, requested at the end of every run
while it is on (like the backups' `*_PING_URL`, a plain request):
`AUTO_DEPLOY_PING_URL` after a run that ended well (nothing new, waiting, deployed),
`AUTO_DEPLOY_HOLD_PING_URL` after a run that holds, `AUTO_DEPLOY_FAIL_PING_URL` after
a run whose deploy failed and every run while that stands. A check elsewhere can
then tell running and well (the first, every two minutes), holding, failed, and not
running at all (none).

**The undo.** `sudo ./deploy.sh --rollback` goes back to the version before the last
roll-out, whoever made it, and leaves a mark for the automatic deploys. The next run
takes the mark and holds everything (Rollbacks, above), also when the roll-out that
is undone was made by hand a minute before, or while automatic deploys were off:
nothing goes out again until a person runs `clear-failure`, which says what would.
`sudo ./auto-deploy.sh off` stops the automatic deploys altogether.

### NI_LIVE: rehearsal or production

One line in `.env`. Until it is exactly `1`, `entrypoint.sh` keeps the copy from
acting on its own:

- the scheduler logs each job and calls nothing;
- web and worker point the Inngest SDK's registration at a closed port. Anyone can
  ask an app to register its functions (a `PUT` to `/api/inngest` needs no
  signature), and a copy that registered with production's Inngest server, under
  production's app id and keys, would take every background job of production. Its
  events still reach Inngest.

Everything a person does on a rehearsal copy is real: it uses the production
database. What it does not do is anything nobody asked it to. With `NI_LIVE=1` the
containers also refuse to start while a value in `.env` still starts with
`rehearsal-` (a stand-in a rehearsal runs on until it has the real value).

### Settings

`.env` is filled without showing a value: `deploy/supabase/set-secret.sh` asks for
each name with hidden typing (several names at once; an empty answer leaves that
one as it is), from the password manager's copy of the file or from the provider
that issued the value. From your own machine, and with this file named, because
the script's own default is the Supabase stack's file:

```bash
PULL_ENV_FILE=/opt/native-intelligence/deploy/app/.env deploy/supabase/set-secret.sh <user>@<server> NAME ...
```

`check-settings.sh` then says, without showing a value, which are set and, where
the server can tell, which are right (`../README.md` step 21, Gate 1). At the move
a script, `pull-settings.sh`, copied in what the earlier host would give out of its
production settings. It was removed afterwards: those settings are frozen there
and are no longer production's.

These tools only change values of lines that already exist in `.env`; none adds a
line. A new setting's line is copied from `.env.example` by hand (`sudo nano .env`),
then filled in. None removes a line either: when a setting leaves `.env.example`
nothing reads it any more, and its line is deleted from `.env` by hand. Until it
is, `check-settings.sh` lists a name it no longer knows under "Needed", and counts
an empty one as in the way.

Some values must stay exactly what production already has, because what they sign
or encrypt is already stored or held elsewhere:

| Setting | Why it must not change | Checked against |
|---|---|---|
| `CREDENTIAL_ENCRYPTION_KEY` | Encrypts every connected account's tokens in the database. | Every stored token ciphertext must open. |
| `RUN_SKILL_INTERNAL_SECRET` | Keys the stored link, invite and phone-code hashes, and the reply codes already texted. | A stored phone code's hash must come out of it. |
| `CLOUD_BROWSER_SIGNING_KEY` | Its public half is built into released desktop apps. | That pinned public key. |
| `UNSUBSCRIBE_SECRET` | Signs the unsubscribe links in mail already sent. | Nothing here: an unsubscribe link from an old mail. |
| `OUTLOOK_WEBHOOK_SECRET`, `GMAIL_WEBHOOK_TOKEN` | Part of every live mail subscription. | Nothing here: mail that still arrives. |
| `GPT_LIVE_TRUNK_SECRET` | The phone trunk sends it with every call. | The Twilio trunk's origination address (`--fill` brings it from there). |
| `GPT_LIVE_WEBHOOK_SECRET`, `LINEAR_WEBHOOK_SECRET`, `GITHUB_WEBHOOK_SECRET` | The provider signs its webhooks with it (GitHub: a repository's webhook to `/api/webhooks/github`). | Nothing here: the provider's dashboard. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | The number, the messaging service and the trunk belong to that account; Twilio signs its webhooks with the account's current token. | Twilio accepts them; the number and the service are the account's. |
| `STRIPE_SECRET_KEY` | Any secret key of the account and mode the stored customers and prices are in. | Stored customers read with it. |
| The OAuth apps' client ids (`*_CLIENT_ID`) | Stored connections were made with that app: keep the app, and its client secret may be a new one. | Nothing here: a connection's next refresh. |
| `INNGEST_SIGNING_KEY`, `INNGEST_EVENT_KEY` | The Inngest server's: the same values as in `../inngest/.env`. | |

**Exactly** means byte for byte. Two of production's values (`OAUTH_STATE_SECRET`,
`OUTLOOK_WEBHOOK_SECRET`) end in a line break, almost certainly pasted with one, and
the app uses them with it. Another may have one too, and `set-secret.sh` trims what
is typed: give such a name to `set-secret.sh` as `NAME+nl` to keep it. For
`RUN_SKILL_INTERNAL_SECRET`, `check-settings.sh` says which form is production's.
Only real use shows the rest: an unsubscribe link from an old mail, a connected
account that still syncs.

These may be given a new value (any long random one; what a change costs is beside
each):

- `AGENT_RUN_INTERNAL_SECRET`: run tokens of an hour, and the coding sandbox's push
  token of six; only runs in flight across the switch fail.
- `CHAT_INTERNAL_SECRET`: chat-run tokens of an hour or so. Usage rows the chat
  agent left in `chat_usage_outbox` within the last half hour are then billed to the
  session's owner rather than the token's payer.
- `LOCAL_AGENT_TOKEN_SECRET`: the Mac's model token, valid two hours. A job running
  on a Mac across the switch is refused until its token is renewed, which happens at
  three quarters of its life or when the page reloads.
- `BROWSER_INTERNAL_SECRET`: cloud browsers running at the switch hold relay tokens
  made with it for up to six hours; they have to be opened again.

Each of them falls back to `RUN_SKILL_INTERNAL_SECRET` when empty
(`web/src/lib/eve/internal-secret.ts`), so give each its own value.

These came with the server: the earlier host had no such settings.

- `SANDBOX_RUNTIME_API_URL`, `SANDBOX_RUNTIME_TRAFFIC_URL`, `SANDBOX_RUNTIME_TEMPLATE`,
  `SANDBOX_RUNTIME_KEY`: the coding agent's third way, our own sandbox runtime on the
  sandbox server (`../sandbox`). It may be set beside the hosted service's three
  below: the coding agent then uses the own runtime and ignores the three, which
  stay for the cloud browser until that moves too. Empty: nothing uses it. Set in
  production since 2026-11-12 (`../README.md`, "The coding agent", says what is
  proven on it and how to go back). The two URLs are the runtime's API and its sandboxes' traffic over the
  private tunnel; the template defaults to `ni-coding-agent`; the key comes from the
  sandbox server's `/opt/e2b/sdk.env`, moved without being shown. The URLs and the
  key go together. `check_settings.py` proves the group against the runtime
  (its health check, and a listing of its sandboxes with the key).
- `CLOUD_BROWSER_BACKEND`, `CLOUD_BROWSER_RUNTIME_KEY`, `CLOUD_BROWSER_RUNTIME_TEMPLATE`,
  `CLOUD_BROWSER_HUB_DOMAIN`, `BROWSER_RELAY_ALLOWED_ADDRESSES`: the cloud browser on
  that same runtime, off while `CLOUD_BROWSER_BACKEND` is empty (`../README.md`, "The
  cloud browser", has the switch and the way back). `CLOUD_BROWSER_RUNTIME_KEY` is the
  browser's own copy of `SANDBOX_RUNTIME_KEY` and the only way web gets that key
  (`compose.yaml`); it is set with `CLOUD_BROWSER_BACKEND=runtime` and emptied with it.
  `check_settings.py` fails on a backend other than empty, `hosted` or `runtime`, and on
  the key's copy set with any other backend or differing from the runtime's key; with
  `runtime` it wants the runtime's group, the other settings, the browser's image on the
  runtime and the edge's two settings (`../edge/.env`) to match, and no longer counts the
  hosted service's four as needed.
- `AGENT_RUN_GIT_GATE_ALLOWED_ADDRESSES`: read by web. When set, the app's git gate
  takes a coding run's credential only from these addresses (comma or space
  separated): the sandbox server's public IPv4 and IPv6. On our own runtime that
  credential sits in the sandbox, so the coding agent refuses to run there without
  this; set it with the runtime's group and not before, since while it is set the
  hosted service's sandboxes cannot clone or push. One entry that is not an address
  refuses every request.
- `SANDBOX_ACCESS_TOKEN`, `SANDBOX_TEAM_ID`, `SANDBOX_PROJECT_ID`: an access token
  of that account scoped to the team, and the ids of the team and project the
  sandboxes belong to. All three or none. They serve two things: the cloud
  browser's sandboxes (`web/src/lib/cloud-browser/config.ts`), and the coding
  agent's, which run on the same sandbox service when the three are set
  (`web/agents/coding-agent/sandbox.ts`): there each run's network policy is set
  when its sandbox is created; it is not handed the person's GitHub token (its
  git goes through the app's git gate, which adds the token itself and refuses
  an LFS answer that contains it; GitHub's own short-lived LFS storage links are
  not checked), and the service's firewall adds only the run's gate token, on
  the gate's endpoints. Without them the coding agent's
  sandbox is `just-bash`, where no coding run can work. The coding agent's
  snapshot is prepared when the image is built, so the build needs them too
  ("What is fixed when the image is built"); after changing one, build again.

Slack's four, `SLACK_APP_ID`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and
`SLACK_SIGNING_SECRET`, are our own Slack app's, which the app talks to directly
(`web/src/lib/slack/config.ts`): the install is Slack's own OAuth, run by the app;
each workspace's bot token is stored in the database, encrypted with
`CREDENTIAL_ENCRYPTION_KEY` (migration 644); every event and button click must carry
Slack's signature. All four come from the Slack app's settings at Slack (Basic
Information, App Credentials), all four or none: while any is empty Slack is off,
and the Settings page says so. `check_settings.py` holds each to the shape the app
requires and calls one set without the others wrong; nothing can prove them at
Slack without an install. What the owner sets at Slack is in `../README.md`
("Slack", under "Day to day").

"Continue with ChatGPT" needs `CHATGPT_CLIENT_ID`, `CHATGPT_CLIENT_SECRET` and,
when the callback registered with that client isn't the app's own address +
`/auth/chatgpt/callback`, `CHATGPT_REDIRECT_URI` (`web/src/lib/chatgpt/config.ts`):
the partner client OpenAI registered for the app. All optional: while
`CHATGPT_CLIENT_ID` is empty the option is hidden. `check_settings.py` lists them
under "May stay empty", calls the client id or the secret set without the other
wrong (the option would show and no sign-in could finish), and asks nothing of OpenAI. `CHATGPT_DEV_HOST_ID` is for
local development only and never goes here.

`VERCEL` and `VERCEL_ENV` are never set here, and must not be. eve reads them (with
either it builds for that platform, and `VERCEL_ENV=development` beside `VERCEL`
admits its development sign-in), the agents' `localDevOffVercel()` and the chat
agent's eval door read them as a deployment there, and the cloud browser's relay
origin reads `VERCEL_ENV`. `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID` are never set
either: eve's sandbox provider reads them, and here the sandboxes' project and team
are `SANDBOX_PROJECT_ID` and `SANDBOX_TEAM_ID`. The app itself tells production
from development by `NODE_ENV` (`web/src/lib/app-env.ts`).

Those, `VERCEL_TARGET_ENV` and `VERCEL_URL` (read the same way), and what the code
falls back to from the same host (`VERCEL_ORG_ID`, `VERCEL_TOKEN`,
`VERCEL_OIDC_TOKEN`), are refused, not
only unwanted: they come along with a file made for that host, and one such line in
`.env` would reach every container. `entrypoint.sh` holds the list, says what reads
each, and starts no role with one set. `deploy.sh` reads that list and stops first:
before a build, and before a roll-out without one (`--no-build`, `--rollback`, by the
list of the image going into service, so going back to an image from before the
refusal is never held; an image it cannot read stops it). Otherwise a roll-out would stop the agents and start
replacements that refuse to run. `check-settings.sh` reports the line and counts it
against Gate 1. Empty counts as unset, and no value is shown.
`VERCEL_GIT_COMMIT_SHA` is not one of them: it is the name the app reads the build's
commit by.

Three more exist only here, for calls on this server's own LiveKit (`../livekit`,
`../README.md` step 23): `LIVEKIT_URL` (the `wss://` address browsers connect to),
`LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (the pair the app signs join tokens and
its calls to LiveKit's API with, and LiveKit signs its webhooks with). Nobody types
them: `../livekit/make-keys.sh` makes the pair on the server and writes the same one
into both `.env` files. All three or none; empty, there are no calls, and the check
says so without blocking anything. Set, `check-settings.sh` makes a token from them
exactly as the app's server library would and asks LiveKit's API to list its rooms
through the public name: `ok` means the address, Caddy, the certificate and the
pair all work together. LiveKit's webhooks come to the app's public name, in
through the edge Caddy like any other request (`LIVEKIT_WEBHOOK_URL` in
`../livekit/.env`); LiveKit is not on `ni-edge` and cannot reach this stack's proxy
directly. The route that takes them proves where they came from by their
signature, never by their address.

`LIVEKIT_EGRESS` is the app's switch for call notes: `on` once LiveKit's Egress runs
(`../README.md` step 23, "Egress"), empty for off. Egress keeps its own storage
settings, so the app needs nothing else for it: it sends a file path, and reads the
finished file from the private bucket through Storage.

`TEAM_CALL_RECORDER` is the other switch for call notes: `on` once the call recorder
runs beside LiveKit (`../README.md` step 23, "The call recorder"); the notes are then
the recorder's, and fill in while the call goes on (Egress then takes none, and still
takes recordings). `CAPTURE_FEED_SECRET` is what the recorder sends with every request
to the app; `../livekit/make-keys.sh` makes it and writes the same value into both
`.env` files. It must be its own: the app turns the recorder's routes off when it
equals any other internal secret, and the settings check says `WRONG` then.

### Sealed copy (done once, then removed)

The earlier host's write-only production settings reached this server once, on
2026-11-10, by a sealed copy: the last step of one production build encrypted them
to a key only this server held and printed that block in the build's log; the
server opened it, wrote the values into `.env` and deleted its key;
`check-settings.sh` then proved what can be proven. The build step, its public key
and both ends of the tooling were taken out afterwards, so no later build can seal
anything. They are in the history (PR #67, merge `ca24594d`) for a move that needs
them again: restore them,

```bash
git checkout ca24594d -- web/scripts/seal-settings.mjs deploy/app/sealed_settings.py deploy/app/sealed-copy.sh deploy/app/tests/test_sealed_settings.py
```

put the step back at the end of `npm run build` and the files back into
`.github/workflows/deploy-scripts.yml` (its paths and its `bash -n` line), make a new
key with `sealed-copy.sh new-key`, and follow the steps as they were
(`git show ca24594d:deploy/app/README.md`, "Sealed copy").

## The container test

From the repository root, with Docker and Compose, on any machine but the server:

```bash
docker compose -f deploy/app/smoke/compose.yaml build web
```

```bash
deploy/app/smoke.sh
```

The first command builds the image (about ten minutes with no cache). The second
starts web, worker, the eight agents, cron and the proxy with made-up values, waits
until every container is healthy, checks that each role answers, and removes
everything again, its volumes included. It needs no secret. `NI_KEEP=1
deploy/app/smoke.sh` leaves the stack running at `http://127.0.0.1:8080`. Its
project is called `app-smoke`, not `ni-app`, so that its clean-up can never reach the
server's stack.

`.github/workflows/image.yml` runs the same two steps on every pull request that
touches this folder or what the image is built from (web's dependencies, patches,
`next.config.mjs`, the agents, `web/vercel.json`). It does not run the web test
suite, and neither does the image build: the suite is run locally before a push
(`npm test` in `web/`, on Node 24), so a roll-out never runs it.

## One image, four roles

The role is the container's command (`entrypoint.sh`):

| Command | What runs |
|---|---|
| `web` | `next start`. `/eve/<name>/v1/*` is sent to agents that run elsewhere. |
| `worker` | The same server. Route `/api/inngest` and the live calls (`/api/calls/live`, `/api/calls/meeting/status`) to it. |
| `agent <name>` | One agent's built server, as `eve start` runs it (`entrypoint.sh` says what differs). |
| `cron` | supercronic with `cron/crontab`: calls the web role's `/api/cron/*` routes. |

Every role runs as the `node` user. web, worker and each agent listen on `$PORT`
(3000); cron listens on nothing. The image's health check asks the role's own
route: `/api/version` for web; `/api/inngest` for the worker, which must report
functions and a signing key; `/eve/v1/health` for an agent. For cron it checks
that supercronic is running.

No role starts with Inngest or eve in development mode (`INNGEST_DEV` set to
anything the Inngest SDK reads as on, or `EVE_DEV=1`): both skip the checks that
keep strangers out. `INNGEST_DEV=0` is allowed.

Each role exits on its own when Docker sends SIGTERM, and both stacks give each a
`stop_grace_period` to finish what is in flight: 120 s for web, 900 s for cron, 60 s
for an agent, and on the server 95 min for the worker (900 s in the smoke stack). On
SIGTERM `next start` stops taking requests, finishes the ones in flight, then waits
for the work they left running in `after()` before it exits. The live calls are such
work: a phone call (GPT-Live, up to ten minutes) or a meeting the agent attends (up to
`MEETING_AGENT_MAX_MINUTES`, at most 90) runs its bridge there for the whole call, in
the worker. So a worker exits as soon as its last call ends, and at once when it holds
none: the grace is only the most it waits. Each running call leaves one file in the
container's `/tmp/ni-live-calls` (`web/src/lib/calls/in-flight.ts`), which `drain.sh`
counts and `entrypoint.sh` clears at start. Whether the server's daily reboot waits
for a call is Docker's own shutdown setting (dockerd's `shutdown-timeout`), not
checked here: assume a reboot cuts a call that is going on.

The image also carries the commit it was built from (`/app/BUILD_ID`, from
`deploy.sh`). The app reads it as `VERCEL_GIT_COMMIT_SHA`, the name its earlier host
gave it: it becomes the build id that open windows compare to reload after a deploy,
and the cloud browser's relay is built with it and must report the same one.

## What is fixed when the image is built

`next build` compiles these into the web role, so they are build arguments
(`Dockerfile`), not something a container can change when it starts.
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
and `EVE_NEXT_PRODUCTION_ORIGIN` have no defaults: the build stops at once without
them. Only `smoke/compose.yaml` fills them with made-up values, for the container
test. On the server they come from `.env`, and changing one needs a new build.

- Every `NEXT_PUBLIC_*` value, in server code as well as the browser's. That
  includes `NEXT_PUBLIC_APP_URL`, which is where the web role calls the agents, and
  `NEXT_PUBLIC_SENTRY_DSN`, without which Sentry is off in the browser and on the
  server.
- `NEXT_PUBLIC_SUPABASE_PROJECT_REF`, one of those values, is optional and empty by
  default. It pins the session cookie's name for a project whose address has moved
  (`web/src/lib/supabase/project.ts`). Two agents read the same cookie and take the
  value from their environment when they start, so the build argument and the
  running containers must agree: change it in `.env`, then build again.
- `EVE_NEXT_PRODUCTION_ORIGIN`, the origin the web role forwards
  `/eve/<name>/v1/*` to. `entrypoint.sh` refuses to start the web role under a
  different value.

One more choice is made at the build, and it takes secrets: where the coding
agent's sandbox runs. `eve build` prepares each agent's sandbox, and for the coding
agent with `SANDBOX_ACCESS_TOKEN`, `SANDBOX_TEAM_ID` and `SANDBOX_PROJECT_ID` that
is a snapshot on the hosted sandbox service; without them, a `just-bash` template
like every other agent's. The three reach the build only as BuildKit secrets:
`deploy.sh` reads them from `.env` and gives them to its `compose build` command
alone, `compose.yaml` lists them as web's build
`secrets`, and the `Dockerfile` mounts them, as environment variables, into the one
step that runs `build-agents.sh`, which gives them to the coding agent's build
alone. A secret mount is not part of any layer, and `build-agents.sh` fails the
build if the access token turns up anywhere in the app's folder (dependencies
aside), `/tmp` or `$HOME` after that build. The build argument
`NI_CODING_AGENT_SANDBOX` carries no secret: `vercel/<team id>/<project id>`, or
nothing. A change of choice, team or project rebuilds that step, which BuildKit's
cache would otherwise skip (secrets are not part of its key) and so reuse a
snapshot made elsewhere. It cannot see a snapshot that expired or was deleted on
the service. Coding runs then fail (closed), and a rebuild may not help: eve
reuses the snapshot its template sandbox on the service names. Whether the
service expires these snapshots is not known yet.

The third way, our own sandbox runtime, takes no secret at the build: with
`SANDBOX_RUNTIME_API_URL` and `SANDBOX_RUNTIME_TRAFFIC_URL` in `.env`, compose.yaml
passes them and `SANDBOX_RUNTIME_TEMPLATE` as plain build arguments, the coding
agent's build records only the template's name (it calls nothing on the runtime),
and the build argument `NI_CODING_AGENT_RUNTIME` is `runtime/<template>` (it wins
over `NI_CODING_AGENT_SANDBOX`, which may still name the hosted ids: Compose has no
"else"). It takes precedence: with the hosted three in `.env` too (the cloud
browser's), the coding agent is built for the own runtime and its build runs
without them, while the access-token search still runs after it. The runtime's key
is blanked for every container and given back to `agent-coding-agent` alone, at run
time; no build is given it, and `build-agents.sh` fails the build if it turns up in
what the build wrote. The coding agent's container still receives the hosted three
and ignores them; phase 6 (the cloud browser's move) removes them. Production has
used it since 2026-11-12; `../README.md` ("The coding agent") says what is proven
on it.

At run time only the containers that read them get the three: web and worker (the
cloud browser, `web/src/lib/cloud-browser/config.ts`) and the coding agent.
`compose.yaml` blanks them for the scheduler and the seven other agents
(`environment` wins over `env_file`). The container test and CI build without
secrets, so their coding agent is `just-bash`. When the coding agent's container
starts, `entrypoint.sh` (`build-agents.sh --check-sandbox`) refuses to run it if
the settings in its environment call for the other sandbox than the one it was
built with: change the three, then build again, never only restart.

The agents read their environment when they start.

## The proxy

`proxy/Caddyfile` gives the stack one origin. It sends `/eve/<name>/v1/*` straight
to that agent's container, because Next's own rewrite proxy gives up after 30
seconds and an agent's stream can run far longer. `/api/inngest` goes to the
worker and everything else to web.

It keeps the `X-Forwarded-*` headers of a proxy in front of it on a private
address, so the app sees the public `https://` origin and each client's own
address. That is safe only while this proxy is never published to the internet. On
the server the proxy in front is the edge Caddy, over `ni-edge`; the edge removes
the `X-NI-Upstream` header the proxy adds for the container test.

web and worker are found by name each second (`dynamic a`), so a second container
of either is used as soon as it is up, and one that has stopped taking requests is
skipped: that is what lets `deploy.sh` replace them without a gap.

While both web containers answer, a page from one can ask the other for its scripts
or stylesheet, which only its own build has. So web copies its static files to the
volume `ni-app-next-static` before it listens (`keep-static.mjs`), and the proxy
answers a 404 under `/_next/static/` from there. Files stay 14 days after the last
start of a web container that had them, so a page left open over a roll-out finds
its files too. The volume needs no backup: if it is lost, the next start fills it.

The roll-out that first brings this change recreates the proxy (its mounts changed),
which takes the site away for a second or two. The web container it replaces was
started before the volume existed, so pages of that one build are not covered.

## State

web and worker write into their own folder: Next's cache, the docs index
(`.source`, rewritten at each start) and every page Next regenerates, which it
saves beside the built ones in `.next/server/app`. So those two containers are not
read-only; the agents and cron are.

An agent writes in two places, and both stacks put a volume on each (on the server
they are named `ni-app-<agent>-workflow` and `ni-app-<agent>-sandbox`, which is how
the move script and the backups find them):

- `agents/<name>/.eve/.workflow-data`: its workflow runs.
- `agents/<name>/.eve/sandbox-cache/just-bash/sessions`: its sandbox's files, per
  session. (A coding agent built for the hosted sandbox service, or for our own
  runtime, keeps its sandboxes there, not here; its volume stays empty, and stays
  mounted so that a switch back to just-bash finds it owned by the app's user.)

The rest of `agents/<name>/.eve` is written by `eve build` (the sandbox template)
and has to come from the image, so the volumes are not on `.eve` itself: a volume
there would keep the first image's template after an upgrade.

eve's default workflow store is these local files, and it allows one process per
agent: do not scale an agent service past one container. When an agent starts it
resumes the runs it finds unfinished there.

That store does not honour `experimental.workflow.retention: 0`, which two agents
(utility and web-research) set so that the mail text and other workspace content in
their runs is deleted as soon as a run ends. Here it stays on their volumes. The
nightly backup leaves those two volumes out (`../backup/compose.app.yaml`); deleting
their finished runs on the server is still to be written ("Not done" under
[steps 20 to 22](../README.md#steps-20-to-22-the-app) in `../README.md`).

Backups: every other agent's two volumes, nightly, 7 days kept
(`../backup/compose.app.yaml`).

## Website visitors

A business's website can count its visitors with the chat's own line of code
(`web/src/lib/site-visits`). To switch it on for a workspace:

1. Apply migration 768, before the code that needs it is rolled out.
2. Fetch the two lists that turn a connection into a town: `./places.sh`, in this
   folder. It writes `places/` (or the folder in `VISITOR_PLACES`), which web mounts
   read-only at `/srv/places`. About 130 MB. Run it again once a month, from the
   server's own crontab: DB-IP brings out new lists on the 1st.
3. Put the workspace's id in `SITE_VISITS_WORKSPACES` (it needs the chat's switch,
   `SITE_CHAT_WORKSPACES`, too) and roll out.

Nothing is counted until the workspace's owner presses Start counting. Without the
lists nobody's country is known, so every visit counts in the totals alone, as one
from Europe does. To stop everywhere: empty the setting and roll out.

## Cron

`cron/crontab` is generated from the `crons` array in `web/vercel.json`:

```bash
node deploy/app/cron/generate.mjs
```

Run it after changing `web/vercel.json` and commit the result. The `--check` flag
fails when the two disagree; the image build and `.github/workflows/crontab.yml`
both run it.

Each job is one `GET` with `Authorization: Bearer $CRON_SECRET` (`cron/call.mjs`),
at the UTC times in the list. Two things differ from Vercel Cron, which the routes
were written for:

- supercronic does not start a job again while its last run is still going. A
  route that hangs therefore delays its own next run.
- Nothing ends a route at its `maxDuration`: `next start` ignores it. `call.mjs`
  gives up after 15 minutes, which does not stop the work on the server.

In the container test the scheduler is a dry run (`CRON_DRY_RUN=1` in
`smoke/compose.yaml`), and on the server it is one until `NI_LIVE=1`: it logs each
job and calls nothing. Never let two copies run the same schedule against the same
database: the one that hands over is switched off first (`../README.md`, step 21).

## Files

| File | What it is |
|---|---|
| `Dockerfile`, `Dockerfile.dockerignore` | The image, built from the repository root. |
| `build-agents.sh` | The eight `eve build`s, and the list of agents. |
| `entrypoint.sh`, `healthcheck.mjs`, `eve-origin.mjs` | Starting a role, and checking it; `tests/test_entrypoint.py` tests what the entrypoint refuses from the earlier host. |
| `keep-static.mjs` | Keeps each build's static files for the proxy; `tests/test_static.py` is its test, and the proxy's. |
| `cron/` | The crontab, its generator, and the one authenticated call each job makes. |
| `proxy/Caddyfile` | The stack's router, on the server and in the test. |
| `compose.yaml`, `.env.example` | The stack on the server, and its settings. |
| `places.sh` | Fetches the lists of towns and networks for website visitors. |
| `deploy.sh` | Build and roll out on the server, or go back. |
| `drain.sh` | Stops one old container of a roll-out, saying how many live calls it waits for (`deploy.sh` runs it); `tests/test_drain.py` is its test. |
| `auto-deploy.sh`, `ni-auto-deploy.service`, `ni-auto-deploy.timer` | Automatic deploys of `main`, off unless switched on; `tests/test_auto_deploy.py` is its test. |
| `check-settings.sh`, `check_settings.py` | Check the server's `.env` before the switch, unseen; `tests/test_check_settings.py` is its test. |
| `smoke/compose.yaml`, `smoke/.env.example` | The container test's stack. |
| `smoke.sh` | The container test. |
