/**
 * Every text of the scripted setup for somebody who signed up with their phone
 * (the master design file, page "Signing up by text", plain version): plain
 * texts only, no cards, buttons or pictures. Pure.
 *
 * None of these has been through carrier review: the reviewed ones (the code,
 * the consent, HELP, START) are in ../consent.ts and ../inbound.ts and are not
 * changed here.
 */
import { appHost } from '@/lib/app-url'
import type { TextConnectProvider } from '@/lib/links/oauth-link'

/** Our address as it is said in a text. */
const SITE = appHost()

export const SETUP_ASK = "What's your name, and what's your business called?"
export const SETUP_ASK_AGAIN = `I didn't catch that. ${SETUP_ASK}`

/** The first text anybody gets: that it's an AI, who it's from, how to stop, and one question. No link. */
export function helloText(agent: string): string {
  return `Hi, I'm ${agent}, your AI agent at Native Intelligence. Text me the way you'd text someone at the shop. Reply HELP for help or STOP to end. Msg & data rates may apply.\n\n${SETUP_ASK}`
}

const MAIL_NAME = { google: 'Gmail', microsoft: 'Outlook' } as const
export type MailProvider = keyof typeof MAIL_NAME
export const mailName = (provider: MailProvider) => MAIL_NAME[provider]

const LINK_LIFE = 'The link works for 15 minutes.'

export function connectMailText(provider: MailProvider, url: string): string {
  const other = provider === 'google' ? '\n\nUse Outlook? Reply OUTLOOK.' : ''
  return `Connect ${MAIL_NAME[provider]} and your calendar here. ${LINK_LIFE}\n${url}${other}`
}

/** After their name: why connecting helps, and the link. */
export function thanksText(name: string | null, url: string): string {
  return `Thanks${name ? `, ${name}` : ''}. The fastest way I can help is to read your email and tell you who's waiting on you. I won't send anything until you say so.\n\n${connectMailText('google', url)}`
}

export const LATER_TEXT = "No problem. When you're ready, text me CONNECT and I'll send a new link."

export function reminderText(name: string | null, agent: string, provider: MailProvider, url: string): string {
  return `Hi${name ? ` ${name}` : ''}, it's ${agent}. That link ran out, so here's a new one if you still want me to look at your email. I won't ask again.\n\n${connectMailText(provider, url)}`
}

export const READING_TEXT = "I'm in, thanks. Reading the last two weeks now."
export const STILL_READING_TEXT = "Still reading. I'll text you in a minute."

/** Every text that shows the reply says where it would go. */
export function findText(find: string, reply: string, to: string): string {
  return `${find}\n\nHere's a reply you could send to ${to}:\n"${reply}"\n\nReply SEND, or tell me what to change.`
}
export function rewordedText(reply: string, to: string): string {
  return `Here it is again, to ${to}:\n"${reply}"\n\nReply SEND, or tell me what to change.`
}
export function cantRewordText(reply: string, to: string): string {
  return `I can't change it again here. This is the reply as it stands, to ${to}:\n"${reply}"\n\nReply SEND, or NO to leave it.`
}
export const WORKING_TEXT = 'One moment, still on it.'

export const NOTHING_WAITING_TEXT = "Nobody's waiting on you in the last two weeks of mail. What's on today?"
export const CANT_READ_TEXT = "I couldn't read your mail just now, so I have nothing to show you from it. What's on today?"
export const MAILBOX_USED_TEXT = 'This email already had its free look, from another number.'
export const ON_YOUR_LIST_TEXT = `Got it. That's on your list on ${SITE}.`
export const TODAY_NOT_SAVED_TEXT = "Thanks. I couldn't put that on your list just now."

export const ASK_CUSTOMERS = 'It helps if I know your customers. Where do you keep them? You can say Google Contacts, HubSpot, a spreadsheet or nowhere yet.'
export function sentText(who: string | null): string {
  return `Sent.${who ? ` ${who} has an answer.` : ''}`
}
export const NOT_SENT_DRAFTED = 'Not sent. The draft is in your mail if you want it later.'
export const NOT_SENT = 'Not sent.'
export const SEND_FAILED_TEXT = "That didn't go out. Nothing was sent. Reply SEND to try again, or NO to leave it."
export const SEND_UNKNOWN_TEXT = "I couldn't tell if that went out. Look in your sent mail before you send it again."
/** They wrote back, or someone answered, since the reply was written. */
export const THREAD_MOVED_TEXT = 'That conversation has moved on since I wrote this, so I left it. Nothing was sent.'

export type CustomerSource = 'google_contacts' | 'hubspot' | 'list' | 'nowhere'
export function customersLinkText(source: Exclude<CustomerSource, 'nowhere'>, url: string): string {
  const what = source === 'google_contacts' ? 'Connect Google Contacts here.' : source === 'hubspot' ? 'Connect HubSpot here.' : 'Add your customer list here.'
  return `${what} ${LINK_LIFE}\n${url}`
}
export const NOWHERE_TEXT = `No problem. You can add them one at a time on ${SITE}.`
export const CONTACTS_COMING_TEXT = 'Your customers are coming in now.'
export function listInText(count: number): string {
  return count === 1 ? 'Got your list: 1 customer.' : `Got your list: ${count} customers.`
}

export function planText(name: string | null, url: string, price: string | null): string {
  return `That's the free part${name ? `, ${name}` : ''}. To have me read your mail every day, text you what matters and pick up when you call, ${price ? `it's ${price} a month` : 'you need a plan'}.\n\nSee the plan here: ${url}\n\nNot now? You don't have to do anything.`
}
export const QUIET_TEXT = `OK. I'll stay quiet here. Your free account is on ${SITE}, and you can sign in with this number.`
export function planAgainText(url: string): string {
  return `That was the free part. See the plan here: ${url}`
}

/** What a connect link's provider is, for the mail step. */
export function mailProviderOf(provider: TextConnectProvider | string): MailProvider | null {
  return provider === 'google' || provider === 'microsoft' ? provider : null
}

/** After somebody says "stop texting me" in their own words, which the carrier doesn't answer itself. */
export const STOPPED_TEXT = "You're unsubscribed from Dial8 texts and won't get any more. Reply START to come back."
/** To the number an account moved away from. */
export const NUMBER_MOVED_TEXT = 'This number no longer works for your Dial8 account: a new one was added. If that was not you, sign in with your email and change it back.'
