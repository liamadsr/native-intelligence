/**
 * The open email's way to unsubscribe, as the page gets it with the email
 * (fetchFullEmailThreadForClient). Client-safe.
 */

export type UnsubscribeWay = 'one_click' | 'mailto'

export interface UnsubscribeMethodOffer {
  /** one_click: the sender takes it by itself. mailto: an email does it. link: only the sender's own page does. */
  kind: UnsubscribeWay | 'link'
  /** What the tap is held to: the route sends nothing when the way has changed since. */
  key: string
  /** The sender's host, for the button's title. */
  host: string
  /** The page to open: `link` only. */
  url?: string
}

export interface UnsubscribeOffer extends UnsubscribeMethodOffer {
  /** Who the list email is from. */
  sender: { name: string | null; email: string }
  /** Already unsubscribed from this list, and by which way. */
  done: { way: UnsubscribeWay; at: string } | null
}

/** What POST threads/[threadId]/unsubscribe answers. */
export type UnsubscribeAnswer =
  | { ok: true; way: UnsubscribeWay; at: string }
  | {
      ok: false
      reason: 'no_answer' | 'permission' | 'mailbox' | 'changed' | 'nothing_offered' | 'suspicious'
      provider?: 'google' | 'microsoft'
      mailbox?: string | null
      /** `changed`: the way it offers now. */
      offer?: UnsubscribeMethodOffer
    }

const SENDER_LETTERS = 40

/** The sender as the button and its messages name them: the shown name, else the address. */
export function unsubscribeSender(sender: UnsubscribeOffer['sender']): string {
  const name = sender.name?.replace(/\s+/g, ' ').trim() || sender.email
  const letters = [...name]
  return letters.length > SENDER_LETTERS ? `${letters.slice(0, SENDER_LETTERS).join('').trimEnd()}…` : name
}
