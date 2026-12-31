import { requireWorkspace } from '@/lib/api-auth'
import { notFound } from '@/lib/api-errors'
import { mailLanesOn } from './mail-lanes-flag'

/** requireWorkspace for the new Mail's routes, which aren't there while it is off. */
export async function requireMailLanes() {
  return mailLanesOn() ? requireWorkspace() : notFound()
}
