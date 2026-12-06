/**
 * The main agent's pick: in phase 1 the account (`agent_model`) is its one
 * store. No ai_job_setting row is ever read or written for it, so nothing
 * can hold a second copy that disagrees.
 */
import { describe, expect, it, vi } from 'vitest'
import { readAccountAgentModel, readAgentModelPlan, readSavedAgentModel, saveAgentModel } from '../agent-model-store'
import { fakeState, fakeSupabase, row } from '../jobs/__tests__/fake-supabase'

const USER = '00000000-0000-4000-8000-0000000000bb'

describe('readSavedAgentModel', () => {
  it('reads the account; a row for the job (one left by hand) is ignored', async () => {
    const state = fakeState()
    state.rows.push(row(USER, 'main_messages', { model: 'claude-opus-5-5' }))
    state.metadata[USER] = { agent_model: 'gpt-5.6-luna' }
    expect(await readSavedAgentModel(fakeSupabase(state), USER)).toBe('gpt-5.6-luna')
    expect(state.queries).toEqual([])
  })

  it('nothing saved, Auto, or something that is no pick: Auto', async () => {
    for (const agent_model of [undefined, null, 'auto', 'claude-haiku-5-5', 42]) {
      const state = fakeState()
      state.metadata[USER] = { agent_model }
      expect(await readSavedAgentModel(fakeSupabase(state), USER), String(agent_model)).toBeNull()
    }
  })

  it('works with no table at all (before 729)', async () => {
    const state = fakeState()
    state.tableError = { code: 'PGRST205', message: 'no table' }
    state.metadata[USER] = { agent_model: 'gpt-5.6-terra' }
    expect(await readSavedAgentModel(fakeSupabase(state), USER)).toBe('gpt-5.6-terra')
  })

  it('a failed account read runs Auto for a turn, and throws for the page', async () => {
    const state = fakeState()
    state.readMetadataError = { message: 'down' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await readSavedAgentModel(fakeSupabase(state), USER)).toBeNull()
    warn.mockRestore()
    await expect(readAccountAgentModel(fakeSupabase(state), USER)).rejects.toMatchObject({ message: 'down' })
  })
})

describe('saveAgentModel', () => {
  it('a pick and Auto go to the account only, beside the rest of it; no row is written', async () => {
    const state = fakeState()
    state.metadata[USER] = { assistant_name: 'Mabel' }
    const supabase = fakeSupabase(state)
    await saveAgentModel(supabase, USER, 'claude-sonnet-5-5')
    expect(state.rows).toEqual([])
    expect(state.queries).toEqual([])
    expect(state.metadata[USER]).toEqual({ assistant_name: 'Mabel', agent_model: 'claude-sonnet-5-5' })
    expect(await readSavedAgentModel(supabase, USER)).toBe('claude-sonnet-5-5')

    await saveAgentModel(supabase, USER, null)
    expect(state.metadata[USER]).toEqual({ assistant_name: 'Mabel', agent_model: null })
    expect(await readSavedAgentModel(supabase, USER)).toBeNull()
  })

  it('throws when the account doesn\'t take it, and the account keeps what it had', async () => {
    const state = fakeState()
    state.metadata[USER] = { agent_model: 'claude-opus-5-5' }
    state.metadataError = { message: 'nope' }
    await expect(saveAgentModel(fakeSupabase(state), USER, 'gpt-5.6-luna')).rejects.toMatchObject({ message: 'nope' })
    expect(state.metadata[USER]).toEqual({ agent_model: 'claude-opus-5-5' })
  })
})

describe('readAgentModelPlan', () => {
  it('is the chat\'s own usage check', async () => {
    const state = fakeState()
    const supabase = fakeSupabase(state)
    state.usageRow = { reason: 'within_limits', is_paid_plan: true }
    expect(await readAgentModelPlan(supabase, USER)).toBe('paid')
    state.usageRow = { reason: 'chatgpt_plan', is_paid_plan: false }
    expect(await readAgentModelPlan(supabase, USER)).toBe('chatgpt')
    state.usageRow = { reason: 'subscription_required', is_paid_plan: false }
    expect(await readAgentModelPlan(supabase, USER)).toBe('unpaid')
    state.rpcError = { message: 'down' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await readAgentModelPlan(supabase, USER)).toBeNull()
    warn.mockRestore()
  })
})
