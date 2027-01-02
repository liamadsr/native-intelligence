/**
 * Which workspaces have website chat: `SITE_CHAT_WORKSPACES`, their ids with
 * commas between, or `*` for everyone. Unset: nobody, and the public address
 * answers as if there were no chat. Server only.
 */
export function siteChatOn(workspaceId: string, env: Record<string, string | undefined> = process.env): boolean {
  const list = (env.SITE_CHAT_WORKSPACES ?? '').split(',').map((v) => v.trim()).filter(Boolean)
  return list.includes('*') || list.includes(workspaceId)
}
