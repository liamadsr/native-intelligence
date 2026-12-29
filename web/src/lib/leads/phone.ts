import { phoneKey } from './types'

/** "(212) 555-0142" for a North American number; any other as it is. Pure. */
export function formatLeadPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length > 11 || (digits.length === 11 && !digits.startsWith('1'))) return phone
  const key = phoneKey(phone)
  return key ? `(${key.slice(0, 3)}) ${key.slice(3, 6)}-${key.slice(6)}` : phone
}
