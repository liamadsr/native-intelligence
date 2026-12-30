/**
 * /api/account/team-chat/channels/[id]/messages (roadmap #7, migration 474)
 *   GET  ?before=<created_at> → { messages, threads, reactions, calls } a
 *        page of the channel's own messages (never a thread's replies),
 *        oldest first (the newest page without `before`), with the
 *        summaries of the threads under them, their reactions (migrations
 *        556, 557), and the calls a call's message shows, with who is in
 *        them (564).
 *   GET  ?around=<message id> → { messages, threads, reactions, calls,
 *        hasOlder, hasNewer } the page around one of the channel's own
 *        messages (a search hit, a notification, a link opened on an older
 *        message): a few before it, and on from it to the newest when that
 *        fits (hasNewer false: the page runs on unbroken to now), else as
 *        many after it as a page holds (hasNewer true: the view shows that
 *        page alone, with a way to the newest).
 *   GET  ?thread=<root id> → { messages, reactions } that thread's replies,
 *        oldest first, and their reactions.
 *   POST { body, mentions?, mentionsAgent?, records?, thread?, attachments?,
 *        clientId? } → { message } posted as the person. `mentions` are
 *        member ids (anyone not in the workspace is dropped). `records` are
 *        the records it @-mentions ([{ type, id, label }], migration 480):
 *        kept while "@label" is in the words and the person may read the
 *        record, stored on the message and written to the graph as its
 *        `mentions` edges (src/lib/team-chat/record-mentions.ts); anything
 *        else is dropped.
 *        A record the channel's readers can't all see (another member's
 *        private doc, say) is shared with the channel when the person may
 *        share it (src/lib/entity-access/share.ts, migration 492): the
 *        answer's `shared` lists the grants made (each one's id is what
 *        Undo deletes) and `shared_with` says who they reach ("#launch").
 *        `share: true` marks a post made by the Share to a channel action
 *        (its grants' source).
 *        `thread` (migration 556): a message of the thread it replies in
 *        (the database files it under the thread's root). `attachments`
 *        (555): the person's own uploads in this channel's folder of the
 *        team-chat-files bucket (src/lib/team-chat/files.ts), each checked
 *        against storage (its size is storage's, never the client's); with
 *        files, the words may be empty. `clientId`: the uuid the page minted
 *        for this send. A retry with the same one answers 200 with the
 *        message the first try made (`replayed`), and finishes what that try
 *        may not have (its mention edges, its shares, the agent's turn, the
 *        preview), none of it twice.
 *        When the message calls on the person's own agent
 *        (`mentionsAgent`, or "@<their assistant name>" in the words), its
 *        turn is requested after the answer (src/lib/team-chat/agent-turn.ts):
 *        the reply arrives in the channel (or the thread) as their agent,
 *        live. A message with a link asks for its preview after the answer
 *        (src/lib/team-chat/link-preview.ts): it arrives live too. Every
 *        message asks for its notifications after the answer
 *        (src/lib/team-chat/notify.ts, migration 560): the DM, the people it
 *        mentions, the thread's people, whoever set the channel to all.
 *        A share link to an email thread in the words (`/mail/s/<token>`,
 *        migration 646), posted by the link's OWNER, becomes a share in this
 *        channel or DM, read live (src/lib/email-share/bind.ts); the message
 *        carries it and draws its card. Anyone else's link stays plain text,
 *        and no link gets a preview.
 *        And it may start the workspace's chat_message loops
 *        (src/lib/flows/emit-chat-message.ts), after the answer too.
 * Reads and the post run as the person, under RLS; only the agent's turn,
 * the link preview and the loop check run with the service role.
 *
 * Support conversations (migration 715, kind 'support'):
 *   - our staff (src/lib/support-chat/access.ts) read one of another
 *     workspace's here (RLS lets them, for support conversations only), and
 *     post into it as themselves through 715's support_chat_post: words only
 *     (no files, mentions, records or threads), and its notification goes
 *     to the customer;
 *   - the customer posts as in a DM, minus what would reach past the
 *     conversation or into our side: no call on their agent, no record
 *     mentions or shares (715 refuses a grant to one), no email share, no
 *     thread (715 refuses one), no loops.
 */
import { inngest } from '@/lib/inngest/client'
import { hasIndexableChatFiles, TEAM_CHAT_FILES_POSTED } from '@/lib/drive/chat-file-text'
import { after, NextResponse, type NextRequest } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, notFound } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { DEFAULT_ASSISTANT_NAME, sanitizeAssistantName } from '@/lib/voice/assistant-name'
import {
  attachmentsFromStorage,
  getChannel,
  getMessage,
  listMessages,
  listMessagesAround,
  listThread,
  messageReactions,
  postMessage,
  threadSummaries,
  workspaceMemberIds,
} from '@/lib/team-chat/store'
import { checkUsageLimits } from '@/lib/ai/auth'
import { ownAgentJobOfTurn } from '@/lib/chat/own-agent-turn-job'
import { deliverTeamChatMention } from '@/lib/team-chat/agent-turn'
import { firstLink, requestLinkPreview } from '@/lib/team-chat/link-preview'
import { requestTeamChatNotify } from '@/lib/team-chat/notify'
import { emitChatMessage } from '@/lib/flows/emit-chat-message'
import { workspaceHasEventFlows } from '@/lib/flows/event-triggers'
import { teamChatErrorResponse } from '@/lib/team-chat/route-errors'
import { callViews } from '@/lib/team-calls/store'
import { fenceRecordMentions, syncMessageMentions } from '@/lib/team-chat/record-mentions'
import { tidyAttachments } from '@/lib/team-chat/files'
import { emailShareLinkTokens } from '@/lib/email-share/links'
import { bindEmailShareLinks, defaultBindDeps } from '@/lib/email-share/bind'
import { shareMentionedRecords } from '@/lib/entity-access/share'
import { dmOtherMember, isUuid, mentionsAssistantName, tidyBody, tidyMentionIds, TEAM_CHAT_MESSAGE_MAX } from '@/lib/team-chat/types'
import { isCustomerSupportView, isStaffSupportView } from '@/lib/support-chat/access'
import { postSupportMessage } from '@/lib/support-chat/store'

type Params = { params: Promise<{ id: string }> }

/** Ask for the chat_message loops a person's message may start. Never throws. */
async function requestChatMessageLoops(workspaceId: string, message: { id: string; channel_id: string }): Promise<void> {
  try {
    if (await workspaceHasEventFlows(getServiceClient(), { workspaceId, triggerType: 'chat_message' })) {
      await emitChatMessage({ workspaceId, messageId: message.id, channelId: message.channel_id })
    }
  } catch (err) {
    console.warn(`[team-chat] message=${message.id} loops not requested:`, err instanceof Error ? err.message : 'unknown')
  }
}

/** The calls a page's call messages show (migration 564). */
function callIdsOf(messages: ReadonlyArray<{ kind?: string; call_id?: string | null }>): string[] {
  return messages.flatMap((m) => (m.kind === 'call' && m.call_id ? [m.call_id] : []))
}

export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!isUuid(id)) return notFound()
  const before = request.nextUrl.searchParams.get('before') ?? undefined
  if (before !== undefined && Number.isNaN(Date.parse(before))) return badRequest('before must be a timestamp')
  const around = request.nextUrl.searchParams.get('around')
  if (around !== null && !isUuid(around)) return badRequest('around must be a message id')
  const thread = request.nextUrl.searchParams.get('thread')
  if (thread !== null && !isUuid(thread)) return badRequest('thread must be a message id')
  try {
    const channel = await getChannel(auth.supabase, id)
    if (!channel || (channel.workspace_id !== auth.workspaceId && !isStaffSupportView(channel, auth))) return notFound()
    if (thread) {
      const root = await getMessage(auth.supabase, thread)
      if (!root || root.channel_id !== id || root.thread_root_id) return notFound()
      const messages = await listThread(auth.supabase, thread)
      const reactions = await messageReactions(auth.supabase, [root.id, ...messages.map((m) => m.id)])
      return NextResponse.json({ root, messages, reactions })
    }
    if (around) {
      const page = await listMessagesAround(auth.supabase, id, around)
      if (!page) return notFound()
      const ids = page.messages.map((m) => m.id)
      const [threads, reactions, calls] = await Promise.all([
        threadSummaries(auth.supabase, ids),
        messageReactions(auth.supabase, ids),
        callViews(auth.supabase, callIdsOf(page.messages)),
      ])
      return NextResponse.json({ ...page, threads, reactions, calls })
    }
    const messages = await listMessages(auth.supabase, id, { before })
    const ids = messages.map((m) => m.id)
    const [threads, reactions, calls] = await Promise.all([
      threadSummaries(auth.supabase, ids),
      messageReactions(auth.supabase, ids),
      callViews(auth.supabase, callIdsOf(messages)),
    ])
    return NextResponse.json({ messages, threads, reactions, calls })
  } catch (err) {
    return teamChatErrorResponse(err, 'messages list')
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!isUuid(id)) return notFound()
  let input: Record<string, unknown>
  try {
    input = await request.json()
  } catch {
    return badRequest('Invalid JSON body')
  }
  const files = tidyAttachments(input.attachments, { channelId: id, userId: auth.user.id })
  if (Array.isArray(input.attachments) && input.attachments.length > files.length) return badRequest('A file isn’t one of yours in this channel')
  const typed = typeof input.body === 'string' ? input.body.trim() : ''
  // Files alone are a message; words, when there are any, are held to their cap.
  const body = typed ? tidyBody(input.body) : files.length > 0 ? '' : null
  if (body === null) return badRequest(`Write a message (up to ${TEAM_CHAT_MESSAGE_MAX.toLocaleString('en-US')} characters)`)
  const threadRootId = input.thread == null ? null : input.thread
  if (threadRootId !== null && !isUuid(threadRootId)) return badRequest('thread must be a message id')
  const clientId = input.clientId == null ? null : input.clientId
  if (clientId !== null && !isUuid(clientId)) return badRequest('clientId must be a uuid')
  try {
    const channel = await getChannel(auth.supabase, id)
    if (channel && isStaffSupportView(channel, auth)) {
      // Our staff, in a customer's support conversation: words only, as themselves (715's support_chat_post).
      if (files.length > 0 || !body) return badRequest('Write a message (files aren’t sent from our side yet)')
      if (threadRootId !== null) return badRequest('A support conversation has no threads')
      const messageId = await postSupportMessage(auth.supabase, { channelId: id, body, clientId: clientId as string | null })
      const message = await getMessage(auth.supabase, messageId)
      if (!message) return notFound()
      if (firstLink(message.body)) after(() => requestLinkPreview(message))
      after(() => requestTeamChatNotify(message.id))
      return NextResponse.json({ message, shared: [], shared_with: null }, { status: 201 })
    }
    if (!channel || channel.workspace_id !== auth.workspaceId) return notFound()
    const support = isCustomerSupportView(channel, auth)
    if (support && threadRootId !== null) return badRequest('A support conversation has no threads')
    const attachments = await attachmentsFromStorage(auth.supabase, files)
    if (attachments.length < files.length) return badRequest('A file didn’t finish uploading. Try attaching it again.')
    const mentions = await workspaceMemberIds(auth.supabase, auth.workspaceId, tidyMentionIds(input.mentions))
    const agentName = sanitizeAssistantName(auth.user.user_metadata?.assistant_name) ?? DEFAULT_ASSISTANT_NAME
    // "@Joseph Lee" is a teammate, not an agent called Joseph: the name check skips a member's name.
    const { data: names } = await auth.supabase.from('member').select('display_name').eq('workspace_id', auth.workspaceId)
    const memberNames = ((names ?? []) as Array<{ display_name: string | null }>).map((m) => m.display_name)
    // A support conversation never calls on the person's agent, and carries no records (715: nothing of theirs reaches our side).
    const mentionsAgent = !support && !!body && (input.mentionsAgent === true || mentionsAssistantName(body, agentName, memberNames))
    const scope = { workspaceId: auth.workspaceId, userId: auth.user.id }
    const recordMentions = support ? [] : await fenceRecordMentions(auth.supabase, scope, input.records, body)
    const { message, replayed } = await postMessage(auth.supabase, {
      workspaceId: auth.workspaceId,
      channelId: id,
      memberId: auth.member.id,
      body,
      mentions,
      mentionsAgent,
      recordMentions,
      threadRootId: threadRootId as string | null,
      attachments,
      clientId: clientId as string | null,
    })
    // Everything after the insert runs again on a retry of a send that went
    // through (`replayed`): the first try may have stored the message and
    // failed before these. Each is keyed by the message and safe to run twice:
    // the mention edges are synced to the stored list; a record the channel
    // already has a grant for isn't granted again; the agent's turn and the
    // preview are events whose ids are the message's, so a second send of
    // either is dropped. They read what was stored, never this request's body.
    // Share links in the words (migration 646): the author's OWN links become
    // shares here, the message carrying the first one (its card draws, live);
    // anyone else's stay plain text. Only on post, never on an edit: a replay
    // of a message edited since is not bound (its words are the edit's), any
    // other replay reuses what the first try made. The answer says why any of
    // the author's own links made no share (`email_share_unbound`).
    let emailShareUnbound: string[] = []
    if (!support && emailShareLinkTokens(message.body).length > 0 && !(replayed && message.edited_at)) {
      const bound = await bindEmailShareLinks(defaultBindDeps(), {
        workspaceId: auth.workspaceId,
        authorUserId: auth.user.id,
        authorMemberId: auth.member.id,
        channel,
        message,
      })
      if (bound.emailShareId) message.email_share_id = bound.emailShareId
      emailShareUnbound = bound.unbound
    }
    const unboundField = emailShareUnbound.length > 0 ? { email_share_unbound: emailShareUnbound } : {}
    const stored = message.record_mentions ?? []
    if (stored.length > 0) {
      await syncMessageMentions(auth.supabase, { ...scope, messageId: message.id, memberId: auth.member.id, records: stored })
    }
    const { shared, shared_with } = support
      ? { shared: [], shared_with: null }
      : await shareMentionedRecords(auth.supabase, {
          ...scope,
          memberId: auth.member.id,
          channel,
          records: stored,
          source: input.share === true ? 'channel_share' : 'mention',
        })
    if (firstLink(message.body)) after(() => requestLinkPreview(message))
    // Never in a support conversation (mentionsAgent is false there, 715).
    const agentChannel = channel.kind !== 'support' ? { ...channel, kind: channel.kind } : null
    if (message.mentions_agent && agentChannel) {
      const userId = auth.user.id
      const memberId = auth.member.id
      after(async () => {
        try {
          const svc = getServiceClient()
          let dmWith: string | null = null
          const other = channel.kind === 'dm' ? dmOtherMember(channel.dm_key, memberId) : null
          if (other) {
            const { data } = await svc.from('member').select('display_name').eq('id', other).eq('workspace_id', channel.workspace_id).maybeSingle<{ display_name: string | null }>()
            dmWith = other === memberId ? 'yourself (a note to self)' : (data?.display_name ?? null)
          }
          const outcome = await deliverTeamChatMention(svc, { message, channel: agentChannel, userId, dmWith })
          console.info(`[team-chat] mention channel=${channel.id} message=${message.id} outcome=${outcome}`)
        } catch (err) {
          console.error(`[team-chat] mention channel=${channel.id} message=${message.id} failed:`, err instanceof Error ? err.message : 'unknown')
        }
      })
    }
    // Its notifications, last (the event's id is the message's: a replay asks
    // once), then the chat_message loops it may start
    // (src/lib/flows/emit-chat-message.ts): a person's message only (this
    // route is the one writer of those), once per message (that event's id is
    // the message's too), and only when the workspace has such a loop.
    after(async () => {
      await requestTeamChatNotify(message.id)
      if (!support) await requestChatMessageLoops(auth.workspaceId, message)
    })
    // The words inside its files, for search and agents (migration 710): read
    // in the background, for the channel's readers only.
    if (hasIndexableChatFiles(attachments)) {
      after(async () => {
        try {
          await inngest.send({ name: TEAM_CHAT_FILES_POSTED, data: { messageId: message.id }, id: `team-chat-files-${message.id}` })
        } catch (err) {
          console.error(`[team-chat] file index request message=${message.id} failed:`, err instanceof Error ? err.message : 'unknown')
        }
      })
    }
    if (replayed) return NextResponse.json({ message, shared, shared_with, ...unboundField, replayed: true })
    // Why their agent can't answer is the asker's own business: here, in the
    // answer to their send. The channel only reads that it can't (agent-turn.ts).
    const refusal = message.mentions_agent && agentChannel ? await agentRefusal(auth.user.id, channel.workspace_id) : null
    return NextResponse.json({ message, shared, shared_with, ...unboundField, ...(refusal ? { agent_refusal: refusal } : {}) }, { status: 201 })
  } catch (err) {
    return teamChatErrorResponse(err, 'message post')
  }
}

/** The usage check's refusal of the turn this mention starts (planHomeTurn asks the same), or null. */
async function agentRefusal(userId: string, workspaceId: string): Promise<unknown> {
  try {
    await checkUsageLimits(userId, undefined, { chatgptPlan: true, workspaceId, ownAgent: ownAgentJobOfTurn({ reason: 'team_chat' }) ?? undefined })
    return null
  } catch (err) {
    return err instanceof Response && err.status === 429 ? await err.json().catch(() => null) : null
  }
}
