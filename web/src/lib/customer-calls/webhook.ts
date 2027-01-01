/** Twilio's signed posts about a customer's call: the form, or the refusal. The signature is the only authentication, checked before anything is read from it. */
import { twilioAuthToken, twilioWebhookUrlOverride } from '@/lib/twilio/config'
import { TWILIO_SIGNATURE_HEADER, twilioRequestUrl, validateTwilioSignature } from '@/lib/twilio/signature'

/** `ownUrl`: the URL Twilio was given, used when a proxy rewrites the host (TWILIO_WEBHOOK_URL set). */
export async function verifiedForm(request: Request, ownUrl: string): Promise<Record<string, string> | Response> {
  const authToken = twilioAuthToken()
  if (!authToken) return new Response('Calls are not configured', { status: 503 })
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  const params: Record<string, string> = {}
  for (const [key, value] of form.entries()) if (typeof value === 'string') params[key] = value
  const url = twilioRequestUrl(request, twilioWebhookUrlOverride() ? ownUrl : null)
  if (!validateTwilioSignature(url, params, request.headers.get(TWILIO_SIGNATURE_HEADER), authToken)) {
    console.warn('[twilio-voice] signature rejected')
    return new Response('Forbidden', { status: 403 })
  }
  return params
}

export const xmlResponse = (body: string): Response => new Response(body, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } })
