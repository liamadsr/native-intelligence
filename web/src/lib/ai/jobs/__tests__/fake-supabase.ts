/**
 * A small in-memory stand-in for the service client, as the AI job code uses
 * it: public.ai_job_setting through from() (select with eq/in, maybeSingle,
 * upsert().select().single(), delete with eq), the usage RPC, and the admin
 * API's user metadata. Made-up data only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { JobSettingRow } from '../store'

type Row = JobSettingRow & { user_id: string }

export interface FakeState {
  rows: Row[]
  /** Error every table call answers with (e.g. { code: 'PGRST205' } before migration 729). */
  tableError: { code?: string; message: string } | null
  usageRow: { reason?: string | null; is_paid_plan?: boolean | null } | null
  rpcError: { message: string } | null
  metadata: Record<string, Record<string, unknown>>
  metadataError: { message: string } | null
  /** Set: reading the account fails (getUserById). */
  readMetadataError?: { message: string } | null
  /**
   * The person's computers (public.user_device), for phase 4's local model.
   * Unset: user_device and local_model_call aren't there (no computer can take a job).
   */
  devices?: Array<{
    user_id: string
    id: string
    name: string
    last_seen_at: string
    local_models: unknown
    capabilities: string[]
    removed_at?: string | null
    platform?: string | null
    /** Migration 734: the coding agents allowed there for background jobs. */
    background_agents?: string[] | null
  }>
  /** The computers' environments (public.environment, kind mac): their coding agents' offers. Unset: not there. */
  environments?: Array<{ owner_user_id: string; device_id: string; kind: 'mac'; offered_workers: unknown }>
  /** Every table query, for counting. */
  queries: Array<{ op: string; filters: Array<[string, unknown]> }>
}

export function fakeState(): FakeState {
  return { rows: [], tableError: null, usageRow: { reason: 'within_limits', is_paid_plan: true }, rpcError: null, metadata: {}, metadataError: null, queries: [] }
}

export function fakeSupabase(state: FakeState): SupabaseClient {
  const from = (table: string) => {
    if (table === 'user_device' || table === 'local_model_call' || table === 'environment') return deviceTable(state, table)
    if (table !== 'ai_job_setting') throw new Error(`unexpected table ${table}`)
    const filters: Array<[string, unknown]> = []
    let op = 'select'
    let payload: Row | null = null
    const match = (r: Row) => {
      const rec = r as unknown as Record<string, unknown>
      return filters.every(([col, v]) => (Array.isArray(v) ? v.includes(rec[col]) : rec[col] === v))
    }
    const run = () => {
      state.queries.push({ op, filters: [...filters] })
      if (state.tableError) return { data: null, error: state.tableError }
      if (op === 'delete') {
        state.rows = state.rows.filter((r) => !match(r))
        return { data: null, error: null }
      }
      if (op === 'upsert' && payload) {
        const p = payload
        state.rows = state.rows.filter((r) => !(r.user_id === p.user_id && r.job_key === p.job_key))
        state.rows.push(p)
        return { data: [p], error: null }
      }
      return { data: state.rows.filter(match), error: null }
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (col: string, v: unknown) => (filters.push([col, v]), builder),
      in: (col: string, v: unknown[]) => (filters.push([col, v]), builder),
      upsert: (row: Row) => ((op = 'upsert'), (payload = row), builder),
      delete: () => ((op = 'delete'), builder),
      maybeSingle: async () => {
        const res = run()
        return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : null, error: res.error }
      },
      single: async () => {
        const res = run()
        return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : null, error: res.error }
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    }
    return builder
  }
  return {
    from,
    rpc: async () => (state.rpcError ? { data: null, error: state.rpcError } : { data: state.usageRow ? [state.usageRow] : [], error: null }),
    auth: {
      admin: {
        getUserById: async (id: string) =>
          state.readMetadataError
            ? { data: { user: null }, error: state.readMetadataError }
            : { data: { user: { id, user_metadata: state.metadata[id] ?? {} } }, error: null },
        updateUserById: async (id: string, attrs: { user_metadata: Record<string, unknown> }) => {
          if (state.metadataError) return { data: null, error: state.metadataError }
          state.metadata[id] = { ...(state.metadata[id] ?? {}), ...attrs.user_metadata }
          return { data: { user: { id } }, error: null }
        },
      },
    },
  } as unknown as SupabaseClient
}

/** user_device (filtered by eq and is), environment and local_model_call (empty), read only; missing when `devices` is unset. */
function deviceTable(state: FakeState, table: string) {
  const filters: Array<[string, unknown]> = []
  const run = () => {
    if (!state.devices) return { data: null, error: { code: 'PGRST205', message: `Could not find the table public.${table}` } }
    if (table === 'local_model_call') return { data: [], error: null }
    if (table === 'environment') {
      if (!state.environments) return { data: null, error: { code: 'PGRST205', message: 'Could not find the table public.environment' } }
      return { data: state.environments.filter((e) => filters.every(([c, v]) => ((e as Record<string, unknown>)[c] ?? null) === v)), error: null }
    }
    return { data: state.devices.filter((d) => filters.every(([c, v]) => ((d as Record<string, unknown>)[c] ?? null) === v)), error: null }
  }
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (c: string, v: unknown) => (filters.push([c, v]), builder),
    is: (c: string, v: unknown) => (filters.push([c, v]), builder),
    limit: () => builder,
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  }
  return builder
}

/** A row as the table holds it. */
export function row(userId: string, jobKey: string, fields: Partial<JobSettingRow> = {}): Row {
  return {
    user_id: userId,
    job_key: jobKey,
    engine: 'ours',
    model: null,
    effort: null,
    device_id: null,
    if_unavailable: null,
    wait_minutes: null,
    wait_then: null,
    updated_at: '2026-12-01T10:00:00.000Z',
    ...fields,
  }
}
