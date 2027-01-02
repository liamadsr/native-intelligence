/**
 * Which workspaces have website chat: `SITE_CHAT_WORKSPACES`, their ids with
 * commas between, or `*` for everyone. Unset: nobody, and the public address
 * answers as if there were no chat. Server only.
 */
export function siteChatOn(workspaceId: string, env: Record<string, string | undefined> = process.env): boolean {
  return listed(env.SITE_CHAT_WORKSPACES, workspaceId)
}
/** The same for counting that website's visitors (src/lib/site-visits): `SITE_VISITS_WORKSPACES`. It is in the chat's line, so it needs the chat too. */
export function siteVisitsOn(workspaceId: string, env: Record<string, string | undefined> = process.env): boolean {
  return listed(env.SITE_VISITS_WORKSPACES, workspaceId) && siteChatOn(workspaceId, env)
}
function listed(setting: string | undefined, workspaceId: string): boolean {
  const list = (setting ?? '').split(',').map((v) => v.trim()).filter(Boolean)
  return list.includes('*') || list.includes(workspaceId)
}
