/**
 * POST /in/<code>: a copy of a form's entry. Public: the code in the address
 * is all there is, and all it can do is add one entry to its own form.
 *
 *   1. the code: unknown or removed is 404. A form the owner stopped answers
 *      as if it took it and keeps nothing, because a form tool switches a link
 *      off for good when it answers 404, and Start would then do nothing;
 *   2. the page it comes from, when the form knows its website;
 *   3. an hourly cap per form (429, which form tools try again later);
 *   4. the entry is stored, and only then answered. Reading it is another
 *      step's work (./read.ts), so a slow or failing reader loses nothing.
 *
 * What is in an entry is never acted on here or later: it becomes a lead.
 * Logs ids and outcomes only, never the code or what was typed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { apiError, badRequest, notFound, rateLimited, serverError } from '@/lib/api-errors'
import { corsHeaders, originAllowed, safeRedirect } from '@/lib/customers/intake-handler'
import { inngest } from '@/lib/inngest/client'
import { takeIntakeTest } from '@/lib/website/intake-test'
import { touchVisit } from '@/lib/site-visits/link'
import { isCode } from './link'
import { entryKey, readBody, readEntry } from './shapes'
import { countEntries, findFormByCode, storeEntry } from './store'

export const ENTRY_EVENT = 'website-forms/entry'
export const HOURLY_CAP = 60
const HOUR = 3_600_000

export interface TakeDeps {
  send?: (entryId: string) => Promise<unknown>
  takeTest?: typeof takeIntakeTest
  now?: () => number
}

const withHeaders = (res: Response, headers: Record<string, string>): Response => {
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v)
  return res
}

export async function takeEntry(request: Request, code: string, db: SupabaseClient, deps: TakeDeps = {}): Promise<Response> {
  const origin = request.headers.get('origin')
  const now = (deps.now ?? Date.now)()
  try {
    const form = isCode(code) ? await findFormByCode(db, code) : null
    if (!form) return withHeaders(notFound('Not found'), corsHeaders(origin, null))
    const cors = corsHeaders(origin, form)
    const answer = (res: Response) => withHeaders(res, cors)
    if (form.state === 'stopped') return answer(Response.json({ ok: true }))
    // Its change isn't online yet: a preview of it is nobody getting in touch.
    if (form.state === 'making') return answer(apiError('This form isn’t connected yet.', { status: 409, code: 'NOT_YET' }))
    if (!originAllowed(origin, form)) return answer(apiError('This site may not send entries here.', { status: 403, code: 'ORIGIN_REFUSED' }))
    if ((await countEntries(db, form.id, new Date(now - HOUR).toISOString())) >= HOURLY_CAP) {
      console.warn(`[website-forms] form=${form.id} hourly cap reached`)
      return answer(rateLimited('Too many entries right now. Try again in a little while.'))
    }

    const body = await readBody(request)
    const entry = body && readEntry(body, request.headers)
    if (!entry) return answer(badRequest('Send the form as JSON or form fields.'))
    // A bot filled a field nobody sees: answered as if stored, so it learns nothing.
    if (entry.bot) return answer(Response.json({ ok: true }))
    if (entry.nonce && (await (deps.takeTest ?? takeIntakeTest)(db, form.workspaceId, entry.nonce))) return answer(Response.json({ ok: true, test: true }))
    if (!entry.answers.length) return answer(badRequest('There is nothing in that entry.'))

    const { key, yesterday } = entryKey(entry, now)
    const id = await storeEntry(db, form, key, yesterday, entry.answers, new Date(now).toISOString(), entry.maybeBot ? 'nobody' : 'new')
    console.info(`[website-forms] form=${form.id} entry=${id ?? 'again'}`)
    if (id && !entry.maybeBot) await touchVisit(db, { workspaceId: form.workspaceId }, 'form', request.headers, entry.visit, { entry_id: id }, now)
    // Stored is stored: the cron reads it when this can't be queued.
    if (id && !entry.maybeBot) await (deps.send ?? ((entryId) => inngest.send({ id: `website-form-entry:${entryId}`, name: ENTRY_EVENT, data: { entryId } })))(id).catch((err) => console.error('[website-forms] not queued:', err instanceof Error ? err.message : err))

    const redirect = 'fields' in body ? safeRedirect(body.fields.find(([k]) => k === '_redirect')?.[1], form) : null
    return answer(redirect ? new Response(null, { status: 303, headers: { Location: redirect } }) : Response.json({ ok: true }))
  } catch (err) {
    console.error('[website-forms] an entry was not taken:', err instanceof Error ? err.message : err)
    return withHeaders(serverError('Could not take that right now.'), corsHeaders(origin, null))
  }
}

export async function entryPreflight(request: Request, code: string, db: SupabaseClient): Promise<Response> {
  const form = isCode(code) ? await findFormByCode(db, code).catch(() => null) : null
  return new Response(null, { status: form ? 204 : 404, headers: corsHeaders(request.headers.get('origin'), form) })
}
