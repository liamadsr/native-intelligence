# Customers' websites

The Website page makes a business its own website (`web/src/lib/sites`). This folder is
its host in production: Cloudflare to start with, built so that it can move to our own
server and back ("Moving"). **Nothing here is set up yet**: no Cloudflare account, no domain.
Until it is, production can make websites and show them, and "Put it online" says that
websites can't go online there yet.

## On your own machine

No account and no domain needed. In `web/.env.local` set `SITES_HOST_KEY` to any long
random text, then run both:

```bash
npm run dev
npm run sites:local
```

A site is at `http://<address>.localhost:4480`. Its files are in `web/.sites`. The host is
a process of its own: stop the app and the sites stay up, and a form sent meanwhile is
handed over when the app is back.

## On Cloudflare

One Worker (`worker.ts`) and one private R2 bucket. The Worker runs the same code as the
local host. Going online, going back and closing a site change one small object in the
bucket, and the next visit sees it.

Steps for the owner, once:

1. A Cloudflare account, and a domain for customers' sites, added to it as a zone. Never
   `nativeintelligence.dev`, `dial8.ai` or a name under them: the app refuses that.
2. Put the domain in `wrangler.toml` (three places), and create the bucket:
   `npx wrangler r2 bucket create customer-sites`.
3. A proxied wildcard DNS record `*` for the domain (`AAAA 100::`), so every name reaches
   the Worker.
4. Set the shared key: `npx wrangler secret put SITES_HOST_KEY`.
5. `npx wrangler deploy`, from this folder, after `npm ci` in `web/`.
6. In the server's `deploy/app/.env`: `SITES_DOMAIN` (the domain), `SITES_HOST_URL`
   (`https://host.<domain>`) and `SITES_HOST_KEY` (the same key). Migrations 755, 757,
   758 and 762 go first.
7. Ask for the domain to be put on the Public Suffix List, so that browsers treat each
   customer's name as a site of its own.

To change the key, set it here and in the server's `.env` one after the other. Forms sent
in between are kept and handed over once the two agree again.

## On our own server

`server/` is the same host on a server of ours: one Node process with one file, and Caddy
in front for https. Needed: a Linux server with Docker, ports 80 and 443 free, and a name
for the server itself that is **not** under the sites' domain (`HOST_NAME`). On the server
production runs on today those two ports belong to `deploy/edge`: there, leave out the `web`
service and give `deploy/edge/Caddyfile` the two blocks of `server/Caddyfile` instead. Its
one `ask` address then has to answer for the sites' names too. That part isn't written.

1. On your machine, in `web/`: `npm ci`, then `npm run sites:build`. It writes
   `deploy/sites/server/site-host.mjs`.
2. Copy the folder `server/` to the server. In it, a `.env` with `SITES_DOMAIN`, `HOST_NAME`,
   `SITES_HOST_KEY` (the same key as the app's) and `APP_URL` (the app's address), and a
   folder for the files: `mkdir data && sudo chown 1000:1000 data`.
3. A DNS record for `HOST_NAME` to the server, then `docker compose up -d`.

A new version of the host is a new `site-host.mjs` and `docker compose restart sites`. The
data folder needs no backup for the sites: `./fill.sh current` writes them again. Only forms
still waiting for the app and the visit counts are nowhere else.

**Certificates.** Caddy gets one per site, at its first visit, and asks our host first
whether the name is ours. Let's Encrypt gives a domain about 50 new ones a week. On the
Public Suffix List each site counts as a domain of its own, so that limit is gone. Not on
the list yet and more than about 40 sites: get one wildcard certificate instead, which needs
a Caddy build with our DNS provider's plugin and a key for that provider.

## Moving

From Cloudflare to our own server, or back. Nothing is read from the host we leave: every
version, photo and address is in our own database, and `fill.sh` puts each site on the
new host from there. The new host gets what visitors see now: the version that is online, or
"closed for now". Older versions stay in the database, and going back to one works as always.

While `SITES_SECOND_HOST_URL` is set, every change goes to both hosts, and a change counts
only when both took it. So visitors may be on either one while DNS changes.

### To our own server

1. A day before: note the DNS records as they are, and give `host.<domain>` a proxied record
   of its own (`AAAA 100::`). Without it, the app loses Cloudflare when `*` changes.
2. Set up the server (above), with an **empty** data folder.
3. In the app's `.env`: `SITES_SECOND_HOST_URL=https://<HOST_NAME>`. Restart the app.
4. On the app's server, in `deploy/sites`: `./fill.sh second`. Run it again until it says
   that every site is on the second host.
5. Look at a few sites there before any visitor does. On the new server:
   `docker compose exec web wget -qO- --header 'Host: <address>.<domain>' http://sites:4480/`
6. Change the DNS record `*` to the new server's address, not proxied. Visitors move over
   within minutes. Each site's first visit takes a few seconds longer, for its certificate.
7. Open a few sites, and send one form. When it's right, swap the two in the app's `.env`:
   `SITES_HOST_URL` is the new server, `SITES_SECOND_HOST_URL` is `https://host.<domain>`.
   Restart the app. Cloudflare is now the copy.
8. Wait a week. `./fill.sh second` shows the forms still waiting on each host
   (`"waiting"`): Cloudflare's has to be 0. Then empty `SITES_SECOND_HOST_URL`, restart the
   app, and delete the Worker and its bucket.

**The way back during that week** is one step: the DNS record `*` as it was (`AAAA 100::`,
proxied). Both hosts have everything.

### Back to Cloudflare later

The same steps the other way round: the Worker with a **new, empty** bucket as the second
host, `./fill.sh second`, then `*` back to `AAAA 100::`, proxied. Never fill a bucket or a
data folder from an earlier time: a website deleted since then would be online again.

### When the old host is gone without warning

Set up the other one, put it in `SITES_HOST_URL`, leave the second empty, restart the app,
run `./fill.sh current`, and change `*`. Lost: forms that were waiting on the old host (only
those sent while the app was away too), and the visit counts.

### What stays manual

- The DNS changes, and the domain itself: it can stay registered, with its DNS, where it is.
  Leaving Cloudflare for DNS too is a change of name servers at the registrar.
- The server: setting it up, its updates, watching it. Cloudflare also absorbs attacks and
  answers from close to each visitor. One server does neither.
- Visit counts start at zero on a new host.
- **Customers' own domains** need nothing of the customers: their lines name
  `sites.<domain>` and the small server for bare domains, and both are ours. When moving to
  our own server, point `sites.<domain>` at it (not proxied) in step 6, and empty
  `SITES_CLOUDFLARE_ZONE` and `SITES_CLOUDFLARE_TOKEN`: Caddy gets the certificates there.
  On the small server for bare domains, set `ASK_URL=https://<HOST_NAME>/__host/ask` and run
  `docker compose up -d` before step 8: the Worker it asked is gone after that, and without
  an answer it gets no certificates.
  `fill.sh` puts these names on the new host with the sites. Moving back: set the two again
  a day before; each name is registered at its next look, at most a day later.

## Customers' own domains

A customer adds two lines where they bought the domain, and the app looks until they are
there (`web/src/lib/sites/own`, migration 758):

| | | |
|---|---|---|
| `CNAME` | `www` | `sites.<domain>` |
| `A` | `@` | the address of the small server below |

The bare domain can't have a `CNAME`, and Cloudflare takes such names only on its largest
plan. So a small server sends them on to `www`.

On Cloudflare, once:

1. A proxied record `sites` for the domain (`AAAA 100::`), and that name as the zone's
   fallback origin (SSL/TLS, Custom Hostnames). The first 100 names are included, then
   $0.10 a month each (Cloudflare's plans page, read 2026-12-30).
2. The Worker's route is `*/*` (`wrangler.toml`), so these names reach it too.
3. A token that may edit "SSL and Certificates" of this one zone. In the server's
   `deploy/app/.env`: `SITES_CLOUDFLARE_ZONE` and `SITES_CLOUDFLARE_TOKEN`.
4. The small server: any machine with Docker, ports 80 and 443 free and an address that
   stays. Copy `bare/` there, a `.env` with
   `ASK_URL=https://host.<domain>/__host/ask`, `docker compose up -d`. Its
   address goes into `SITES_BARE_ADDRESS`. **Keep that address**: customers' lines name it.
   When this server is down, `www` still works.

On our own server the host answers bare names itself: `SITES_BARE_ADDRESS` is its address,
and `sites.<domain>` points to it.

The app asks rdap.org who sold a domain and until when it is paid. Only the domain's name
is sent.

## Selling addresses

A customer can buy an address on the Website page (`web/src/lib/sites/buy`, migration 759),
sold through name.com and registered in the customer's own name. The code is there and off:
with `SITES_SELLER` empty, nothing is offered. Before it goes on:

1. An account at name.com in the company's name, and its reseller agreement, signed by the
   owner. Its support contact is ours: customers write to us, not to name.com.
2. Terms that name name.com and its registration agreement, before the first sale. When that
   agreement changes, change `AGREEMENT` in `web/src/lib/sites/buy/types.ts` with it: every
   purchase keeps the version it was agreed to.
3. Money at name.com: it takes its price from the account's balance or card there. Watch it: with
   none left, purchases and renewals are refused.
4. An API token for this server, limited to its address if name.com offers that. In the server's
   `deploy/app/.env`: `NAME_COM_USERNAME`, `NAME_COM_TOKEN` and `SITES_SELLER=name.com`. A user name
   that ends in `-test` talks to name.com's test system instead: do that first, on a machine that
   isn't production.
5. Stripe live, as for the plans. The card on file is held, and charged once the address is
   registered.
6. One real purchase by the owner: buy, press the link in the email, look at the receipt, then
   renew and, after 60 days, move it away.

The public price list is `/pricing/addresses`. An error that starts with `Domains:` in Sentry
(`[domains] LOOK AT THIS` in the log) needs a person the same day: somebody paid or an address is
missing, and the program couldn't settle it.

## Booking on a customer's site

`/book` is made by the host at each visit, from the site's saved version and the open times it
asks the app for (`web/src/lib/sites/hosting/book.ts`, migration 762). Nothing extra to set up:
it uses `SITES_HOST_KEY`. What to know:

- Times are kept for 60 seconds. While the app is away the page asks which days suit the visitor,
  and that request is kept and handed over like a form. A booking is never kept.
- The app counts tries per visitor, so the host passes a code made from the visitor's address with
  the shared key, never the address. On Cloudflare it comes from `cf-connecting-ip`. On our own
  server it is the last address in `x-forwarded-for`, and only from a proxy on a private network:
  the proxy has to add it, or all visitors count as one.
- Change the key and those counts start again. That is all it does to booking.

## The switch

`/admin/websites` lists every site, those reported first. "Take offline" closes one for
visitors at once, and its owner can't put it back until "Allow again".
