/**
 * Sending an approved reply to a lead: the one place a lead is ever written
 * to, and only on the person's own yes: their press of the button, or their
 * answer to the text that showed them the words (./text-owner.ts). It goes out
 * the way they got in touch (./channel.ts): on their mail thread, as an email
 * to the address they typed on the website (never the website's own), or as a
 * text from the business's number.
 *
 * The lead is claimed first (`sending_at`), so a double click or a second
 * window sends once. When it can't go out, the draft stays, it is still the
 * person's turn, and the clock keeps running. When nobody can tell whether it
 * went out (the connection dropped mid-send), the page says so: it is never
 * sent a second time without the person choosing that.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { findSentMessageByRfcId, makeRfcMessageId, sendEmail } from '@/lib/crm/email-client'
import { readEmailThread } from '@/lib/email/email-read-service'
import { plainTextToHtml } from '@/lib/email/plain-text-to-html'
import { dropLeadApproval, markLeadAnswered, readLeadSettings } from './store'
import { textGuest } from '@/lib/chat/text-turn-server'
import { leadChannel } from './channel'
import { CLAIM_MS, maybeSent, needsInput, openDraftOf } from './reply'
import { failureOfText, failureWords, type LeadSendFailure } from './failure'
import { formatLeadPhone } from './phone'
import { tellScreens } from './store'
import type { LeadRow } from './types'

/** Failures that say the mail did not go out: before the send itself, or the mail server refused it. */
export const NOT_SENT = /^(No email integration connected|Connected email account unavailable|Outlook (createReply|reply patch|draft create|attachment) error|(Gmail|Outlook|Outlook reply) send error: 4\d\d)/

const NOT_KNOWN = 'We couldn’t tell if that went out. Look in your sent mail before you send it again'

export type SendLeadResult = { ok: true } | { ok: false; status: 400 | 404 | 409 | 502; error: string }

export interface SendLeadDeps {
  send?: typeof sendEmail
  readThread?: typeof readEmailThread
  findSent?: typeof findSentMessageByRfcId
  text?: typeof textGuest
}

/**
 * `draftId` and `text` are what the person was looking at when they said yes:
 * another draft is never sent in its place. `again`: they know the last try
 * may have gone out, and send it anyway.
 */
export async function sendLeadReply(db: SupabaseClient, lead: LeadRow, userId: string, approved: { draftId: string | null; text: string; again?: boolean }, deps: SendLeadDeps = {}): Promise<SendLeadResult> {
  if (lead.user_id !== userId) return { ok: false, status: 404, error: 'This reply is in someone else’s mailbox' }
  if (lead.turn !== 'yours') return { ok: false, status: 409, error: 'They already have an answer' }
  const text = approved.text.trim()
  if (!text) return { ok: false, status: 400, error: 'The reply is empty' }
  if (needsInput(text)) return { ok: false, status: 400, error: 'Fill in the part marked NEEDS INPUT first' }

  const now = Date.now()
  const wentOut = async (ref: string) => !!lead.account_id && !!(await (deps.findSent ?? findSentMessageByRfcId)(userId, lead.account_id, ref))
  // A send from before whose fate nobody saw: the mailbox is asked, and a second one is the person's own choice.
  if (lead.send_ref && maybeSent(lead, now)) {
    if (await wentOut(lead.send_ref)) return answered(db, lead)
    if (!approved.again) return { ok: false, status: 409, error: NOT_KNOWN }
  }

  const channel = leadChannel(lead)
  if (channel === 'call') return { ok: false, status: 400, error: 'There is no address or number to send this to. Copy it instead' }
  const draft = channel === 'thread' ? await openDraftOf(db, lead, userId) : null
  if ((draft?.id ?? null) !== approved.draftId || (channel === 'thread' && !draft)) return { ok: false, status: 409, error: 'The reply has changed. Read it again before you send it' }
  if (draft && !draft.to_emails?.length) return { ok: false, status: 400, error: 'The reply has no address to go to' }

  const { data: account } = lead.account_id ? await db.from('connected_account').select('account_email').eq('id', lead.account_id).eq('user_id', userId).maybeSingle() : { data: null }
  const ref = makeRfcMessageId((account as { account_email?: string | null } | null)?.account_email ?? null)
  let claim = db
    .from('lead')
    .update({ sending_at: new Date(now).toISOString(), send_ref: ref, reply_failed: null })
    .eq('id', lead.id)
    .eq('turn', 'yours')
    .or(`sending_at.is.null,sending_at.lt.${new Date(now - CLAIM_MS).toISOString()}`)
  // Another try started, or ended unclear, since this one was read.
  claim = lead.send_ref ? claim.eq('send_ref', lead.send_ref) : claim.is('send_ref', null)
  const { data: claimed, error } = await claim.select('id')
  if (error) throw new Error(error.message)
  if (!((claimed as unknown[] | null) ?? []).length) return { ok: false, status: 409, error: 'This reply is already going out' }

  // `failed`: it provably didn't go, and why. The page says so until the next try, whoever is looking.
  const release = async (failed: LeadSendFailure | null) => {
    if (failed) {
      // They wrote again or booked while it was on its way: this failure is of the message before.
      const { data: kept } = await db
        .from('lead')
        .update({ reply_failed: failed, approval_id: null, ...(draft ? {} : { reply_text: text }) })
        .eq('id', lead.id)
        .eq('send_ref', ref)
        .eq('turn', 'yours')
        .eq('last_contact_at', lead.last_contact_at)
        .select('id')
      // It was tried: the yes asked by text would only try it a second time.
      if (((kept as unknown[] | null) ?? []).length && lead.approval_id) await dropLeadApproval(db, lead.approval_id)
    }
    await db.from('lead').update({ sending_at: null, ...(failed ? { send_ref: null } : {}) }).eq('id', lead.id).eq('send_ref', ref)
    await tellScreens(db, lead.contact_id)
  }

  if (channel === 'text') {
    const sent = await (deps.text ?? textGuest)(db, { guestId: lead.guest_id!, ownerUserId: userId, body: text, kind: 'guest_reply' })
    if (sent.sent) return answered(db, lead, { sid: sent.sid, text, waitingSince: lead.waiting_since })
    // A refused text provably didn't go. What the carrier never answered about may have.
    const failed = failureOfText(sent.reason, sent.code)
    await release(failed)
    console.error('[leads] text not sent:', sent.reason, sent.code ?? '')
    const to = lead.reach_phone ? formatLeadPhone(lead.reach_phone) : null
    return { ok: false, status: 502, error: failed ? failureWords(failed, to) : 'We couldn’t tell if that went out. Ask them, or copy the text and send it from your phone' }
  }

  let started = false
  try {
    if (channel === 'email') {
      started = true
      const sent = await (deps.send ?? sendEmail)(userId, lead.workspace_id, {
        to: [lead.reach_email!],
        subject: `Re: ${lead.reply_subject ?? 'Your message to us'}`,
        body_text: text,
        body_html: plainTextToHtml(text),
        rfc_message_id: ref,
        ...(lead.account_id ? { account_id: lead.account_id } : {}),
      })
      const done = await answered(db, lead)
      // Their answer comes back on this thread, from whichever address they use.
      if (sent.thread_id) await db.from('lead').update({ provider_thread_id: sent.thread_id }).eq('id', lead.id).is('provider_thread_id', null)
      return done
    }
    const thread = await (deps.readThread ?? readEmailThread)(userId, lead.provider_thread_id!, lead.workspace_id, { accountId: lead.account_id, provider: lead.provider })
    const latest = (thread?.messages ?? []).filter((m) => !m.isDraft).at(-1)
    started = true
    await (deps.send ?? sendEmail)(userId, lead.workspace_id, {
      thread_id: lead.provider_thread_id!,
      ...(latest?.messageId ? { in_reply_to_message_id: latest.messageId } : {}),
      to: draft!.to_emails!,
      ...(draft!.cc_emails?.length ? { cc: draft!.cc_emails } : {}),
      subject: draft!.subject ?? '',
      body_text: text,
      body_html: text === draft!.body_text?.trim() && draft!.body_html ? draft!.body_html : plainTextToHtml(text),
      draft_id: draft!.id,
      // The copy in the mailbox's Drafts goes too, or it could be sent a second time from there.
      ...(draft!.provider_draft_id ? { provider_draft_id: draft!.provider_draft_id } : {}),
      rfc_message_id: ref,
      ...(lead.account_id ? { account_id: lead.account_id } : {}),
    })
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    console.error('[leads] reply not sent:', why)
    const known = !started || NOT_SENT.test(why)
    if (!known && (await wentOut(ref))) return answered(db, lead)
    // An unclear one keeps its Message-ID: the next press asks the mailbox about it first.
    await release(known ? 'refused' : null)
    return { ok: false, status: 502, error: known ? "That didn't send. Your reply is saved" : NOT_KNOWN }
  }
  return answered(db, lead)
}

/** It is out: a failure to write that down must not read as "not sent" (the next sync marks it answered). */
async function answered(db: SupabaseClient, lead: LeadRow, sent?: { sid: string; text: string; waitingSince: string | null }): Promise<SendLeadResult> {
  try {
    const settings = await readLeadSettings(db, lead.workspace_id)
    // Never before their last message: this clock and the mail server's may differ by a little.
    await markLeadAnswered(db, lead, new Date(Math.max(Date.now(), Date.parse(lead.last_contact_at))).toISOString(), settings.followup_days, sent)
  } catch (err) {
    console.error('[leads] sent, but the lead was not marked answered:', err instanceof Error ? err.message : err)
  }
  return { ok: true }
}
