/**
 * The scripted conversation of somebody who signed up with their phone, until
 * they take a plan (the master design file, page "Signing up by text"). Plain
 * rules: no model reads their texts here, and the webhook only answers at once
 * or hands the slow part (reading mail, sending, rewording) to a job.
 *
 *   hello      they were asked their name and business; this answer gets the
 *              first link they are ever sent.
 *   connect    waiting for their mail. OUTLOOK swaps the link, "not now" stops
 *              the asking, anything else gets a fresh link.
 *   looking    the first look is running (./jobs.ts).
 *   reply      a reply is on show. Only a whole text on the yes list sends it
 *              (./read.ts); NO leaves it; anything else is a change to make.
 *   working    a job has it.
 *   today      nobody was waiting: what's on today goes on their list.
 *   customers  where they keep their customers.
 *   ended      the free part is over. A yes gets the plan again; anything else
 *              at most one short answer a day.
 *
 * Nothing goes to anybody else from here but the one reply they said yes to.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { lowestMonthly, money } from '@/lib/billing/plans'
import { getPlans } from '@/lib/billing/plans.server'
import { persistEveMessage } from '@/lib/chat/eve-message-writer'
import { ensureHomeThread } from '@/lib/chat/home-thread'
import { CHANNEL_MESSAGE_KIND, SMS_CHANNEL, smsMessageId } from '@/lib/chat/channel-turn'
import { mintConnectLink } from '@/lib/links/oauth-link'
import { createOneTimeLink } from '@/lib/links/one-time'
import { hasOutbound, recordOutbound, type LinkedPhone } from '../store'
import { saveNames } from './account'
import { requestSetupJob, scheduleReminder, type SetupJob } from './events'
import { firstName, nameAndBusinessIn, readConnectAnswer, readCustomerSource, readDraftAnswer, readPlanAnswer } from './read'
import { SEGMENT_USD, keepInThread, markShown, moveSetup, plainLetters, segmentsOf, spendTextSignup, textSignupOf, type TextSignup } from './store'
import * as words from './words'

/** A job that hasn't come back by now is asked for again. */
export const JOB_STALE_MS = 5 * 60_000
export const MAX_REWORDS = 3
const DAY_MS = 24 * 60 * 60_000

export interface SetupTextDeps {
  free?: (userId: string) => Promise<boolean>
  job?: (userId: string, job: SetupJob, key: string) => Promise<void>
  remind?: typeof scheduleReminder
  mint?: typeof mintConnectLink
  keepTheirs?: (db: SupabaseClient, linked: LinkedPhone, text: string, sid: string) => Promise<void>
  addToday?: (db: SupabaseClient, signup: TextSignup, text: string) => Promise<boolean>
  price?: () => Promise<string | null>
  now?: () => number
}

export type SetupTextResult = { handled: false } | { handled: true; reply: string | null }

/** Their own text, in the thread the web shows. No turn is asked for: nothing reads it but the rules below. */
async function keepTheirText(db: SupabaseClient, linked: LinkedPhone, text: string, sid: string): Promise<void> {
  const home = await ensureHomeThread(db, { userId: linked.userId, workspaceId: linked.workspaceId })
  const written = await persistEveMessage(db, {
    conversationId: home.id,
    userId: linked.userId,
    workspaceId: linked.workspaceId,
    role: 'user',
    parts: [{ type: 'text', text }],
    messageId: smsMessageId(sid),
    metadata: { kind: CHANNEL_MESSAGE_KIND, channel: SMS_CHANNEL, twilio_sid: sid },
  })
  if (!written.written && written.reason) throw new Error(`text not written (${written.reason})`)
}

/** What's on today, as a to-do of theirs due today. */
async function addToList(db: SupabaseClient, signup: TextSignup, text: string): Promise<boolean> {
  const { data: team } = await db.from('team').select('id').eq('workspace_id', signup.workspaceId).order('created_at', { ascending: true }).limit(1).maybeSingle<{ id: string }>()
  if (!team) return false
  const { data: state } = await db.from('workflow_state').select('id').eq('team_id', team.id).eq('is_default', true).maybeSingle<{ id: string }>()
  const title = text.replace(/\s+/g, ' ').trim()
  const { error } = await db.from('actions').insert({
    workspace_id: signup.workspaceId,
    team_id: team.id,
    title: title.slice(0, 200),
    description: title.length > 200 ? title : null,
    all_day: true,
    priority: 'none',
    status_id: state?.id,
    confirmation: 'confirmed',
    links: [],
  })
  if (error) console.warn('[text-setup] to-do not saved:', error.message)
  return !error
}

export const planUrl = (origin: string) => `${origin.replace(/\/$/, '')}/plan`

export async function monthlyPrice(): Promise<string | null> {
  const cents = lowestMonthly(await getPlans().catch(() => null))
  return cents === null ? null : money(cents)
}

/** The last text of the free part. */
export async function planMessage(signup: TextSignup, origin: string, price: () => Promise<string | null> = monthlyPrice): Promise<string> {
  return words.planText(firstName(signup.ownerName), planUrl(origin), await price())
}

/** Handle a text from a linked person, or say it isn't this conversation's. Throws when it couldn't be handled (the webhook forgets the text). */
export async function handleSetupText(db: SupabaseClient, input: { linked: LinkedPhone; text: string; sid: string; origin: string }, deps: SetupTextDeps = {}): Promise<SetupTextResult> {
  const signup = await textSignupOf(db, input.linked.userId)
  // Somebody with a plan, whoever pays it, talks to their agent.
  if (!signup || signup.workspaceId !== input.linked.workspaceId || !(await (deps.free ?? onFreeAccount)(signup.userId))) return { handled: false }

  await (deps.keepTheirs ?? keepTheirText)(db, input.linked, input.text, input.sid)
  const said = await answer(db, signup, input, deps)
  if (!said) return { handled: true, reply: null }
  const reply = plainLetters(said)
  if (!(await spendTextSignup(db, signup.userId, 'text', segmentsOf(reply) * SEGMENT_USD))) {
    console.warn('[text-setup] reply withheld: over the limit')
    return { handled: true, reply: null }
  }
  await keepInThread(db, signup, reply, `re-${input.sid}`)
  await recordOutbound(db, { phone: input.linked.phone, kind: 'setup', userId: signup.userId })
  await markShown(db, signup.userId, reply)
  return { handled: true, reply }
}

async function answer(db: SupabaseClient, signup: TextSignup, input: { linked: LinkedPhone; text: string; sid: string; origin: string }, deps: SetupTextDeps): Promise<string | null> {
  const now = (deps.now ?? Date.now)()
  const { text, sid, origin } = input
  const job = (j: SetupJob, key = sid) => (deps.job ?? requestSetupJob)(signup.userId, j, key)
  const stale = now - Date.parse(signup.stepAt) > JOB_STALE_MS
  const staleKey = `${signup.id}-${Math.floor(now / JOB_STALE_MS)}`
  const mint = async (provider: 'google' | 'microsoft' | 'hubspot', capabilities?: Parameters<typeof mintConnectLink>[1]['capabilities']) => {
    const link = await (deps.mint ?? mintConnectLink)(db, { userId: signup.userId, workspaceId: signup.workspaceId, provider, origin, ...(capabilities ? { capabilities } : {}) })
    if (!link.ok) throw new Error(`no link: ${link.error}`)
    return link.url
  }
  const end = async (from: TextSignup['step'][], before: string) => {
    if (!(await moveSetup(db, signup.id, from, 'ended'))) return null
    const plan = await planMessage(signup, origin, deps.price)
    return before ? `${before}\n\n${plan}` : plan
  }

  switch (signup.step) {
    case 'hello': {
      const named = nameAndBusinessIn(text)
      if (!named && !signup.askedAgain) {
        await moveSetup(db, signup.id, ['hello'], 'hello', { askedAgain: true })
        return words.SETUP_ASK_AGAIN
      }
      const url = await mint('google')
      if (!(await moveSetup(db, signup.id, ['hello'], 'connect', { ownerName: named?.name ?? null }))) return null
      if (named) await saveNames(db, signup, named)
      await (deps.remind ?? scheduleReminder)(signup.userId, signup.phone, now)
      return words.thanksText(firstName(named?.name), url)
    }

    case 'connect': {
      const said = readConnectAnswer(text)
      if (said === 'later') {
        // They said not now: no reminder either.
        await db.from('text_signup').update({ reminded_at: new Date(now).toISOString() }).eq('id', signup.id).is('reminded_at', null)
        return words.LATER_TEXT
      }
      const provider = said === 'outlook' ? 'microsoft' : /\b(?:gmail|google)\b/i.test(text) ? 'google' : (signup.find.mail ?? 'google')
      const url = await mint(provider)
      if (!(await moveSetup(db, signup.id, ['connect'], 'connect', { find: { ...signup.find, mail: provider } }))) return null
      return words.connectMailText(provider, url)
    }

    case 'looking':
      if (stale) await job({ kind: 'look' }, staleKey)
      return words.STILL_READING_TEXT

    case 'reply': {
      const said = readDraftAnswer(text)
      if (said === 'change' && (signup.find.rewords ?? 0) >= MAX_REWORDS) return words.cantRewordText(signup.find.reply ?? '', signup.find.to ?? '')
      // The text that showed it never went out: show it before anything is done with it.
      if (!signup.find.shown) return words.rewordedText(signup.find.reply ?? '', signup.find.to ?? '')
      if (!(await moveSetup(db, signup.id, ['reply'], 'working', { find: { ...signup.find, turn: sid } }))) return null
      try {
        await job(said === 'send' ? { kind: 'send' } : said === 'no' ? { kind: 'leave' } : { kind: 'reword', change: text.slice(0, 600) })
      } catch (err) {
        // It may have been taken all the same: without its turn, it does nothing.
        await moveSetup(db, signup.id, ['working'], 'reply', { find: { ...signup.find, turn: undefined } }, sid)
        throw err
      }
      return null
    }

    case 'working':
      if (!stale) return words.WORKING_TEXT
      // It was on its way out: the job asks the mailbox before anything else, and never sends twice.
      if (signup.find.ref) {
        if (await moveSetup(db, signup.id, ['working'], 'working', { find: { ...signup.find, turn: staleKey } })) await job({ kind: 'send' }, staleKey)
        return words.WORKING_TEXT
      }
      return (await moveSetup(db, signup.id, ['working'], 'reply', { find: { ...signup.find, turn: undefined } }, signup.find.turn)) ? words.rewordedText(signup.find.reply ?? '', signup.find.to ?? '') : null

    case 'today': {
      if (readPlanAnswer(text) === 'later') return (await moveSetup(db, signup.id, ['today'], 'customers')) ? words.ASK_CUSTOMERS : null
      if (!(await moveSetup(db, signup.id, ['today'], 'customers'))) return null
      const saved = await (deps.addToday ?? addToList)(db, signup, text).catch(() => false)
      return `${saved ? words.ON_YOUR_LIST_TEXT : words.TODAY_NOT_SAVED_TEXT}\n\n${words.ASK_CUSTOMERS}`
    }

    case 'customers': {
      const source = readCustomerSource(text)
      if (source === 'google_contacts') return words.customersLinkText(source, await mint('google', ['contacts']))
      if (source === 'hubspot') return words.customersLinkText(source, await mint('hubspot'))
      if (source === 'list') {
        const link = await createOneTimeLink(db, { purpose: 'customer_list', userId: signup.userId, workspaceId: signup.workspaceId, origin })
        if (!link.ok) throw new Error(`no link: ${link.error}`)
        return words.customersLinkText(source, link.url)
      }
      return end(['customers'], source === 'nowhere' ? words.NOWHERE_TEXT : '')
    }

    case 'ended': {
      const said = readPlanAnswer(text)
      if (said === 'yes') return words.planAgainText(planUrl(origin))
      if (said === 'later') return words.QUIET_TEXT
      return (await hasOutbound(db, input.linked.phone, 'setup', now - DAY_MS)) ? null : words.planAgainText(planUrl(origin))
    }
  }
}
