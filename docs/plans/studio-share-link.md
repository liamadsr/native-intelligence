# Share a Studio video by link

Liam, 11-30: "I want to add a feature where you can share a recording from Studio without having to export and
manually share a file, like a link, and you should be able to set its setting to public vs. private the same way
you can share a capture with your team or external. It should use the same sharing settings, not something new."

## What exists (read before this plan)

Captures and documents share through one system, and a Studio video becomes a third kind in it, nothing beside it:

- `public.share` (029, policies rebuilt in 447): `shareable_type` / `shareable_id`, `share_type` link | email,
  `access_level`, `expires_at`, `is_active`, one active link per item, `share_token`. RLS: `share_target_visible`
  (what a member may write) and `private.share_link_opens` (whether a link opens); a guard trigger keeps a share's
  item, owner and token fixed and a switched-off link off.
- `GET/POST /api/account/shares`, `PATCH/DELETE /api/account/shares/[id]`, the public `GET /api/share/[token]`,
  the page `/s/[token]` (`shared-view-client.tsx`), `src/lib/share-target.ts` (the app's copy of `share_link_opens`).
- The Share dialog (`share-dialog.tsx`): Public Link (on/off, copy, Can view / Can comment, Expires), Share with
  People (an email share: that person signs in and only that address opens it), and `EntityAccessSection` (grants,
  shown only for a private item).
- What captures offer, in the owner's words "your team or external": a capture is the team's in the app (its
  visibility), and goes outside by a public link (anyone with it) or an email share (one named person, signed in).
  Captures have no share from a card in a list: the dialog is opened from the capture's own header only.
- Shares are listed in the dialog only (and read by notifications by `shareable_type`). No view counting exists for
  captures, so none is added.
- The Studio: tables are service-role only (620), every non-guest member's (`requireStudio`); there is no private
  Studio video. Files are `studio_blob`s kept as 32 MB parts and served through the app with byte ranges
  (`files.ts serveBlob`). Exports (`exports/<job>/<attempt>/video.mp4`) are swept after 30 days (`sweep.ts`).

## 1. Which video a link plays

**Changed 11-30 by the owner's decision.** Liam: "for the export I don't even think we should have a backend export
option, it's too heavy." So nothing in the share path renders on our server. (The first build queued a server export
on share; that is gone.) Built:

- **A finished export of the current cut, whoever made it**: one made on a Mac and uploaded for sharing, or a server
  export while that path still exists. Making the link (the Public Link switch, or an email share) takes it at once.
- **Otherwise, in the desktop app**: the dialog starts the person's own export on their Mac, saved where they choose
  and **uploaded for sharing** (`src/components/studio/ui/share-render-local.ts`, the desktop app's local export with
  `upload: true`; never the Export dialog's fallback to the server). The share is made naming that job, and the link
  says **"Preparing this video…"** and refreshes itself until the upload lands. If the upload fails (the file kept on
  the Mac), the link and the dialog say "It could not be uploaded for sharing."
- **Otherwise, in a browser**: no share is made (409 `NEEDS_RENDER`). The dialog says "A shared video is made in the
  Mac app: open this video in the Studio there and share it", and the Share button's tooltip says so too.
- **"Update to the current cut"** works the same way: a fresh export if there is one, else this Mac's export. The link
  keeps playing the old render until the new one is ready. In a browser it isn't offered while nothing fresh exists.
- Only the person's own Mac export of this video can be attached (not someone else's, another video's, or a server job).
- State: `studio_record`, collection `share-renders`, key = share id: `{ current?: {jobId, key, digest},
  next?: {jobId, digest}, failed? }` (the Studio's own service-role store: no column on `share`).

## 2. Retention

- The rendered MP4 the link plays is an ordinary export blob. The sweep's export step (3–4) skips every key that an
  **active, unexpired** share's render names (`current` and `next`), so it lives as long as the link.
- Once revoked (or expired, or the video trashed), nothing names it, and the usual rule applies: it is removed on
  the first sweep after it is 30 days old. A render replaced by "Update" follows the same rule.
- Cost: one MP4 per shared video while shared (e.g. 1080p, 3 min ≈ 100–300 MB), counted in the workspace's Studio
  space (50 GB default) like any export. No copies are made.

## 3. Playback on the public page

- `/s/<token>` renders a video player for a Studio video. Its source is
  `/api/share/<token>/video?e=<expiry>&s=<signature>`: an HMAC over (token, expiry), valid **10 minutes**,
  re-issued whenever the page loads (and the page refreshes it before it runs out). The key is derived from the
  service role key with a domain string: no new setting.
- Every request (each range request a `<video>` makes) checks the signature and expiry, **then reads the share again**
  (active, not expired, item opens, Studio still switched on), then streams with `serveBlob` (Range, 206, the
  parts fetched from Storage on the server). Storage's own links never reach the browser.
- No download: served inline with `controlsList="nodownload"` and no download button (captures offer no file
  download either). Poster: the video's thumbnail through `/api/share/<token>/poster` under the same check.
- Captions: the Studio burns its captions into the render, so they play as they look in the Studio. No separate
  text track.
- Mobile: `playsInline`, the player fills the width, the page's existing layout.

## 4. Access

- **Private (team):** the default, no public link. The video is the team's in the Studio, as a capture is in the
  app: sign-in and a non-guest membership of the workspace (`requireStudio`). An **email share** opens only for that
  signed-in address, exactly as a capture's.
- **Public:** the Public Link switch: anyone with the link.
- **Revoke** (the switch off, or ✕ on an email share): the next request of the player is refused (every request
  re-reads the share), so playback stops at once; the signed URL only carries an expiry, never access.
- Trashing the video switches its links off (a trigger in 728, as 447 does for a capture going private).
- **Can comment** is not offered for a video (comments are keyed by `commentable_type`, which has no Studio kind):
  the Access select shows Can view only.

## 5. The Studio entry point

- A **Share** button in the Studio header, beside Export, opening the SAME `ShareDialog`
  (`shareableType="studio_video"`). The dialog adds one block for a video: what the link plays (Preparing / Ready /
  Update to the current cut).
- Not on cards in Drive or the Studio list: captures don't have that.

## 6. Data model: migration 728 (`728_studio_share_links.sql`)

Additive, its own `begin; … commit;` (apply it **WITHOUT** `--single-transaction`):

- widen `share_shareable_type_check` to `('capture', 'document', 'studio_video')` (drop and re-add, NOT VALID is
  not needed: every row already passes);
- `share_target_visible` and `private.share_link_opens`: a `studio_video` branch (the video in the workspace, not in
  the trash; to write, a non-guest member);
- a trigger on `studio_video`: archiving switches off its active shares.

Before 728 is applied, making a Studio video's share is answered with a plain refusal ("Sharing Studio videos needs
an update to the database"), and every other share works as today. No new settings.

## 7. Risks

- Large files: served in ranges from 32 MB parts through the app; each request costs one share read and one Storage
  fetch. Fine at today's scale; a CDN in front would be the next step.
- The Mac export: a share waits for the person's own computer to export and upload; a Mac that sleeps or quits
  leaves the link "Preparing" (the Export dialog's Continue picks it up). No server queue is involved.
- Abuse of public links: tokens are 131 bits; the video route is rate limited per IP like the share comments route;
  no indexing (the page's robots tag); revoke and expiry act at once.

## Built (11-30)

As planned above, with these details:

- `src/lib/studio/server/share-render.ts`: the render state; a finished export of the current cut, or the person's Mac
  export named by its job (§1). It never queues a job.
- `src/lib/studio/server/share-video.ts` (who may share; the signed playback address),
  `share-stream.ts` (the video and poster routes' check, rate limited per address), and
  `src/app/s/[token]/shared-video-client.tsx` (the player). While a video plays, the page reads the share again
  every 20 s, so a revoked link stops even on what the browser has already buffered.
- An emailed video share notifies its recipient through the share (`target_type 'share'`), since notifications have
  no Studio kind.
- `/dev/shared-video` (dev only): the real player with a made-up token, for a browser check without 728.

## Checked in a browser (local dev server, the test account, 11-30)

The dev project does not have 728 (and it was not applied there), so the whole flow was checked in two parts.

| | |
| --- | --- |
| The Studio header: Share beside Export | ![Header](studio-share-link/5-studio-header.jpg) |
| The same Share dialog: public link, people, view only | ![Dialog](studio-share-link/6-share-dialog.jpg) |
| Before 728: turning the link on is refused in a sentence | ![Before 728](studio-share-link/7-before-728.jpg) |
| The public page while the render is made: it turns into the player by itself | ![Preparing](studio-share-link/1-preparing.jpg) |
| Playing (no download in the menu) | ![Playing](studio-share-link/2-playing.jpg) |
| Revoked while playing | ![Revoked](studio-share-link/3-revoked.jpg) |
| A phone | ![Phone](studio-share-link/4-phone.jpg) |

The public page shots are `/dev/shared-video`, with the share API answered in the browser. The test video made for
the Studio shots was trashed afterwards.

**Not proven in a browser:** the server end to end on a database with 728: a real Mac export uploaded for a link,
playback through the real stream route, revoking it, and a signed-in team member. The tests cover those rules
(`share-render.test.ts`, `share-stream.test.ts`, `shares/__tests__/studio-video.test.ts`, `migration-728.test.ts`).

After the 11-30 change to local exports, the dialog's two video cases (a browser saying "made in the Mac app", the
Mac app starting its export) are covered by `share-dialog-video.test.tsx` and `share-render-local.test.ts`; the
desktop app's real export and upload from the Share dialog is not proven (no Mac here).
