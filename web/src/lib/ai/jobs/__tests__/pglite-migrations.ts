/**
 * Run migration files on PGlite (a real Postgres engine compiled to wasm) for
 * the engine checks of 729 and 730 (migrations-729-730.pglite.test.ts).
 *
 * PGlite is not a dependency of this repository (as in migration-721.test.ts):
 * the engine checks run only where it resolves, from
 * `PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js`
 * (a scratch install) or an installed `@electric-sql/pglite`, and are skipped
 * otherwise. No network: PGlite runs in-process.
 */

export interface Db {
  exec(sql: string): Promise<unknown>
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
  close(): Promise<void>
}

export async function loadPglite(): Promise<(new () => Db) | null> {
  const spec = process.env.PGLITE_MODULE || '@electric-sql/pglite'
  try {
    const mod = (await import(/* @vite-ignore */ spec)) as { PGlite: new () => Db }
    return mod.PGlite
  } catch {
    return null
  }
}

/**
 * Split a SQL file into its statements as psql does: on `;` outside quotes,
 * quoted identifiers, dollar-quoted bodies and comments. Comments are dropped.
 */
export function splitStatements(sql: string): string[] {
  const out: string[] = []
  let cur = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const next = sql[i + 1]
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      i = end === -1 ? sql.length : end
      continue
    }
    if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? sql.length : end + 2
      continue
    }
    if (c === "'" || c === '"') {
      let j = i + 1
      while (j < sql.length) {
        if (sql[j] === c && sql[j + 1] === c) j += 2
        else if (sql[j] === c) break
        else j++
      }
      cur += sql.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0]
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length)
        const stop = end === -1 ? sql.length : end + tag.length
        cur += sql.slice(i, stop)
        i = stop
        continue
      }
    }
    if (c === ';') {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
      i++
      continue
    }
    cur += c
    i++
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** What running a file statement by statement did. */
export interface RunReport {
  statements: number
  /**
   * Statements PGlite cannot run as written, run in an equivalent form
   * instead (only CREATE INDEX CONCURRENTLY: see runFile).
   */
  substituted: { statement: string; ranInstead: string }[]
}

const CONCURRENTLY = /^create\s+index\s+concurrently\s/i

/**
 * Run a migration file as `psql -v ON_ERROR_STOP=1 -f` does: one statement at
 * a time, each in its own implicit transaction unless the file's own
 * begin/commit groups them, stopping at the first error (thrown, naming the
 * statement).
 *
 * CREATE INDEX CONCURRENTLY: PGlite is a single-backend engine and cannot
 * build an index concurrently: the statement fails ("tuple concurrently
 * updated"), leaves an INVALID index, and PGlite then cannot drop it either
 * (pglite-limits in the test shows both). So that one statement is run
 * without the word CONCURRENTLY, as written otherwise, and the report says so.
 */
export async function runFile(db: Db, sql: string): Promise<RunReport> {
  const report: RunReport = { statements: 0, substituted: [] }
  for (const statement of splitStatements(sql)) {
    report.statements++
    let run = statement
    if (CONCURRENTLY.test(statement)) {
      run = statement.replace(/\s+concurrently\s+/i, ' ')
      report.substituted.push({ statement, ranInstead: run })
    }
    try {
      await db.exec(run)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(`${message}\n  in: ${run.slice(0, 200)}`)
    }
  }
  return report
}

/**
 * Supabase's roles, auth schema and default grants, cut to what 729 and 730
 * touch: anon/authenticated/service_role (service_role bypasses RLS),
 * auth.users, auth.uid() from the request's claim, and the default privileges
 * Supabase gives the API roles on everything created in public (so a
 * migration's REVOKE is what keeps a role out, as in production).
 */
export const SUPABASE_BASE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`

/** 410's user_device, cut to its key and name. */
export const USER_DEVICE = `
  create table public.user_device (
    user_id uuid not null references auth.users(id) on delete cascade,
    id uuid not null,
    name text not null default '',
    primary key (user_id, id)
  );
  alter table public.user_device enable row level security;
`

/**
 * 158's ai_usage_logs (every column, its RLS and owner SELECT policy), 410's
 * agent_run cut to its id and kind, and log_ai_usage / log_ai_usage_once cut
 * to their insert: 199's log_ai_usage inserts p_metadata into metadata in the
 * same column list as here (its plan and credit bookkeeping is left out), and
 * 278's log_ai_usage_once calls it. Both security definer, as theirs.
 */
export const USAGE_BASE = `
  create table public.ai_usage_logs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    provider text not null,
    model text not null,
    feature text not null,
    input_tokens integer not null default 0,
    output_tokens integer not null default 0,
    estimated_cost_usd numeric not null default 0,
    request_duration_ms integer,
    edge_function text,
    metadata jsonb,
    created_at timestamptz not null default now(),
    cost_source text,
    audio_seconds integer not null default 0,
    stripe_meter_event_id text
  );
  create index idx_ai_usage_logs_user_created on public.ai_usage_logs (user_id, created_at desc);
  alter table public.ai_usage_logs enable row level security;
  create policy "Users can view own usage" on public.ai_usage_logs
    for select to authenticated using (auth.uid() = user_id);

  create table public.agent_run (id uuid primary key default gen_random_uuid(), kind text not null default 'work');
  alter table public.agent_run enable row level security;

  create function public.log_ai_usage(
    p_user_id uuid, p_provider text, p_model text, p_feature text,
    p_input_tokens integer, p_output_tokens integer, p_duration_ms integer default null,
    p_edge_function text default null, p_metadata jsonb default null,
    p_cost_usd numeric default null, p_audio_seconds integer default 0
  ) returns table (log_id uuid) language plpgsql security definer as $function$
  declare v_log_id uuid;
  begin
    insert into ai_usage_logs (user_id, provider, model, feature, input_tokens, output_tokens, estimated_cost_usd, cost_source, request_duration_ms, edge_function, metadata, audio_seconds)
    values (p_user_id, p_provider, p_model, p_feature, p_input_tokens, p_output_tokens, coalesce(p_cost_usd, 0), 'caller', p_duration_ms, p_edge_function, p_metadata, p_audio_seconds)
    returning id into v_log_id;
    return query select v_log_id;
  end;
  $function$;
  create table public.ai_usage_idempotency (idempotency_key text primary key, user_id uuid not null, feature text not null);
  create function public.log_ai_usage_once(
    p_idempotency_key text, p_user_id uuid, p_provider text, p_model text, p_feature text,
    p_input_tokens integer, p_output_tokens integer, p_duration_ms integer default null,
    p_edge_function text default null, p_metadata jsonb default null,
    p_cost_usd numeric default null, p_audio_seconds integer default 0
  ) returns table (log_id uuid, duplicate boolean) language plpgsql security definer set search_path = public, pg_temp as $function$
  begin
    insert into public.ai_usage_idempotency (idempotency_key, user_id, feature) values (p_idempotency_key, p_user_id, p_feature)
      on conflict (idempotency_key) do nothing;
    if not found then return query select null::uuid, true; return; end if;
    return query select l.log_id, false from public.log_ai_usage(p_user_id, p_provider, p_model, p_feature, p_input_tokens, p_output_tokens,
      p_duration_ms, p_edge_function, p_metadata, p_cost_usd, p_audio_seconds) l;
  end;
  $function$;
  revoke all on function public.log_ai_usage(uuid, text, text, text, integer, integer, integer, text, jsonb, numeric, integer) from public, anon, authenticated;
  revoke all on function public.log_ai_usage_once(text, uuid, text, text, text, integer, integer, integer, text, jsonb, numeric, integer) from public, anon, authenticated;
`

/** Run `fn` as `role` (with `sub` as auth.uid()), always back to the superuser after. */
export async function asRole<T>(db: Db, role: 'anon' | 'authenticated' | 'service_role', sub: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}`)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? ''])
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`)
  }
}

/** The error message of `sql`, or null when it ran. */
export async function attempt(db: Db, sql: string, params?: unknown[]): Promise<string | null> {
  try {
    if (params) await db.query(sql, params)
    else await db.exec(sql)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
