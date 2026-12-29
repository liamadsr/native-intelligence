import { formatLeadPhone } from './phone'
import { phoneKey } from './types'

/** Two contacts that may be one person: why it looks so, in lines a person can check. Pure. */
export function sameEvidence(a: { full_name: string; email: string | null; phone: string | null }, b: typeof a): string[] {
  const place = (c: typeof a) => [c.email, c.phone ? formatLeadPhone(c.phone) : null].filter(Boolean).join(', ')
  const lines = [`Both are called ${a.full_name}`]
  if (place(b)) lines.push(`The one you have: ${place(b)}`)
  if (place(a)) lines.push(`This one: ${place(a)}`)
  const [x, y] = [phoneKey(a.phone), phoneKey(b.phone)]
  if (x && y && x.slice(0, 3) === y.slice(0, 3) && x !== y) lines.push('Different numbers, same area code')
  return lines
}
