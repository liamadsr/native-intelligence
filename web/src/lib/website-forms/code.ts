/**
 * A form connected through the website's own code (src/lib/website): what a
 * change's merge, its undo and its live check do to the form. Its link is made
 * with the change and takes nothing until the change is merged. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WebsiteChange } from '@/lib/website/types'
import { dropKeep, getForm, updateForm } from './store'

type Wired = Pick<WebsiteChange, 'id' | 'workspaceId' | 'wiringIntake' | 'intakeOrigins'>
const formOf = async (svc: SupabaseClient, change: Wired) => (change.wiringIntake?.kind === 'link' ? getForm(svc, change.workspaceId, change.wiringIntake.formId) : null)

/** The change is merged: the form's link takes entries. Safe to repeat. A form its owner removed or stopped meanwhile stays so. */
export async function formMerged(svc: SupabaseClient, change: Wired): Promise<void> {
  const form = await formOf(svc, change)
  if (!form) return
  await updateForm(svc, change.workspaceId, form.id, {
    ...(form.state === 'making' ? { state: 'waiting' as const } : {}),
    change_id: change.id,
    allowed_origins: change.intakeOrigins,
    // The line is back: a next quiet spell is a new one.
    gone_at: null,
    told_at: null,
  })
}

/** The change that connected it was undone: the form is off the page, and off the list. Its leads stay. */
export async function formUndone(svc: SupabaseClient, undone: Wired): Promise<void> {
  const form = await formOf(svc, undone)
  // Put back by a later change since: that one's line is still there.
  if (form && form.changeId === undone.id) await updateForm(svc, undone.workspaceId, form.id, { state: 'removed' })
}

/** The live page that carries the form's link: what "Open the page" opens and a quiet form's look reads. */
export async function formOnline(svc: SupabaseClient, change: Wired, pageUrl: string | null): Promise<void> {
  const form = pageUrl ? await formOf(svc, change) : null
  if (form) await updateForm(svc, change.workspaceId, form.id, { page_url: pageUrl })
}

/** "Disconnect your website": one change that takes off what the agent added. Its request, word for word, is how it is known. */
export const TAKE_OFF = 'Take everything you added off my website: the lines that send a copy of my forms to Native Intelligence, and the “Book a time” button. My forms keep working as they did before.'

/** The change that takes everything off is merged: the forms it carried are off the list. Their leads stay. */
export async function editMerged(svc: SupabaseClient, change: Pick<WebsiteChange, 'workspaceId' | 'request'>): Promise<void> {
  if (change.request !== TAKE_OFF) return
  await disconnectForms(svc, change.workspaceId)
}

/** Every form is off the list and its link takes nothing more; the website is forgotten. Leads and entries stay. */
export async function disconnectForms(svc: SupabaseClient, workspaceId: string): Promise<void> {
  const { error } = await svc.from('website_form').update({ state: 'removed', updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).neq('state', 'removed')
  if (error) throw new Error(`website_form update failed: ${error.message}`)
  // A form connected the older way sends to the business's one key: it stops too.
  const { error: keyFailed } = await svc.from('quote_intake_key').update({ revoked_at: new Date().toISOString() }).eq('workspace_id', workspaceId).is('revoked_at', null)
  if (keyFailed) throw new Error(`quote_intake_key update failed: ${keyFailed.message}`)
  await dropKeep(svc, workspaceId)
}
