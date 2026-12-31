import * as Sentry from '@sentry/nextjs'
import { getServiceClient } from '@/lib/supabase/service'
import { answerRing } from '@/lib/customer-calls/voice'
import { verifiedForm, xmlResponse } from '@/lib/customer-calls/webhook'
import { twilioVoiceWebhookUrl } from '@/lib/twilio/config'

export const dynamic = 'force-dynamic'

/**
 * POST /api/twilio/voice: a business's answering number is ringing
 * (src/lib/customer-calls/voice.ts says what is answered). Public on purpose,
 * like the SMS webhook: X-Twilio-Signature is its authentication. Always
 * TwiML once verified, so the caller never hears an error. Logs outcomes only,
 * never a number.
 */
export async function POST(request: Request): Promise<Response> {
  const params = await verifiedForm(request, twilioVoiceWebhookUrl())
  if (params instanceof Response) return params
  try {
    const answer = await answerRing(getServiceClient(), { to: params.To ?? '', from: params.From ?? '', callSid: params.CallSid ?? '' })
    console.info(`[twilio-voice] outcome=${answer?.outcome ?? 'not_ours'}`)
    if (answer) return xmlResponse(answer.twiml)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[twilio-voice] ALERT ring not handled: ${message}`)
    Sentry.captureMessage('twilio voice: ring not handled', { level: 'error', extra: { error: message } })
  }
  return xmlResponse('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, we can\'t take your call right now. Please try again a little later.</Say><Hangup/></Response>')
}
