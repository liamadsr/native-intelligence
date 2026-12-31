# A business's own website books into Native Intelligence

Native Intelligence ("NI") keeps the only calendar. A business's website ("the site") reads
open times from it and books there, server to server. The site keeps saving every booking in
its own database; NI alone decides whether a time is free. This page is the contract between
the two. NI's side is `src/lib/website-booking/` and `src/app/api/website-booking/v1/`.

## The site calls NI

`POST {address}/api/website-booking/v1/{door}`, JSON, `Authorization: Bearer wk_…`.

An answer is `200` with a `status`. Anything else is not an answer: `401` (`code: "KEY"`) is a
wrong or replaced key, `400` a request that makes no sense, `429` too many (120 reads a
minute, 60 writes an hour, at most 40 of them holds), `5xx` trouble. The site gives each call 3 seconds.

| status | means |
| --- | --- |
| `ok` | done, or it was done already |
| `taken` | someone has that hour, or it isn't offered. Carries `days` |
| `day_full` | that day has its limit of jobs. Carries `days` |
| `off` | the owner turned the connection off, or hasn't turned it on: use your own list |
| `unavailable` | NI can't read the calendar. Nothing was decided: never treat it as open |
| `unknown` | (`move`) NI has no booking with that reference: `book` it instead |

`reference` is the site's own booking id (1 to 100 of `A-Z a-z 0-9 _ : . -`), unique per
connection. A repeat of a write gives the answer the first one had. Every instant is ISO 8601
in UTC. Money is whole cents.

`days` is `[{ "day": "2027-01-02", "starts": ["2027-01-02T14:00:00.000Z"] }]`: the open
starts, by the business's local day, days with none left out.

### `times`
`{ "watch"?: true }` → `{ status: "ok", at, time_zone, minutes, per_day, notice_minutes, window_days, days }`.
`watch: true` is answered before the connection is turned on, for comparing the two lists.

### `hold`
`{ reference, start }` → `{ status: "ok", start, until }`. Keeps the hour for 30 minutes. The
same reference with another `start` moves the hold; a repeat doesn't lengthen it. A reference
that is a booking already gets `taken` for any hour but its own: use `move`.

### `book`
```json
{ "reference": "…", "start": "…", "came_by": "web",
  "customer": { "name": "…", "email": "…", "phone": "+1…", "phone_checked": true },
  "address": "…", "note": "…",
  "lines": [{ "what": "9×12 rug, cleaning", "detail": "108 sq ft", "quantity": 1, "cents": 64800 }],
  "subtotal_cents": 64800, "tax_cents": 5751, "total_cents": 70551,
  "copied": false }
```
→ `{ status: "ok", state: "booked" | "waiting" | "cancelled", start, end, seq, until? }`.

- `cancelled`: the owner called this booking off before the repeat came. The customer hears of
  it by a change (below), not by this answer.
- `seq` only ever goes up, by one or more. Keep the one last given; never count on the next.
- `came_by` is `web` or `assistant`. A line without a price has `cents: null`, and then
  `total_cents` is null too: "no price yet". `cents` is the whole line, not each. Lines must
  add up to `subtotal_cents`, and with `tax_cents` to `total_cents`, or the answer is `400`.
- A hold isn't needed first. `waiting`: the owner is asked first, `until` says how long. The
  site hears the yes or the no as a change (below).
- `copied: true` is the copy script's. It counts only until the connection is first turned on,
  and for a start still ahead: nobody is told. After that it is read as `false`.

### `move`
`{ reference, start, seq }` → as `book`. `seq` is the last one the site knows. With one older
than NI last told the site, nothing moves: the answer has the `start` that stands and the
current `seq`, so compare `start` with what was asked for, and ask again with that `seq`.

### `cancel`
`{ reference }` → `{ status: "ok", state: "cancelled", seq }`. An unknown reference is `ok`.

### `release`
`{ reference }` → `{ status: "ok" }`. Lets a hold go. Never touches a booking.

## NI calls the site

`POST https://{host}/api/calendar/{check|changed}`, JSON, with

- `X-NI-Time`: unix seconds;
- `X-NI-Signature`: `v1=` and the hex HMAC-SHA256 of `{X-NI-Time}.{raw body}`, keyed with the
  signing secret (the whole `ws_…` text, as UTF-8).

The site compares in constant time, refuses a time more than 5 minutes off either way (`401`),
and answers `404` when it has no settings. NI follows no redirect.

### `check`, every 5 minutes, and shortly after a booking
`{ id, since, coming?: true, practice?: { reference, step: "book" | "finish" } }` →
```json
{ "ok": true, "mode": "watch" | "on",
  "rules": { "time_zone", "first": "09:00", "last": "16:00", "days": [0,1,2,3,4,5,6], "minutes", "per_day", "notice_minutes", "window_days" },
  "waiting": [{ "…a book body…": "", "state": "booked" | "cancelled", "seq": 0, "taken_at": "…" }],
  "emailed": [{ "reference", "what": "booked" | "moved" | "cancelled", "at" }],
  "coming": [ "…book bodies of coming bookings, when asked…" ],
  "practice": { "times", "hold", "book", "move", "cancel": true | false, "start" } }
```
- `waiting` is what the site did on its own while NI couldn't be reached, up to 50, oldest
  first, until NI settles each with a change. `state` is what the customer now expects.
- `seq` and `taken_at` of a `waiting` item: the last `seq` NI gave for it (0 for none), and when
  the customer did it. NI's answer may have been lost: it then settles the item with a change.
- `emailed` is every booking email that went out to a customer after `since`. `at` is the same
  instant as that change's `emailed_at`.
- `coming` is every booking still ahead, at the time its customer has, and also those ahead that
  were cancelled in the last 60 days, with `"state": "cancelled"`. NI asks for it when it is
  turned on, and once more when `mode` turns to `on`. It cancels only what is marked so: a
  booking left out stays.
- `practice`: `book` reads the times, holds and books the last open start under that
  reference; `finish` moves it to another open start and cancels it. The site saves nothing
  and emails nobody. NI answers practice references only while it is practicing.

### `changed`
`{ id, reference, seq, state: "booked" | "cancelled", start, end, tell, practice?: true }` →
`{ ok: true, applied, emailed, emailed_at? }`.

- The body is the whole truth about the booking, not a step. The site applies it when `seq` is
  higher than the one it has, else answers `applied: false`. When nothing is new in it for the
  customer (same state and start, and it wasn't waiting), it keeps the `seq`, sends no email and
  answers `applied: false`.
- With `tell`, the site emails the customer once: `cancelled` → cancelled; `booked` and it was
  waiting to be confirmed at the same start → booked; `booked` at another start → moved.
  Without `tell`, NI's owner told them already (or nothing changed for them).
- `applied` says the site has it now or had it already. `emailed: false` with `tell` means the
  email didn't go: NI sends the same `id` again, and only the email is tried again. An email
  that went is never sent twice. A reference the site doesn't know: `{ ok: true, applied: false, emailed: false, unknown: true }`.
- NI tries for 24 hours. After an answer that was lost it may send a change with nothing new
  in it, at a higher `seq`.

## Who tells whom

The site emails the customer, always. When the time isn't confirmed yet, that is a "we have
your request" email with no calendar button and no link; the usual "You're booked" email
follows once NI confirms.

The owner gets one email per booking:

- NI sends it, once NI has the booking. A customer's move or cancel is another, in the same
  mail conversation. What the owner does themselves sends nothing.
- For what a customer did while the two couldn't reach each other (a booking, a move, a
  cancel), the site sends it, with "Not confirmed yet" in a booking's or a move's subject. NI
  stays quiet when it settles that by itself. When it can't (two people for one hour), NI sends
  one email about the clash.
- With the mode `off` or `watch`, or while NI answers `off`, the site's own alerts are exactly
  as they are without NI.

Every owner email about a booking, from either side:

- has the header `References: <booking.{reference}@{host}>` (and the same `In-Reply-To`),
  with `{host}` as the owner typed it in NI, without `www.`; a move or a cancel repeats the
  first email's subject after `Re: `, so mail apps keep them together;
- from the site, has the text line `Booking reference: {reference} ({host})`: the reference NI
  knows, and the same host as above. NI's Leads reads that line, so one booking never makes
  two leads, and no other mail is passed over.
