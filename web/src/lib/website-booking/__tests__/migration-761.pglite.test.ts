/**
 * Migration 761 on the real engine: holds, the shared limit on a day, the
 * same reference twice, and what the website still has to hear, written with
 * the change itself. Two at the same moment are scripts/website-booking/race.ts's,
 * which needs a Postgres with more than one connection.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, attempt, loadPglite, type Db } from '@/lib/ai/jobs/__tests__/pglite-migrations'
import { openEngine } from './pg'

const ANA = 'a0000000-0000-4000-8000-000000000001'
const TEAM = 'b0000000-0000-4000-8000-000000000001'
const LINK = 'c0000000-0000-4000-8000-000000000001'
const SITE = 'd0000000-0000-4000-8000-000000000001'
const at = (h: number, day = 9) => `2027-03-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`
const DAY = [at(5), at(5, 10)] as const

const engine = !!(await loadPglite())
describe.skipIf(!engine)('761 on PGlite', () => {
  let db: Db
  const one = async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
  const uuid = async () => (await one<{ id: string }>('select gen_random_uuid() as id')).id
  const hold = async (ref: string, h: number, cap: number | null = 4) =>
    (await one<{ r: { status: string; id: string } }>(`select public.website_hold('${SITE}', $1, $2, $3, now() + interval '30 minutes', $4, $5, $6) as r`, [ref, at(h), at(h + 1), ...DAY, cap])).r
  const booking = async (h: number) => ({ id: await uuid(), workspace_id: TEAM, host_user_id: ANA, host_name: 'Fernhill', source: 'customer', channel: 'website', guest_name: 'Helen', title: 'Pickup: Helen', starts_at: at(h), ends_at: at(h + 1), state: 'requested', manage_token_hash: 'none' })
  const book = async (ref: string, h: number, cap: number | null = 4, row: object = {}) => {
    const b = await booking(h)
    return (await one<{ r: { status: string; id: string; booking_id: string } }>(`select public.website_book('${SITE}', $1, $2::jsonb, now() + interval '24 hours', $3, $4, $5, $6::jsonb) as r`, [ref, JSON.stringify(b), ...DAY, cap, JSON.stringify(row)])).r
  }
  const byPhone = async (h: number, cap = 4) => (await one<{ r: { status: string } }>(`select public.book_meeting_in_day($1::jsonb, array['${ANA}']::uuid[], null, $2, $3, $4) as r`, [JSON.stringify({ ...(await booking(h)), channel: 'phone' }), ...DAY, cap])).r.status
  const confirm = (id: string) => db.query(`update public.meeting_booking set state = 'confirmed' where id = $1`, [id])
  const known = async (id: string, state: string, h: number, seq: number | null = null) => (await one<{ s: number }>('select public.website_booking_known($1, $2, $3, $4) as s', [id, state, at(h), seq])).s
  const waiting = async () => (await db.query<{ state: string; starts_at: Date; seq: number; tell: boolean }>('select state, starts_at, seq, tell from public.website_change where delivered_at is null order by seq')).rows.map((r) => ({ ...r, starts_at: r.starts_at.toISOString() }))

  beforeAll(async () => {
    db = (await openEngine())!
    await db.exec(`insert into auth.users values ('${ANA}'); insert into public.workspace values ('${TEAM}', '{"calls": {"per_day": 4}}');
      insert into public.booking_link (id, workspace_id, purpose) values ('${LINK}', '${TEAM}', 'job');
      insert into public.website_connection (id, workspace_id, owner_user_id, link_id, host, key_hash, key_last4, secret_encrypted) values ('${SITE}', '${TEAM}', '${ANA}', '${LINK}', 'fernhill.example', repeat('a', 64), '4f2c', 'x')`)
  })
  afterAll(async () => { await db?.close() })
  beforeEach(async () => { await db.exec('delete from public.website_booking; delete from public.meeting_booking; delete from public.host_time_claim; delete from public.website_request') })

  it('is the server’s alone, and keeps one live connection per link', async () => {
    for (const t of ['website_connection', 'website_booking', 'website_change', 'website_owner_email', 'website_booking_event', 'website_request']) {
      expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select 1 from public.${t}`))).toMatch(/permission denied/)
      expect(await asRole(db, 'service_role', null, () => attempt(db, `select 1 from public.${t}`))).toBeNull()
    }
    expect(await asRole(db, 'authenticated', ANA, () => attempt(db, `select public.website_release('${SITE}', 'x')`))).toMatch(/permission denied/)
    const again = `insert into public.website_connection (workspace_id, owner_user_id, link_id, host, key_hash, key_last4, secret_encrypted, disconnected_at) values ('${TEAM}', '${ANA}', '${LINK}', 'fernhill.example', repeat('b', 64), '4f2c', 'x', `
    expect(await attempt(db, `${again}null)`)).toMatch(/website_connection_live_key/)
    expect(await attempt(db, `${again}now())`)).toBeNull()
  })

  it('moves a limit calls were set to onto the job link, the first time only', async () => {
    const cap = async () => (await one<{ daily_cap: number | null }>(`select daily_cap from public.booking_link where id = '${LINK}'`)).daily_cap
    const { runFile } = await import('@/lib/ai/jobs/__tests__/pglite-migrations')
    const { MIGRATION_761 } = await import('./schema')
    // A second run: an owner who took the limit off keeps it off.
    await runFile(db, MIGRATION_761)
    expect(await cap()).toBeNull()
    // As the first run finds it, before there is such a table.
    const from = MIGRATION_761.indexOf('do $$')
    await db.exec('alter table public.website_connection rename to not_yet')
    await db.exec(MIGRATION_761.slice(from, MIGRATION_761.indexOf('$$;', from) + 3))
    await db.exec('alter table public.not_yet rename to website_connection')
    expect(await cap()).toBe(4)
  })

  it('holds a time for one, moves the hold, and lets it go', async () => {
    expect((await hold('a', 14)).status).toBe('ok')
    expect((await hold('a', 14)).status).toBe('ok')
    expect((await hold('b', 14)).status).toBe('taken')
    expect(await byPhone(14)).toBe('taken')
    expect((await hold('b', 15)).status).toBe('ok')
    // Its next pick is taken: what it held is still held.
    expect((await hold('b', 14)).status).toBe('taken')
    expect((await hold('c', 15)).status).toBe('taken')
    expect((await hold('b', 16)).status).toBe('ok')
    expect((await hold('c', 15)).status).toBe('ok')
    expect((await one<{ r: boolean }>(`select public.website_release('${SITE}', 'c') as r`)).r).toBe(true)
    expect(await byPhone(15)).toBe('booked')
  })

  it('a hold that ran out holds nothing', async () => {
    await hold('a', 14)
    await db.exec(`update public.host_time_claim set expires_at = now() - interval '1 second'; update public.website_booking set hold_until = now() - interval '1 second'`)
    expect((await hold('b', 14)).status).toBe('ok')
    // The first comes back too late, and hears it.
    expect((await book('a', 14)).status).toBe('taken')
  })

  it('books its own hold once, however often it is asked', async () => {
    await hold('a', 14)
    const first = await book('a', 14)
    expect(first.status).toBe('booked')
    const again = await book('a', 14)
    expect(again).toMatchObject({ status: 'exists', booking_id: first.booking_id })
    expect((await book('b', 14)).status).toBe('taken')
    expect((await one<{ n: number }>('select count(*)::int as n from public.meeting_booking')).n).toBe(1)
    expect((await one<{ r: boolean }>(`select public.website_release('${SITE}', 'a') as r`)).r).toBe(false)
  })

  it('four in a day, whoever takes them, and a refused booking keeps its hold', async () => {
    expect([await byPhone(14), (await book('a', 15)).status, (await hold('b', 16)).status, await byPhone(17)]).toEqual(['booked', 'booked', 'ok', 'booked'])
    expect((await hold('c', 18)).status).toBe('day_full')
    expect((await book('c', 18)).status).toBe('day_full')
    expect(await byPhone(18)).toBe('day_full')
    // The hold is the fourth itself: it doesn't count against its own booking.
    expect((await book('b', 16)).status).toBe('booked')
    expect((await book('d', 18, null)).status).toBe('booked')
  })

  it('writes what the website must hear with the change, once, as the whole truth', async () => {
    const { id, booking_id } = await book('a', 14)
    await confirm(booking_id)
    expect(await waiting()).toEqual([])
    expect(await known(id, 'booked', 14)).toBe(1)
    const move = (from: number, to: number) => db.query(`select public.move_meeting_booking($1, $2, $3, $4, null)`, [booking_id, at(from), at(to), at(to + 1)])
    await move(14, 16)
    expect(await waiting()).toEqual([{ state: 'booked', starts_at: at(16), seq: 2, tell: true }])
    // Moved again before it was heard: one change, the last.
    await move(16, 17)
    expect(await waiting()).toEqual([{ state: 'booked', starts_at: at(17), seq: 3, tell: true }])
    // Put back where the website thinks it is: there is nothing to say.
    await move(17, 14)
    expect(await waiting()).toEqual([])
    // The customer moves it through the website: it knows, so nothing is said.
    await move(14, 18)
    expect(await known(id, 'booked', 18)).toBeGreaterThan(3)
    expect(await waiting()).toEqual([])
    await db.query(`update public.meeting_booking set state = 'cancelled' where id = $1`, [booking_id])
    expect(await waiting()).toMatchObject([{ state: 'cancelled', tell: true }])
    // One the owner called off isn't booked again by a repeat.
    expect((await book('a', 14)).status).toBe('exists')
  })

  it('a rolled back move says nothing', async () => {
    const { id, booking_id } = await book('a', 14)
    await confirm(booking_id)
    await known(id, 'booked', 14)
    await db.exec('begin')
    await db.query(`select public.move_meeting_booking($1, $2, $3, $4, null)`, [booking_id, at(14), at(16), at(17)])
    await db.exec('rollback')
    expect(await waiting()).toEqual([])
  })

  it('an answer heard late never undoes a newer one', async () => {
    const { id, booking_id } = await book('a', 14)
    await confirm(booking_id)
    await known(id, 'booked', 14)
    await db.query(`select public.move_meeting_booking($1, $2, $3, $4, null)`, [booking_id, at(14), at(16), at(17)])
    // On its way to the website when the customer moved it again there.
    await db.query(`select public.move_meeting_booking($1, $2, $3, $4, null)`, [booking_id, at(16), at(18), at(19)])
    await known(id, 'booked', 18)
    await known(id, 'booked', 16, 2)
    expect(await waiting()).toEqual([])
    expect((await one<{ s: Date }>('select site_starts_at as s from public.website_booking')).s.toISOString()).toBe(at(18))
  })

  it('waits for the owner’s choice on a clash, and settles a cancel without a second email', async () => {
    const { id, booking_id } = await book('a', 14)
    await confirm(booking_id)
    await known(id, 'booked', 14)
    await db.query(`update public.website_booking set clash = '{"name":"Dana"}' where id = $1`, [id])
    await known(id, 'pending', 15)
    expect(await waiting()).toEqual([])
    await db.query(`update public.website_booking set clash = null where id = $1`, [id])
    await known(id, 'pending', 15)
    expect(await waiting()).toMatchObject([{ state: 'booked', starts_at: at(14), tell: true }])
    await known(id, 'cancelling', 14)
    await db.query(`update public.meeting_booking set state = 'cancelled' where id = $1`, [booking_id])
    expect(await waiting()).toMatchObject([{ state: 'cancelled', tell: false }])
  })

  it('counts a key’s calls', async () => {
    const ask = async () => (await one<{ r: boolean }>(`select public.website_request_allowed('${SITE}', 'write', 2, 3600) as r`)).r
    expect([await ask(), await ask(), await ask()]).toEqual([true, true, false])
    await db.exec(`update public.website_request set since = now() - interval '61 minutes'`)
    expect(await ask()).toBe(true)
  })
})
