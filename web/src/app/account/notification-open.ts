/**
 * What a notification click opens: a card in the chat (every way in opens a
 * card, lib/chat-cards/open-card.ts).
 *
 * `resolveNotificationDetailPanel` (notification-panel.ts) says what a
 * notification is about; this turns that into the card it opens. Every click
 * surface (the desktop's native banner, the work item panel's links) goes
 * through `openNotificationTarget`, so they can never drift on where a click
 * lands.
 *
 * Cross-workspace rule: a target in another workspace opens there. The card
 * request carries the workspace, and the tabs provider switches to it first
 * and puts the card in that workspace's chat, never against this one's data.
 */
import { openTarget, type OpenTarget } from '@/lib/chat-cards/open-card'
import { openAttachmentById } from '@/components/files/global-file-viewer'
import type { NotificationTarget } from './notification-panel'

/** The card a notification's target opens, or null for one nothing draws. */
export function notificationCardTarget(target: NotificationTarget): OpenTarget | null {
  switch (target.type) {
    case 'flow':
      return { type: 'flow', id: target.id, title: target.title, runId: target.runId ?? null }
    case 'mail':
      return { type: 'mail', folder: target.id, title: target.title }
    case 'sequence':
      return { type: 'sequence', id: target.id, title: target.title }
    case 'work_item':
      return { type: 'work_item', id: target.id, title: target.title }
    case 'team_board':
      return { type: 'team_board', id: target.id, title: target.title }
    case 'team_chat':
      return { type: 'team_chat', messageId: target.id }
    // A conversation itself (a meeting's guest waiting, 572): team chat on it.
    case 'team_chat_channel':
      return { type: 'team_chat', channelId: target.id }
    // Somebody waiting on the business's website (766): their chat.
    case 'website_chat':
      return { type: 'website_chat', id: target.id }
    case 'canvas':
      return { type: 'canvas', id: target.id, title: target.title || null }
    case 'spreadsheet':
      return { type: 'spreadsheet', id: target.id, title: target.title || null }
    // A deal or a table's row (754): its page, in its table.
    case 'data_row':
      return { type: 'data_row', id: target.id, title: target.title || null }
    // A GitHub notice (695): its pull request on the Reviews page.
    case 'github_pr':
      return { type: 'github_pr', id: target.id, title: target.title || null }
    case 'action':
    case 'capture':
    case 'document':
    case 'project':
    case 'initiative':
    case 'contact':
    case 'company':
      return { type: target.type, id: target.id, title: target.title }
    default:
      return null
  }
}

/**
 * Open what a notification is about, as a card. `foreignWorkspaceId`: the
 * notification's workspace when it is NOT the one on screen (null otherwise).
 * False when the target is nothing a card draws.
 */
export function openNotificationTarget(target: NotificationTarget, opts: { foreignWorkspaceId: string | null }): boolean {
  // A file (a comment on it, 711) opens in the viewer, read as the person reads it. Not across workspaces.
  if (target.type === 'attachment') {
    if (opts.foreignWorkspaceId) return false
    void openAttachmentById(target.id)
    return true
  }
  const card = notificationCardTarget(target)
  if (!card) return false
  // Team chat is one card: the one in the chat comes back, on the message.
  return openTarget(card, { from: 'notification', workspaceId: opts.foreignWorkspaceId, ...(card.type === 'team_chat' || card.type === 'website_chat' ? { reuse: true } : {}) })
}
