// Whether a person's Studio export may run on our server: STUDIO_SERVER_EXPORT (deploy/app/.env.example). Empty is
// on, as before: the editor exports on the person's computer when it can and on the server otherwise, and the agent's
// export_studio_video renders on the server. `off`: a person's export runs on their own computer only, in the desktop
// app (job-contract.ts `local-export`), and never on the server:
//   - the editor's export with no `where: 'computer'` is refused (SERVER_EXPORT_OFF), and so is "Finish on the
//     server" (local-jobs.ts moveToServer); the Export dialog draws neither (bootstrap's `serverExport`);
//   - the agent's export is queued for the person's computer when its app is open there (agentExport, media.ts),
//     and is refused with a sentence saying so otherwise.
// The worker's other jobs (imports, stills, thumbnails, transcription, the agent's motion ads, reels and formats) are
// not touched. The owner turns it off once a signed desktop release carries the Studio's FFmpeg
// (desktop/docs/next-release.md): before that no computer can export.
type Env = Record<string, string | undefined>

/** True unless STUDIO_SERVER_EXPORT is `off` (any case, spaces around it ignored). Pure over the env. */
export function serverExportOn(env: Env = process.env): boolean {
  return (env.STUDIO_SERVER_EXPORT ?? '').trim().toLowerCase() !== 'off'
}

/** What a refused server export says (the editor shows it as is). */
export const SERVER_EXPORT_OFF = 'Exports are made in the Native Intelligence app on your computer, not on our server.'
