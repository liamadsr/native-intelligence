import * as Sentry from '@sentry/nextjs'
import { getServiceClient } from '@/lib/supabase/service'
import { afterDial, takeCode, takeWords, voiceStepUrl, type VoiceStep } from '@/lib/customer-calls/voice'
import { readCall } from '@/lib/customer-calls/store'
import { verifiedForm, xmlResponse } from '@/lib/customer-calls/webhook'
import { isUuid } from '@/lib/presence/presence'

export const dynamic = 'force-dynamic'

const STEPS: readonly VoiceStep[] = ['after', 'words', 'code']
const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>'

/**
 * POST /api/twilio/voice/<step>?call=<id>: what comes next on a customer's
 * call (src/lib/customer-calls/voice.ts). `after`: the voice's leg ended or
 * never picked up. `words`: what was said after the plain message. `code`:
 * the phone company's code. Signed by Twilio like the ring itself.
 */
export async function POST(request: Request, { params: route }: { params: Promise<{ step: string }> }): Promise<Response> {
  const { step } = await route
  const id = new URL(request.url).searchParams.get('call') ?? ''
  if (!(STEPS as readonly string[]).includes(step) || !isUuid(id)) return new Response('Not found', { status: 404 })
  const params = await verifiedForm(request, voiceStepUrl(step as VoiceStep, id))
  if (params instanceof Response) return params
  try {
    const db = getServiceClient()
    const call = await readCall(db, id)
    // The call it names is the call it is.
    if (!call || call.call_sid !== params.CallSid) return xmlResponse(HANGUP)
    if (step === 'after') return xmlResponse(await afterDial(db, call, params.DialCallStatus ?? ''))
    if (step === 'code') return xmlResponse(await takeCode(db, call, `${params.SpeechResult ?? ''} ${params.Digits ?? ''}`))
    return xmlResponse(await takeWords(db, call, params.SpeechResult ?? ''))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[twilio-voice] ALERT step=${step} call=${id} not handled: ${message}`)
    Sentry.captureMessage('twilio voice: step not handled', { level: 'error', extra: { step, call: id, error: message } })
    return xmlResponse(HANGUP)
  }
}
