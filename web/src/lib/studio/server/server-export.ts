// A person's Studio export never runs on our server. It runs on their own computer, in the desktop app
// (job-contract.ts `local-export`), or not at all. The Studio worker shares the server with the app, so a render
// there slows the app down for everyone (Liam, 11-30: "for the export I don't even think we should have a backend
// export option, it's too heavy"; 12-10: it "should not even be possible"). There is no switch and no fallback:
//   - nothing queues a server `export` (jobs.ts queueJob refuses the kind), whoever asks: the editor, the agent's
//     export_studio_video (media.ts agentExport: the person's computer, or NEEDS_APP), or an old page's "Finish on the
//     server" (its route is gone);
//   - no server worker is handed one (jobs.ts claimJob), so one queued before this change is never rendered: the
//     sweep ends it (jobs.ts endServerExports), saying so.
// Server exports finished before this change are still read, listed, downloaded and shared like any other.
// The worker's other jobs (imports, stills, thumbnails, transcription, checks, the agent's motion ads and reels)
// are not touched here.

/** What an export asked of our server answers (the editor shows it as is). */
export const SERVER_EXPORT_OFF = 'Exports are made in the Native Intelligence app on your computer, not on our server.'

/** What a server export still queued from before ends with (jobs.ts endServerExports). */
export const SERVER_EXPORT_ENDED = 'Exports no longer run on our server. Export the video again in the Native Intelligence app on your computer.'
