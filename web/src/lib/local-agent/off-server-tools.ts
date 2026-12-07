/**
 * The tools a job never gets when it thinks off our servers (S2): on the model
 * on the person's computer (models-and-jobs phase 4) or on their own Claude
 * Code (phase 5). Each one sends something outside the workspace without
 * anyone holding it, and the page promises such a job can't send anything or
 * reach the web (job-row.tsx LOCAL_MODEL_NOTE, OWN_AGENT_NOTE):
 *
 *   - eve's web tools: `web_fetch` GETs any public address the model writes
 *     (its path and query can carry workspace text); `web_search` sends the
 *     model's query to the search provider;
 *   - the board's status changes: `update_action`, `complete_action` and
 *     `create_actions_batch` each emit the status change that fires the
 *     person's flows (an http_post webhook to the address they configured,
 *     with the action's text in its body) and a pushed action's tracker echo
 *     (Asana, Jira, Linear), with no one in between;
 *   - Google's URL inspection: an address the model writes, sent to Google
 *     under the person's account (it is free, so not held for a turn nobody
 *     is in, unlike the SEO data provider's paid lookups, which
 *     seo/access.ts refuses for every unattended run already).
 *
 * Applied twice for each engine, as EVE_ONLY_TOOLS is for a background job:
 *   - a computer's model: the local-model route never offers them to the
 *     computer (local-model-wire.ts cleanChatRequest), and refuses an answer
 *     that calls one (checkChatReply: a tool the request didn't offer);
 *   - the person's own coding agent: never listed (background-tools.ts
 *     backgroundToolEntries, search_tools) and refused when called.
 *
 * What such a job keeps, and why it holds: reads (the person's own connected
 * accounts read with structured filters, the cloud browser's current page
 * read without navigating), email DRAFTS (saved, never sent), documents and
 * proposed edits, notes (all inside the workspace); a contact it creates is
 * held from HubSpot until a person edits it (unattended runs,
 * tools/index.ts `unattended`); the SEO data provider's paid lookups are
 * refused for it (seo/access.ts). Everything that sends, shares, publishes,
 * deletes or builds an automation is outside every work run's ceiling
 * (agent-run/types.ts WORK_RUN_EXCLUDED_TOOLS). Pure.
 */
export const OFF_SERVER_WITHHELD_TOOLS: ReadonlySet<string> = new Set([
  // Web access (eve's own tools).
  'web_fetch',
  'web_search',
  // Status changes: the person's flows (webhooks) and a pushed action's tracker echo.
  'update_action',
  'complete_action',
  'create_actions_batch',
  // An address the model writes, to Google under the person's account.
  'get_url_inspection',
])

/** True when a job off our servers may not call this tool. Pure. */
export function withheldOffServer(name: string): boolean {
  return OFF_SERVER_WITHHELD_TOOLS.has(name)
}

/**
 * What a chat turn on the model on the person's computer is never offered
 * (docs/plans/models-and-jobs.md, "Built: conversations on a local model"):
 * the off-server tools above, and the cloud browser's two tools that go to
 * an address the model writes (opening a page, running a browser task).
 * Reading the page already open stays. Everything else that leaves the
 * workspace is held as a card for the person (the chat's tool route).
 */
export const LOCAL_CHAT_WITHHELD_TOOLS: ReadonlySet<string> = new Set([...OFF_SERVER_WITHHELD_TOOLS, 'open_browser', 'run_browser_task'])

/** True when a chat turn on the computer's model may not call this tool. Pure. */
export function withheldOnLocalChat(name: string): boolean {
  return LOCAL_CHAT_WITHHELD_TOOLS.has(name)
}
