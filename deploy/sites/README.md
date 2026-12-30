# Customers' websites

The Website page makes a business its own website (`web/src/lib/sites`). This folder is
its host in production. **Nothing here is set up yet**: no Cloudflare account, no domain.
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
   (`https://host.<domain>`) and `SITES_HOST_KEY` (the same key). Migration 755 goes first.
7. Ask for the domain to be put on the Public Suffix List, so that browsers treat each
   customer's name as a site of its own.

To change the key, set it here and in the server's `.env` one after the other. Forms sent
in between are kept and handed over once the two agree again.

## The switch

`/admin/websites` lists every site, those reported first. "Take offline" closes one for
visitors at once, and its owner can't put it back until "Allow again".
