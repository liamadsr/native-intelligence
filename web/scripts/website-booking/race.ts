/**
 * Two bookings at the same moment, 50 times each way, on a real Postgres with
 * a connection for each side (PGlite, which the tests use, has only one).
 *
 *   npx tsx scripts/website-booking/race.ts <command that opens psql>
 *
 * e.g. on a throwaway local server:
 *   npx tsx scripts/website-booking/race.ts docker exec -i <container> psql -U postgres
 *
 * It makes a database of its own, `ni_race_…`, with the tables and functions
 * of the migration files, and drops it at the end. Never point it at a server
 * that holds anything.
 */
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { ENGINE, MIGRATION_761 } from '../../src/lib/website-booking/__tests__/schema'

const [command, ...args] = process.argv.slice(2)
if (!command) throw new Error('Pass the command that opens psql')

const ROUNDS = 50
const EVERY_MS = 60
const DB = `ni_race_${randomBytes(4).toString('hex')}`
const [ANA, TEAM, LINK, SITE] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]

function psql(sql: string, db = DB): Promise<string[]> {
  return new Promise((done, fail) => {
    const p = spawn(command, [...args, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', db])
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', fail)
    p.on('close', (code) => (code ? fail(new Error(err.slice(0, 600))) : done(out.split('\n').filter((l) => l.startsWith('>')))))
    p.stdin.end(sql)
  })
}

const at = (round: number, hour: number) => new Date(Date.UTC(2027, 5, 1 + round, hour)).toISOString()
const day = (round: number) => `'${at(round, 4)}', '${at(round + 1, 4)}'`
const q = (o: object) => `'${JSON.stringify(o).replaceAll("'", "''")}'::jsonb`
const booking = (round: number, hour: number, channel: string, id: string = randomUUID()) => ({ id, workspace_id: TEAM, host_user_id: ANA, host_name: 'Fernhill', source: 'customer', channel, guest_name: 'A customer', title: 'Pickup', starts_at: at(round, hour), ends_at: at(round, hour + 1), state: 'confirmed', manage_token_hash: 'none' })
const byPhone = (r: number, h: number, id?: string) => `public.book_meeting_in_day(${q(booking(r, h, 'phone', id))}, array['${ANA}']::uuid[], null, ${day(r)}, 4)`
const byWebsite = (r: number, h: number, ref: string) => `public.website_book('${SITE}', '${ref}', ${q(booking(r, h, 'website'))}, now() + interval '1 day', ${day(r)}, 4, '{}'::jsonb)`
const held = (r: number, h: number, ref: string) => `public.website_hold('${SITE}', '${ref}', '${at(r, h)}', '${at(r, h + 1)}', now() + interval '30 minutes', ${day(r)}, 4)`

const YES = new Set(['booked', 'ok', 'moved', 'exists'])

/** Every side runs its line of a round at one instant, each on its own connection. Returns the answers by round. */
async function race(sides: Array<(round: number) => string>): Promise<string[][]> {
  const [now] = await psql(`select '>' || extract(epoch from clock_timestamp())`)
  const first = Number(now.slice(1)) + 1.5
  const answers = await Promise.all(
    sides.map((side) =>
      psql(Array.from({ length: ROUNDS }, (_, r) => `select pg_sleep(greatest(0, ${first + (r * EVERY_MS) / 1000} - extract(epoch from clock_timestamp())));\nselect '>' || (r ->> 'status') from (select ${side(r)} as r) x;`).join('\n')),
    ),
  )
  return Array.from({ length: ROUNDS }, (_, r) => answers.map((a) => a[r]?.slice(1) ?? 'no answer'))
}

let bad = 0
async function check(what: string, wins: number, sides: Array<(round: number) => string>, before?: string, after?: (n: number) => string) {
  await psql('delete from public.website_booking; delete from public.meeting_booking; delete from public.host_time_claim;')
  if (before) await psql(before)
  const rounds = await race(sides)
  const right = rounds.filter((r) => r.filter((s) => YES.has(s)).length === wins).length
  const won = sides.map((_, i) => rounds.filter((r) => YES.has(r[i])).length)
  let kept = ''
  if (after) {
    const [n] = await psql(after(ROUNDS))
    kept = `; ${n.slice(1)}`
    if (!n.startsWith('>right')) bad++
  }
  if (right !== ROUNDS) bad++
  const said = [...new Set(rounds.flat())].join(', ')
  console.log(`${right === ROUNDS ? 'ok ' : 'BAD'} ${what}: ${right} of ${ROUNDS} right; yes per side ${won.join(' / ')}; answers: ${said}${kept}`)
}

const live = (perDay: number) => () =>
  `select '>' || case when count(*) = ${ROUNDS} and min(n) = ${perDay} and max(n) = ${perDay} then 'right' else 'WRONG' end || ': ' || min(n) || ' to ' || max(n) || ' a day kept' from (select date_trunc('day', starts_at) d, count(*) n from public.meeting_booking where state = 'confirmed' group by 1) x`

async function main() {
  await psql(`create database ${DB}`, 'postgres')
  try {
    await psql('create extension btree_gist;')
    // Roles are the whole server's: a second run finds them there.
    await psql(ENGINE.replace(/create role (\w+) ([^;]*);/g, (made, name) => `do $r$ begin if not exists (select from pg_roles where rolname = '${name}') then ${made} end if; end $r$;`))
    await psql(MIGRATION_761)
    await psql(`insert into auth.users (id) values ('${ANA}'); insert into public.workspace (id) values ('${TEAM}');
      insert into public.booking_link (id, workspace_id, purpose, daily_cap) values ('${LINK}', '${TEAM}', 'job', 4);
      insert into public.website_connection (id, workspace_id, owner_user_id, link_id, host, key_hash, key_last4, secret_encrypted) values ('${SITE}', '${TEAM}', '${ANA}', '${LINK}', 'fernhill.example', repeat('a', 64), '4f2c', 'x');`)

    await check('website and phone, one hour', 1, [(r) => byWebsite(r, 14, `a${r}`), (r) => byPhone(r, 14)], undefined, live(1))
    await check('website hold and phone, one hour', 1, [(r) => held(r, 14, `h${r}`), (r) => byPhone(r, 14)])
    const three = Array.from({ length: ROUNDS }, (_, r) => [9, 10, 11].map((h) => `select ${byPhone(r, h + 5)};`).join('\n')).join('\n')
    await check('the fourth of a day, two hours at once', 1, [(r) => byWebsite(r, 18, `b${r}`), (r) => byPhone(r, 19)], three, live(4))
    await check('five hours at once in an empty day of four', 4, [(r) => byWebsite(r, 14, `c${r}`), (r) => byPhone(r, 15), (r) => byWebsite(r, 16, `d${r}`), (r) => byPhone(r, 17), (r) => byWebsite(r, 18, `e${r}`)], undefined, live(4))
    await check('one booking sent twice', 2, [(r) => byWebsite(r, 14, `f${r}`), (r) => byWebsite(r, 14, `f${r}`)], undefined, live(1))
    const ids = Array.from({ length: ROUNDS }, () => randomUUID())
    const moved = (r: number, to: number) => `public.move_meeting_in_day('${ids[r]}', '${at(r, 14)}', '${at(r, to)}', '${at(r, to + 1)}', null, ${day(r)}, 4)`
    await check('one booking moved from both sides', 1, [(r) => moved(r, 16), (r) => moved(r, 18)], ids.map((id, r) => `select ${byPhone(r, 14, id)};`).join('\n'), live(1))
  } finally {
    await psql(`drop database ${DB} with (force)`, 'postgres')
  }
  console.log(bad ? `${bad} checks failed` : 'All right.')
  process.exitCode = bad ? 1 : 0
}
void main()
