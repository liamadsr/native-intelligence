/**
 * The voices a workspace's AI teammates chose (`ai_team_member.voice`,
 * migration 308; bots-v4 Phase B2), for the voice picker's note: two agents on
 * one voice is allowed, and the editor says who else uses it.
 *
 * Two clients, on purpose, as the Agents page roster (agent-roster.ts):
 *   - the voices are read on the SERVICE client, scoped to the caller's
 *     workspace: `ai_team_member`'s RLS hides a private team's teammates from
 *     anyone not on it, but they speak all the same. Only ids and voices,
 *     never names;
 *   - the names are read on the SESSION client, so RLS decides whose the
 *     caller may see. A teammate it hides comes back with no name ("a teammate
 *     on a private team").
 *
 * A failed service read falls back to the session's rows; a failed session
 * read leaves every name out. Neither fails the caller: this is a note.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { asVoiceId } from './voice-id'

export interface WorkspaceVoice {
  /** The teammate (`ai_team_member.id`). */
  id: string
  /** Its name, or null when the caller can't see it (a private team it isn't on). */
  name: string | null
  /** The voice it chose (a desktop voice id). */
  voice: string
}

/** A workspace holds a handful of teammates; this only bounds a runaway read. */
const VOICES_LIMIT = 500

export async function loadWorkspaceVoices(args: {
  session: SupabaseClient
  service: SupabaseClient
  workspaceId: string
}): Promise<WorkspaceVoice[]> {
  const read = (client: SupabaseClient, columns: string) =>
    client.from('ai_team_member').select(columns).eq('workspace_id', args.workspaceId).not('voice', 'is', null).limit(VOICES_LIMIT)
  const [visible, all] = await Promise.all([read(args.session, 'id, name, voice'), read(args.service, 'id, voice')])
  if (visible.error) console.error('[workspace-voices] session read failed:', visible.error.message)
  if (all.error) console.error('[workspace-voices] service read failed:', all.error.message)

  const names = new Map<string, string>()
  for (const r of (visible.data ?? []) as unknown as Array<{ id: string; name: string | null }>) {
    if (r.name) names.set(r.id, r.name)
  }
  const rows = ((all.error ? visible.data : all.data) ?? []) as unknown as Array<{ id: string; voice: unknown }>
  return rows.flatMap((r) => {
    const voice = asVoiceId(r.voice)
    return voice ? [{ id: r.id, name: names.get(r.id) ?? null, voice }] : []
  })
}

/**
 * "Also used by Writer": the other teammates that chose `voice` (all but
 * `exceptId`, the one being edited), by name, two at most then "+N"; one the
 * caller can't see is "a teammate on a private team". Null on Automatic, or
 * when no other teammate chose it.
 */
export function voiceUsedByLabel(
  voices: readonly WorkspaceVoice[],
  voice: string | null,
  exceptId: string | null,
): string | null {
  if (!voice) return null
  const names = voices.filter((v) => v.voice === voice && v.id !== exceptId).map((v) => v.name)
  if (names.length === 0) return null
  const named = names.filter((n): n is string => !!n)
  const hidden = names.length - named.length
  const parts = named.slice(0, 2)
  let covered = parts.length
  if (parts.length < 2 && hidden > 0) {
    parts.push(hidden === 1 ? 'a teammate on a private team' : `${hidden} teammates on private teams`)
    covered += hidden
  }
  const rest = names.length - covered
  const list = parts.length === 2 && rest === 0 ? `${parts[0]} and ${parts[1]}` : parts.join(', ')
  return `Also used by ${list}${rest > 0 ? ` +${rest}` : ''}`
}
