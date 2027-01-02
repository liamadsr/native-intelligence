/**
 * Migrations 572-575 and 585 (meeting links). Each is one transaction whatever
 * applies it, safe on a live database, and reloads the API schema; the new
 * tables have RLS on and anon has nothing; a guest's key and the limits are
 * the service role's alone; the token's hash is no client's to read; every
 * function is a definer with a pinned search_path; the functions they
 * redefine are named, each changed only where it says; none of 568's are
 * touched. Run on DEV by supabase/tests/572_meeting_links.sql (rolled back);
 * this pins the files' text.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrationsInOrder } from '@/test/migration-sql'
import { NOTIFICATION_TYPES } from '@/lib/notifications'

const read = (name: string) => readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8')
const bodyOf = (sql: string) => sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
const flat = (sql: string) => bodyOf(sql).replace(/\s+/g, ' ')

const FILES = {
  conversations: read('572_meeting_conversations.sql'),
  tables: read('573_meeting_links.sql'),
  functions: read('574_meeting_functions.sql'),
  counts: read('575_team_call_guest_counts.sql'),
  bookings: read('585_meeting_links_for_bookings.sql'),
}
const CALLS = read('565_team_call_functions.sql')

const defined = (sql: string) => [...bodyOf(sql).matchAll(/create or replace function public\.(\w+)\(/gi)].map((m) => m[1])

describe('migrations 572-575 and 585', () => {
  it('each is one transaction whatever applies it, safe for a live database, and reloads the API schema', () => {
    for (const [name, sql] of Object.entries(FILES)) {
      const body = bodyOf(sql)
      expect(sql, name).not.toContain('\\')
      expect(body, name).toMatch(/^\s*begin;\s*SET LOCAL lock_timeout = '5s';/)
      expect(body.trimEnd().endsWith("notify pgrst, 'reload schema';\n\ncommit;"), name).toBe(true)
      expect((body.match(/^(begin|commit);$/gm) ?? []).length, name).toBe(2)
      expect(body, name).not.toMatch(/concurrently|vacuum/i)
      expect(body, name).not.toMatch(/drop table|delete from|truncate|drop column|drop function/i)
      expect(body, name).not.toMatch(/to anon/)
      expect(body, name).not.toMatch(/create (unique )?index (?!if not exists)/)
      expect(body, name).not.toMatch(/add column (?!if not exists)/)
      expect(body, name).not.toMatch(/create table (?!if not exists)/)
      for (const [, c] of body.matchAll(/add constraint (\w+)/g)) {
        expect(body, c).toContain(`drop constraint if exists ${c};`)
        expect(body, c).toMatch(new RegExp(`add constraint ${c} [\\s\\S]*? not valid;`))
        expect(body, c).toContain(`validate constraint ${c};`)
      }
    }
  })

  it('572 redefines exactly the nine readers it names, each only to read a meeting’s members as a DM’s', () => {
    expect(defined(FILES.conversations).sort()).toEqual(
      [
        'entity_edit_grant_reaches',
        'entity_grant_ids_for',
        'entity_grant_reaches',
        'entity_visible_to',
        'entity_visible_to',
        'my_entity_edit_grant_ids',
        'my_entity_grant_ids',
        'team_chat_can_read',
        'team_chat_member_can_read',
      ].sort(),
    )
    const body = bodyOf(FILES.conversations)
    expect(body).not.toMatch(/(c|v_)\.?kind = 'dm'/)
    expect((body.match(/kind in \('dm', 'meeting'\)/g) ?? []).length).toBe(9)
    // Built from the base branch's bodies only: entity_visible_to(4) is 503's text with the one change (nothing of an unmerged plan).
    expect(body).not.toMatch(/data_table|data_row/)
    const v4 = (sql: string) => {
      const i = sql.search(/create or replace function public\.entity_visible_to\(p_type text, p_id uuid, p_workspace uuid, p_user uuid\)/i)
      return sql.slice(i, sql.indexOf('\n$$;\n', i))
    }
    expect(v4(FILES.conversations)).toBe(v4(read('503_one_name_for_mail.sql')).replace("v_kind = 'dm'", "v_kind in ('dm', 'meeting')"))
    // 568's owner-arm functions are never redefined here.
    for (const fn of ['capture_visible_to', 'claim_visible_to', 'unified_search', 'hybrid_search']) {
      for (const sql of Object.values(FILES)) expect(bodyOf(sql)).not.toContain(`function public.${fn}(`)
    }
  })

  it('575 redefines three of 565’s functions from their current bodies, changing only the count', () => {
    const theirs = (name: string) => {
      const i = CALLS.indexOf(`create or replace function public.${name}(`)
      return CALLS.slice(i, CALLS.indexOf('\n$$;\n', i) + 5)
    }
    const ours = (name: string) => {
      const i = FILES.counts.indexOf(`create or replace function public.${name}(`)
      return FILES.counts.slice(i, FILES.counts.indexOf('\n$$;\n', i) + 5)
    }
    expect(defined(FILES.counts)).toEqual(['team_call_participant_event', 'team_call_fence', 'team_call_member_gone_trigger'])
    for (const fn of defined(FILES.counts)) {
      const a = theirs(fn).split('\n')
      const b = ours(fn).split('\n')
      const removed = a.filter((l) => !b.includes(l))
      const added = b.filter((l) => !a.includes(l))
      expect(removed.length, fn).toBe(1)
      expect(removed[0], fn).toMatch(/count\(\*\)::integer/)
      expect(added.join('\n'), fn).toMatch(/team_call_people_now\((c|t)\.id\)/)
    }
    // 574 defines none of 565's.
    for (const fn of defined(CALLS)) expect(bodyOf(FILES.functions), fn).not.toContain(`function public.${fn}(`)
  })

  it('the tables: RLS on, members read a meeting (never its token’s hash) and its guests, the key and the limits are the service role’s', () => {
    const body = flat(FILES.tables)
    for (const t of ['meeting', 'meeting_guest', 'meeting_guest_key', 'meeting_rate']) {
      expect(body).toContain(`alter table public.${t} enable row level security;`)
      expect(body).toContain(`revoke all on table public.${t} from anon, authenticated;`)
    }
    expect(body).toMatch(/grant select \(id, workspace_id, channel_id, host_member_id, title, starts_at, ends_at, opens_at, closes_at, revoked_at, revoked_by, created_at\) on table public\.meeting to authenticated;/)
    expect(body).toContain('grant select on table public.meeting_guest to authenticated;')
    expect(body).not.toMatch(/on table public\.meeting_guest_key to authenticated/)
    expect(body).not.toMatch(/on table public\.meeting_rate to authenticated/)
    expect(body).toContain('using (public.team_chat_can_read(channel_id))')
    // Nothing the app writes is deleted from the published table.
    expect(body).toContain('alter publication supabase_realtime add table public.meeting_guest;')
    expect(body).not.toMatch(/publication supabase_realtime add table public\.meeting_(rate|guest_key);/)
  })

  it('every function: a definer with a pinned search_path, revoked from public and anon; person functions to authenticated, the rest to the service role', () => {
    const body = bodyOf(FILES.functions)
    const fns = defined(FILES.functions)
    expect(fns.length).toBeGreaterThan(12)
    for (const fn of fns) {
      const i = body.indexOf(`function public.${fn}(`)
      const head = body.slice(i, body.indexOf('as $$', i))
      expect(head, fn).toContain('security definer')
      expect(head, fn).toContain('set search_path = public, pg_temp')
      expect(body, fn).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`))
    }
    const person = ['meeting_create', 'meeting_new_link', 'meeting_join', 'meeting_revoke', 'meeting_guest_decide', 'meeting_guest_remove']
    const granted = [...body.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to authenticated;/g)].map((m) => m[1])
    expect(granted.sort()).toEqual([...person].sort())
    expect(body).toMatch(/revoke all on function public\.meeting_make\([^)]*\) from public, anon, authenticated;/)
    expect(body).not.toMatch(/grant execute on function public\.meeting_make/)
  })

  it('a guest’s go per notes round and per recording gates their notes file; no refusal by address; the cap per address is five', () => {
    const tables = flat(FILES.tables)
    expect(tables).toContain('notes_ack_round integer not null default 0')
    expect(tables).toContain('recording_ack_at timestamptz')
    expect(tables).toContain('token_nonce text')
    // The nonce is the server's: never in the members' column grant (pinned above), and the prune may drop keys.
    expect(tables).toContain('grant select, insert, delete on table public.meeting_guest_key to service_role;')
    const body = flat(FILES.functions)
    const fn = (name: string) => {
      const i = body.indexOf(`function public.${name}(`)
      return body.slice(i, body.indexOf('$$;', body.indexOf('as $$', i)))
    }
    expect(fn('meeting_guest_egress_claim')).toContain('g.notes_ack_round >= c.notes_round')
    expect(fn('meeting_guest_needs_notice')).toContain('g.notes_ack_round < c.notes_round')
    expect(fn('meeting_guest_needs_notice')).toContain('g.recording_ack_at < c.recording_started_at')
    expect(fn('meeting_guest_ack')).toContain("g.state <> 'admitted'")
    expect(fn('meeting_guest_request')).not.toContain("'refused'")
    expect(fn('meeting_guest_request')).toMatch(/\) >= 5 then/)
    expect(fn('meeting_guest_only_calls')).toContain("ch.kind = 'meeting'")
    expect(fn('meeting_new_link')).toContain("set state = 'left' where g.meeting_id = m.id and g.state = 'waiting'")
  })

  it('572: a meeting’s conversation is its own kind, its notice a notification type the app knows; the newest word on both checks', () => {
    const body = flat(FILES.conversations)
    const types = [...(/notification_type_check check \(type = any \(array\[([^\]]*)\]\)\)/.exec(body)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((v) => v[1])
    // 642 (send later) adds 'email_send_failed' after it, and is the newest word on the type check since.
    // 671 (mentions everywhere) adds 'mentioned' after that, then 688 (record sharing) 'record_shared';
    // 695 (GitHub notices) adds the GitHub types and is the newest word since.
    expect(types).toEqual(NOTIFICATION_TYPES.filter((t) => t !== 'email_send_failed' && t !== 'mentioned' && t !== 'record_shared' && t !== 'github_review_requested' && t !== 'github_pr_comment' && t !== 'github_checks_failed' && t !== 'lead_new' && t !== 'lead_waiting' && t !== 'site_chat_waiting' && t !== 'site_chat_reminder'))
    const newest = (re: RegExp) => [...migrationsInOrder()].reverse().find((m) => re.test(m.sql))!.file
    expect(newest(/add constraint notification_type_check/i)).toBe('766_site_chat.sql')
    // 679 (the CRM around the company) adds 'company' to the target check (src/lib/crm/__tests__/migration-679-680.test.ts
    // holds that it adds nothing else). 687 (comments on canvases and spreadsheets) adds 'canvas' and 'spreadsheet'
    // (src/lib/canvas/__tests__/migration-687-692.test.ts holds that it is 679's list plus those two), and 688
    // (record sharing) restates that same list, so 688 is its newest word since
    // (src/lib/entity-access/__tests__/migration-688.test.ts holds it equal to 687's). 695 (GitHub notices) adds
    // 'github_pr', then 711 (comments on a file) 'attachment'
    // (src/lib/drive/__tests__/migration-711.test.ts), then 754 (a deal's page) 'data_row', the newest word since
    // (src/lib/__tests__/migration-754.test.ts).
    expect(newest(/add constraint notification_target_type_check/i)).toBe('766_site_chat.sql')
    expect(body).toContain("check (kind in ('channel', 'dm', 'meeting'))")
    expect(body).toContain("(kind = 'meeting' and name is not null and char_length(name) between 1 and 80 and dm_key is null and team_id is null)")
    expect(body).toContain("'meeting_waiting'")
    expect(body).toContain("'team_chat_channel'")
  })

  it('585: a meeting link as a booking’s place, beside availability’s video and location, off by default; made per booking, followed by a trigger', () => {
    const body = flat(FILES.bookings)
    expect(body).toContain('alter table public.booking_link add column if not exists call_here boolean not null default false;')
    expect(body).toContain('alter table public.time_offer add column if not exists call_here boolean not null default false;')
    // The booking's meeting: 573's column and unique index; 574's daily allowance for a host's own links skips booking meetings.
    expect(flat(FILES.tables)).toContain('alter table public.meeting add column if not exists booking_id uuid references public.meeting_booking(id) on delete set null;')
    expect(flat(FILES.tables)).toContain('create unique index if not exists meeting_booking_id_key on public.meeting (booking_id) where booking_id is not null;')
    expect(flat(FILES.functions)).toContain('where x.host_member_id = me and x.booking_id is null and x.created_at > now() - interval')
    expect(defined(FILES.bookings).sort()).toEqual(['meeting_booking_changed', 'meeting_booking_follow', 'meeting_create_for_booking'])
    for (const fn of defined(FILES.bookings)) {
      const i = body.indexOf(`function public.${fn}(`)
      expect(body.slice(i, body.indexOf(' as $$', i)), fn).toContain('security definer set search_path = public, pg_temp')
      expect(body, fn).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`))
    }
    expect(body).toContain('grant execute on function public.meeting_create_for_booking(uuid, uuid, text, text) to service_role;')
    expect(body).toContain('grant execute on function public.meeting_booking_changed(uuid, timestamptz, integer, boolean) to service_role;')
    // Made and tied to its booking in one step, the booking's row locked first; never 574's daily allowance.
    const create = body.slice(body.indexOf('function public.meeting_create_for_booking('), body.indexOf('function public.meeting_booking_changed('))
    expect(create).toContain('from public.meeting_booking x where x.id = booking_ref for update;')
    expect(create).toContain('values (meeting_ref, b.workspace_id, ch, host, title_now, digest, nonce, b.starts_at, ends, opens, closes, b.id);')
    expect(create).not.toContain('too many links today')
    expect(create).not.toContain('meeting_make')
    // Every writer of a booking's time or state reaches its meeting: a trigger, which never stops the write.
    expect(body).toContain('create trigger meeting_booking_follow after update of state, starts_at, ends_at on public.meeting_booking for each row execute function public.meeting_booking_follow();')
    expect(body).toContain('create trigger meeting_booking_follow_delete before delete on public.meeting_booking for each row execute function public.meeting_booking_follow();')
    expect(body).toContain("exception when others then raise warning 'meetings: booking % not followed by its meeting: %'")
    // The members' column grant on meeting (573) never gains booking_id.
    expect(flat(FILES.tables)).not.toMatch(/grant select \([^)]*booking_id/)
    // Availability's own functions are not redefined.
    for (const fn of ['book_meeting', 'book_time_offer_slot', 'move_meeting_booking', 'write_meeting_booking', 'book_time_offer_poll']) expect(body).not.toContain(`function public.${fn}(`)
  })
})
