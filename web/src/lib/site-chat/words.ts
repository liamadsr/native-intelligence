/** What the agent says when our code, not the model, writes the line. Pure. */
import { opensWords } from './hours'
import { isOpen } from './hours'
import type { SiteChat, Thread } from './types'

type Who = { site: Pick<SiteChat, 'look' | 'hours' | 'timeZone'>; owner: string; now: number }

/** It has asked, and where the answer comes. */
export function askedWords(t: Pick<Thread, 'email' | 'phone'>, { site, owner, now }: Who): string {
  const opens = isOpen(site.hours, site.timeZone, now) ? null : opensWords(site.hours, site.timeZone, now)
  const first = opens ? `${owner} decides on that. We open ${opens}, and ${owner} sees it first thing.` : `${owner} decides on that, so I’ve asked.`
  if (t.email) return `${first} The answer comes to your email too.`
  if (t.phone) return `${first} You can wait here, or ${owner} will call you.`
  return `${first} Where should we write if you have to leave?`
}
export const personWords = (t: Pick<Thread, 'email' | 'phone'>, who: Who): string => askedWords(t, who).replace(`${who.owner} decides on that, so I’ve asked.`, `I’ve asked ${who.owner} to join.`).replace(`${who.owner} decides on that. `, '')
/** After they left their name. */
export const thanksWords = (name: string, t: Pick<Thread, 'email'>, owner: string, waiting: boolean): string =>
  !waiting
    ? `Thanks, ${name}. What else can I help you with?`
    : t.email
      ? `Thanks, ${name}. You can wait here or close the page. ${owner}’s answer comes to your email too.`
      : `Thanks, ${name}. You can wait here or close the page. ${owner} will call you if you’ve gone.`
export const isAiWords = (business: string, owner: string): string => `I’m ${business}’s AI assistant, not a person. I can ask ${owner} to answer you here whenever you like.`
export const cardWords = 'Please don’t send card numbers here. I’ve removed it, and nobody at the business can see it. What else can I help you with?'
export const pausedWords = (owner: string): string => `I can’t answer just now, so I’ve passed this on to ${owner}.`
export const stillWaitingWords = (t: Pick<Thread, 'email' | 'phone'>, owner: string): string =>
  t.email
    ? `${owner} isn’t free right now. You don’t have to wait: the answer comes to ${t.email}.`
    : t.phone
      ? `${owner} isn’t free right now. You don’t have to wait: ${owner} will call you.`
      : `${owner} isn’t free right now. Leave an email or phone number, and you don’t have to wait here.`
export const timeAskedWords = (label: string, owner: string): string => `I’ve asked ${owner} for ${label}. It isn’t booked until you get an email that says so.`
export const endedWords = 'I’m ending this chat here. You can still call or email the business.'
