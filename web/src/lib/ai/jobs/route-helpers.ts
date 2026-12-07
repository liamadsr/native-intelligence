/**
 * Small pieces the /api/account/ai-jobs routes share. Server only.
 */
import { forbidden } from '@/lib/api-errors'
import { isDeviceToken } from '@/lib/device-tokens'

/**
 * A device token (the ESP32 hardware's `nid_…`) is refused: it is no
 * signed-in session, and a setting can raise the person's spend.
 */
export function deviceTokenRefusal(request: Request): Response | null {
  const header = request.headers.get('authorization') ?? ''
  return header.startsWith('Bearer ') && isDeviceToken(header.slice(7).trim()) ? forbidden('AI job settings are set from a signed-in session') : null
}
