/**
 * agent_run.job_key at a run's first write (src/lib/agent-run/job-key-column.ts):
 * one write on the normal path, carrying the job; before migration 730 (the
 * column missing: PGRST204 or 42703 naming job_key) the write is sent once
 * more without it, so a run starts as it did before. Any other error is
 * returned as is, never retried.
 */
import { describe, expect, it, vi } from 'vitest'
import { isMissingJobKeyColumn, writeWithJobKey } from '../job-key-column'
import { workRunJobKey } from '../run-work-spec-rebuild'
import { agentRunJobKey } from '@/lib/ai/jobs/usage'

const MISSING_POSTGREST = { code: 'PGRST204', message: "Could not find the 'job_key' column of 'agent_run' in the schema cache" }
const MISSING_POSTGRES = { code: '42703', message: 'column "job_key" of relation "agent_run" does not exist' }

describe('isMissingJobKeyColumn', () => {
  it('names only the missing job_key column', () => {
    expect(isMissingJobKeyColumn(MISSING_POSTGREST)).toBe(true)
    expect(isMissingJobKeyColumn(MISSING_POSTGRES)).toBe(true)
    expect(isMissingJobKeyColumn({ code: 'PGRST204', message: "Could not find the 'helper_model' column" })).toBe(false)
    expect(isMissingJobKeyColumn({ code: '23505', message: 'duplicate key job_key' })).toBe(false)
    expect(isMissingJobKeyColumn(null)).toBe(false)
  })
})

describe('writeWithJobKey', () => {
  it('one write on the normal path, with the job', async () => {
    const write = vi.fn(async (_column: Record<string, unknown>) => ({ data: { id: 'run-1' }, error: null }))
    const res = await writeWithJobKey('cloud_coding', write)
    expect(res).toEqual({ data: { id: 'run-1' }, error: null })
    expect(write).toHaveBeenCalledTimes(1)
    expect(write.mock.calls[0][0]).toEqual({ job_key: 'cloud_coding' })
  })

  it.each([['PostgREST', MISSING_POSTGREST], ['Postgres', MISSING_POSTGRES]])('before migration 730 (%s): again without the column', async (_n, missing) => {
    const write = vi
      .fn<(column: Record<string, unknown>) => Promise<{ data: { id: string } | null; error: { code: string; message: string } | null }>>()
      .mockResolvedValueOnce({ data: null, error: missing })
      .mockResolvedValueOnce({ data: { id: 'run-2' }, error: null })
    const res = await writeWithJobKey('helpers', write)
    expect(res.data).toEqual({ id: 'run-2' })
    expect(write.mock.calls.map((c) => c[0])).toEqual([{ job_key: 'helpers' }, {}])
  })

  it('another error is returned as is, not retried', async () => {
    const write = vi.fn(async (_column: Record<string, unknown>) => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }))
    const res = await writeWithJobKey('helpers', write)
    expect(res.error?.code).toBe('23505')
    expect(write).toHaveBeenCalledTimes(1)
  })
})

describe('the job a work run is stamped with is the job its spec and usage rows name', () => {
  it.each([
    [null, 'chat', 'helpers'],
    ['meeting_prep', 'chat', 'briefings'],
    ['dreamer', 'chat', 'dreamer'],
    ['check_in', 'chat', 'helpers'],
    [null, 'delegation', 'helpers'],
    [null, 'attempt', 'helpers'],
    [null, 'loop', 'skills'],
  ])('server helper %s, origin %s: %s', (serverHelper, origin, job) => {
    expect(workRunJobKey(serverHelper, origin)).toBe(job)
    expect(agentRunJobKey({ kind: 'workspace', server_helper: serverHelper, origin })).toBe(job)
  })
})
