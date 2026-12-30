import { createHash } from 'node:crypto'
import type { UnsubscribeMethodOffer } from './unsubscribe-offer'

/**
 * Reading a mailing list's own headers (RFC 2369, RFC 8058, RFC 2919): the way
 * it offers to unsubscribe, which list it is, and what the open email's
 * Unsubscribe button gets of it. Pure, and no request of its own.
 */

export type UnsubscribeMethod =
  | { kind: 'one_click'; url: string }
  | { kind: 'mailto'; to: string; subject: string; body: string }
  | { kind: 'link'; url: string }

/** The links in a List-Unsubscribe header: `<https://…>, <mailto:…>`, in order. */
export function listUnsubscribeLinks(header: string): { https: string[]; mailto: string[] } {
  const https: string[] = []
  const mailto: string[] = []
  for (const [, inner] of header.matchAll(/<\s*([^>]+?)\s*>/g)) {
    const link = inner.replace(/\s+/g, '')
    if (/^https:\/\//i.test(link)) https.push(link)
    else if (/^mailto:/i.test(link)) mailto.push(link)
  }
  return { https, mailto }
}

/** Whether List-Unsubscribe-Post offers RFC 8058 one-click. */
export function offersOneClick(postHeader: string): boolean {
  return /(^|[\s;,])List-Unsubscribe\s*=\s*One-Click($|[\s;,])/i.test(postHeader.trim())
}

/** A mailto link as an address, subject and body, or null when it names no single plain address. */
export function parseMailto(link: string): { to: string; subject: string; body: string } | null {
  const match = /^mailto:([^?]*)(?:\?(.*))?$/i.exec(link.trim())
  if (!match) return null
  let to: string
  try {
    to = decodeURIComponent(match[1]).trim()
  } catch {
    return null
  }
  // One plain address: never a list, a display name or a header line.
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(to)) return null
  const params = new URLSearchParams(match[2] ?? '')
  const oneLine = (value: string | null) => (value ?? '').replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 200)
  return {
    to,
    subject: oneLine(params.get('subject')) || 'unsubscribe',
    body: (params.get('body') ?? '').slice(0, 500).trim() || 'unsubscribe',
  }
}

/**
 * A way to unsubscribe as one string, for an approval card to pin (the
 * approval's context) and its replay to compare. Pure.
 */
export function unsubscribeMethodKey(method: UnsubscribeMethod): string {
  return method.kind === 'mailto'
    ? JSON.stringify([method.kind, method.to, method.subject, method.body])
    : JSON.stringify([method.kind, method.url])
}

/** The way to unsubscribe these headers offer, best first, or null for none. Pure. */
export function unsubscribeMethod(listUnsubscribe: string, listUnsubscribePost: string): UnsubscribeMethod | null {
  const { https, mailto } = listUnsubscribeLinks(listUnsubscribe)
  if (https.length && offersOneClick(listUnsubscribePost)) return { kind: 'one_click', url: https[0] }
  for (const link of mailto) {
    const parsed = parseMailto(link)
    if (parsed) return { kind: 'mailto', ...parsed }
  }
  if (https.length) return { kind: 'link', url: https[0] }
  return null
}

/** The same way as the page holds it: the button's key, which says nothing of the link in it. */
export function unsubscribeOfferKey(method: UnsubscribeMethod): string {
  return createHash('sha256').update(unsubscribeMethodKey(method)).digest('hex').slice(0, 32)
}

/** What the page gets of a way to unsubscribe: the full link only when the person has to open it. */
export function unsubscribeOfferOf(method: UnsubscribeMethod): UnsubscribeMethodOffer {
  if (method.kind === 'mailto') return { kind: 'mailto', key: unsubscribeOfferKey(method), host: method.to.split('@')[1].toLowerCase() }
  let host = ''
  try {
    host = new URL(method.url).hostname
  } catch {
    // Not a link that can be opened: the button's own title falls back to the sender.
  }
  return { kind: method.kind, key: unsubscribeOfferKey(method), host, ...(method.kind === 'link' ? { url: method.url } : {}) }
}

/**
 * Which list an email is from, for remembering an unsubscribe: its List-Id
 * (the identifier alone, never its description), else the sender's address.
 */
export function mailingListKey(listId: string, senderAddress: string | null | undefined): string | null {
  const id = (/<\s*([^<>]+?)\s*>/.exec(listId)?.[1] ?? listId).replace(/\s+/g, '').toLowerCase()
  const key = id || senderAddress?.trim().toLowerCase() || ''
  return key ? key.slice(0, 320) : null
}

/** The list headers of an open email: its newest received message that carries List-Unsubscribe. */
export interface OpenEmailList {
  method: UnsubscribeMethod
  list: string | null
  sender: { name: string | null; email: string }
  /** When that message came (ISO). */
  receivedAt: string
}

export interface ListHeaderMessage {
  /** Someone else sent it, and it is not a draft. */
  received: boolean
  date: string
  from: { name: string | null; email: string }
  header: (name: string) => string
}

/** Null when nothing on the thread offers a way to unsubscribe. */
export function openEmailList(messages: readonly ListHeaderMessage[]): OpenEmailList | null {
  const time = (m: ListHeaderMessage) => Date.parse(m.date) || 0
  const newest = messages
    .filter((m) => m.received && m.header('List-Unsubscribe'))
    .sort((a, b) => time(b) - time(a))[0]
  if (!newest) return null
  const method = unsubscribeMethod(newest.header('List-Unsubscribe'), newest.header('List-Unsubscribe-Post'))
  return method && { method, list: mailingListKey(newest.header('List-Id'), newest.from.email), sender: newest.from, receivedAt: newest.date }
}
