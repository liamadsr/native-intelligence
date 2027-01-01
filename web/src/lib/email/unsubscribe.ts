import { buildRawEmail } from '@/lib/crm/email-client'
import { ensurePublicMcpUrl } from '@/lib/mcp-client/url-guard-dns'
import { isGmailPermissionRefusal, providerErrorCode } from './gmail-permission'
import { mailingListKey, unsubscribeMethod, unsubscribeMethodKey, unsubscribeOfferKey, unsubscribeOfferOf } from './list-unsubscribe'
import { plainTextToHtml } from './plain-text-to-html'
import { GMAIL_API, GRAPH_API } from './provider-drafts'
import { gmailHeaderValue, type GmailMetadata } from './thread-headers'
import { mailboxAddresses } from './reply-policy'
import { mailboxesForThread, type LiveMailbox } from './thread-mailbox'
import { rememberUnsubscribe } from './unsubscribe-memory'
import type { UnsubscribeMethodOffer } from './unsubscribe-offer'

/**
 * Unsubscribe from a mailing list by its List-Unsubscribe header (RFC 2369),
 * for the agent's unsubscribe_thread (GEN-1166) and the open email's
 * Unsubscribe button (its route, threads/[threadId]/unsubscribe). The header is read live from
 * the thread's newest message that carries it, in the thread's OWN mailbox
 * (./thread-mailbox.ts). The ways, best first:
 *   one_click  RFC 8058: the sender says List-Unsubscribe-Post:
 *              List-Unsubscribe=One-Click, so a POST of exactly that to its
 *              https link unsubscribes, with no page to read and no cookie,
 *              login or redirect. The link is the sender's, so it goes through
 *              the outbound-URL guard (https only, no private or local
 *              address, ../mcp-client/url-guard-dns.ts) and redirects are not
 *              followed.
 *   mailto     an email to the list's unsubscribe address, sent from the
 *              thread's own mailbox (the subject and body the link names, else
 *              "unsubscribe"). Nothing is logged to the CRM.
 *   link       only an https page: Native Intelligence never opens a sender's page, so the
 *              person gets the link to open themselves.
 * This leaves Native Intelligence (an HTTP call to the sender, or a sent email), so the tool
 * that calls it waits for the person's approval card, and the button's tap is the person's own.
 * Unsubscribing never archives. It is remembered (./unsubscribe-memory.ts), whoever did it.
 */

export * from './list-unsubscribe'

// ---------------------------------------------------------------------------
// The header, live from the thread's mailbox
// ---------------------------------------------------------------------------

export interface ListHeaders {
  listUnsubscribe: string
  listUnsubscribePost: string
  /** Who the list mail is from (the From line, as sent). */
  from: string
  /** Which list it is (mailingListKey), when the message says. */
  list?: string | null
}

/** The newest received Gmail message's list headers, or null (no thread, or no List-Unsubscribe). */
async function gmailListHeaders(token: string, threadId: string): Promise<ListHeaders | null | 'not_found'> {
  const params = ['format=metadata', 'metadataHeaders=List-Unsubscribe', 'metadataHeaders=List-Unsubscribe-Post', 'metadataHeaders=From', 'metadataHeaders=List-Id'].join('&')
  const res = await fetch(`${GMAIL_API}/threads/${encodeURIComponent(threadId)}?${params}`, { headers: { Authorization: `Bearer ${token}` } })
  if (res.status === 400 || res.status === 404) return 'not_found'
  if (!res.ok) throw new Error(`Gmail thread read error: ${res.status}`)
  const messages = (((await res.json()) as { messages?: GmailMetadata[] }).messages ?? []).filter((m) => typeof m?.id === 'string')
  if (!messages.length) return 'not_found'
  const time = (m: GmailMetadata) => Number(m.internalDate ?? 0) || 0
  const received = [...messages]
    .sort((a, b) => time(b) - time(a))
    .filter((m) => !(m.labelIds ?? []).some((l) => l === 'SENT' || l === 'DRAFT'))
  const listed = received.find((m) => gmailHeaderValue(m, 'List-Unsubscribe'))
  if (!listed) return null
  return {
    listUnsubscribe: gmailHeaderValue(listed, 'List-Unsubscribe'),
    listUnsubscribePost: gmailHeaderValue(listed, 'List-Unsubscribe-Post'),
    from: gmailHeaderValue(listed, 'From'),
    list: mailingListKey(gmailHeaderValue(listed, 'List-Id'), mailboxAddresses(gmailHeaderValue(listed, 'From'))[0]),
  }
}

/** The newest received Outlook message's list headers (the newest few are read), or null. */
async function outlookListHeaders(token: string, conversationId: string): Promise<ListHeaders | null | 'not_found'> {
  const params = new URLSearchParams({
    $filter: `conversationId eq '${conversationId.replace(/'/g, "''")}'`,
    $select: 'id,isDraft,receivedDateTime',
    $top: '100',
  })
  // Every page: Graph orders a conversationId filter as it likes, so the newest may be on any of them.
  const messages: Array<{ id: string; isDraft?: boolean; receivedDateTime?: string }> = []
  let url: string | null = `${GRAPH_API}/messages?${params}`
  while (url) {
    const res: Response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (res.status === 400 || res.status === 404) return 'not_found'
    if (!res.ok) throw new Error(`Outlook thread read error: ${res.status}`)
    const data = (await res.json()) as { value?: Array<{ id?: string; isDraft?: boolean; receivedDateTime?: string }>; '@odata.nextLink'?: string }
    messages.push(...(data.value ?? []).filter((m): m is { id: string; isDraft?: boolean; receivedDateTime?: string } => typeof m?.id === 'string'))
    url = data['@odata.nextLink'] ?? null
  }
  if (!messages.length) return 'not_found'
  const newest = messages.filter((m) => !m.isDraft).sort((a, b) => (b.receivedDateTime ?? '').localeCompare(a.receivedDateTime ?? '')).slice(0, 10)
  for (const message of newest) {
    const one = await fetch(`${GRAPH_API}/messages/${encodeURIComponent(message.id)}?$select=internetMessageHeaders,from`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!one.ok) continue
    const data = (await one.json()) as {
      internetMessageHeaders?: Array<{ name?: string; value?: string }>
      from?: { emailAddress?: { address?: string; name?: string } }
    }
    const header = (name: string) => data.internetMessageHeaders?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? ''
    if (!header('List-Unsubscribe')) continue
    const sender = data.from?.emailAddress
    return {
      listUnsubscribe: header('List-Unsubscribe'),
      listUnsubscribePost: header('List-Unsubscribe-Post'),
      from: sender?.name && sender.address ? `${sender.name} <${sender.address}>` : sender?.address ?? '',
      list: mailingListKey(header('List-Id'), sender?.address),
    }
  }
  return null
}

export interface ThreadListHeaders {
  mailbox: LiveMailbox
  headers: ListHeaders | null
}

/**
 * The thread's mailbox and its list headers (null when it carries none), or null when no mailbox
 * holds the thread. `accountId`: only that mailbox (the open email's), so two can't be mixed up.
 */
export async function readThreadListHeaders(userId: string, workspaceId: string, threadId: string, accountId?: string | null): Promise<ThreadListHeaders | null> {
  for await (const mailbox of mailboxesForThread(userId, threadId, { workspaceId, ...(accountId ? { accountId } : {}) })) {
    const headers = mailbox.provider === 'google'
      ? await gmailListHeaders(mailbox.token, threadId)
      : await outlookListHeaders(mailbox.token, threadId)
    if (headers === 'not_found') continue
    return { mailbox, headers }
  }
  return null
}

// ---------------------------------------------------------------------------
// Unsubscribing
// ---------------------------------------------------------------------------

/** How long a sender's one-click endpoint gets to answer. */
const ONE_CLICK_TIMEOUT_MS = 10_000

export type UnsubscribeOutcome =
  | { ok: true; method: 'one_click' | 'mailto'; target: string }
  | { ok: false; reason: 'link_only'; url: string }
  | { ok: false; reason: 'no_header' | 'not_found' | 'changed'; error: string; offer?: UnsubscribeMethodOffer }
  | {
      ok: false
      reason: 'refused'
      error: string
      /** The sender's link gave no good answer, the mailbox may not send, or the mailbox gave none. */
      cause: 'no_answer' | 'permission' | 'mailbox'
      mailbox?: { provider: LiveMailbox['provider']; email: string | null }
    }

/** The mailbox's provider refused, or didn't answer, the unsubscribe email. */
class MailboxRefusal extends Error {
  constructor(message: string, readonly permission: boolean) {
    super(message)
  }
}
/** The sender's one-click link refused, or didn't answer. */
class NoAnswer extends Error {}

export interface UnsubscribeDeps {
  fetch?: typeof fetch
  /** The outbound-URL guard; throws on a refusal. */
  guardUrl?: (url: string) => Promise<URL>
  /**
   * The way the person's card showed (unsubscribeMethodKey): anything else
   * the list offers now is refused, unsent. Absent when the card couldn't
   * read the list's headers (it said so).
   */
  pinned?: string | null
  /** The same, as the open email's button holds it (unsubscribeOfferKey). */
  pinnedOffer?: string | null
  /** The open email's mailbox: the only one read and sent from. */
  accountId?: string | null
  /** Remembers it, so the email says so from now on (./unsubscribe-memory.ts). Never throws. */
  remember?: typeof rememberUnsubscribe
}

/** RFC 8058: POST `List-Unsubscribe=One-Click` to the link, no redirect followed. */
async function oneClick(url: string, deps: UnsubscribeDeps): Promise<void> {
  let res: Response
  try {
    const safe = await (deps.guardUrl ?? ensurePublicMcpUrl)(url)
    res = await (deps.fetch ?? fetch)(safe.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
      redirect: 'manual',
      signal: AbortSignal.timeout(ONE_CLICK_TIMEOUT_MS),
    })
  } catch (err) {
    throw new NoAnswer(err instanceof Error ? err.message : "The sender's unsubscribe link didn't answer")
  }
  // A 3xx is the sender's confirmation page: the POST itself was taken.
  if (res.status >= 400 || res.status === 0) throw new NoAnswer(`The sender's unsubscribe link answered ${res.status || 'nothing'}`)
}

/** The unsubscribe email, from the thread's own mailbox. */
async function sendMailto(mailbox: LiveMailbox, mail: { to: string; subject: string; body: string }, deps: UnsubscribeDeps): Promise<void> {
  const doFetch = deps.fetch ?? fetch
  if (mailbox.provider === 'google') {
    const raw = buildRawEmail({
      from: mailbox.email ?? 'me',
      to: [mail.to],
      subject: mail.subject,
      bodyHtml: plainTextToHtml(mail.body),
      bodyText: mail.body,
    })
    const res = await doFetch(`${GMAIL_API}/messages/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mailbox.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
    })
    if (!res.ok) throw new MailboxRefusal(`Gmail send error: ${res.status}`, isGmailPermissionRefusal(res.status, await providerErrorCode(res)))
    return
  }
  const res = await doFetch(`${GRAPH_API}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mailbox.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: mail.subject,
        body: { contentType: 'Text', content: mail.body },
        toRecipients: [{ emailAddress: { address: mail.to } }],
      },
      saveToSentItems: true,
    }),
  })
  if (!res.ok) throw new MailboxRefusal(`Outlook send error: ${res.status}`, res.status === 403)
}

/**
 * Unsubscribe the thread's mailbox from its list, the best way its newest
 * list message offers. Never throws.
 */
export async function unsubscribeFromThread(
  userId: string,
  workspaceId: string,
  threadId: string,
  deps: UnsubscribeDeps & { read?: typeof readThreadListHeaders } = {},
): Promise<UnsubscribeOutcome> {
  let mailbox: LiveMailbox | null = null
  try {
    const found = await (deps.read ?? readThreadListHeaders)(userId, workspaceId, threadId, deps.accountId)
    if (!found) return { ok: false, reason: 'not_found', error: 'No mailbox connected to this workspace holds this thread.' }
    mailbox = found.mailbox
    const method = found.headers ? unsubscribeMethod(found.headers.listUnsubscribe, found.headers.listUnsubscribePost) : null
    const changed = (deps.pinned && (!method || unsubscribeMethodKey(method) !== deps.pinned)) || (deps.pinnedOffer && method && unsubscribeOfferKey(method) !== deps.pinnedOffer)
    if (changed) {
      return {
        ok: false,
        reason: 'changed',
        error: "The list's unsubscribe changed since the card was made (a newer message on the thread), so nothing was sent. Tell the person; they can ask again.",
        ...(method && deps.pinnedOffer ? { offer: unsubscribeOfferOf(method) } : {}),
      }
    }
    if (!method) {
      return { ok: false, reason: 'no_header', error: 'This sender offers no unsubscribe link (no List-Unsubscribe header). Mute or archive the thread instead.' }
    }
    if (method.kind === 'link') return { ok: false, reason: 'link_only', url: method.url }
    const remember = () => (deps.remember ?? rememberUnsubscribe)({ userId, accountId: found.mailbox.accountId, list: found.headers?.list ?? null, way: method.kind === 'mailto' ? 'mailto' : 'one_click' })
    if (method.kind === 'one_click') {
      await oneClick(method.url, deps)
      await remember()
      return { ok: true, method: 'one_click', target: new URL(method.url).hostname }
    }
    await sendMailto(found.mailbox, method, deps)
    await remember()
    return { ok: true, method: 'mailto', target: method.to }
  } catch (err) {
    return {
      ok: false,
      reason: 'refused',
      error: err instanceof Error ? err.message : 'Unsubscribing failed.',
      cause: err instanceof NoAnswer ? 'no_answer' : err instanceof MailboxRefusal && err.permission ? 'permission' : 'mailbox',
      ...(mailbox ? { mailbox: { provider: mailbox.provider, email: mailbox.email } } : {}),
    }
  }
}
