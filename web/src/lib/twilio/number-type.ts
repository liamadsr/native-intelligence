/**
 * Whether a number can get our texts at all (Twilio Lookup, line type), asked
 * before a stranger's number is sent its first code, so somebody with a
 * landline is told so instead of waiting. A check that fails lets the number
 * through: the send itself is the real test.
 */
import { twilioConfig, type TwilioConfig } from './config'

const NO_TEXTS = new Set(['landline', 'pager', 'voicemail', 'uan', 'sharedCost', 'premium', 'tollFree'])

export async function cannotGetTexts(phone: string, deps: { fetch?: typeof fetch; config?: TwilioConfig | null } = {}): Promise<boolean> {
  const config = deps.config === undefined ? twilioConfig() : deps.config
  if (!config) return false
  try {
    const res = await (deps.fetch ?? fetch)(`https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(phone)}?Fields=line_type_intelligence`, {
      headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`, 'utf8').toString('base64')}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) return false
    const type = ((await res.json()) as { line_type_intelligence?: { type?: unknown } | null }).line_type_intelligence?.type
    return typeof type === 'string' && NO_TEXTS.has(type)
  } catch {
    return false
  }
}
