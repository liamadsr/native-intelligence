/**
 * The one reader of a conversation job's setting (conversation-setting.ts):
 * for 'main_messages' a row on another engine wins over the account's pick,
 * else the pick (lent a rule-only row's rule), else a rule-only row, else
 * Auto; the other two jobs are their rows. It never throws. Made-up data.
 */
import { describe, expect, it } from 'vitest'
import { accountPickSetting, mainMessagesSetting, readConversationJobSetting } from '../conversation-setting'
import type { JobSetting } from '../store'
import { fakeState, fakeSupabase, row } from './fake-supabase'

const USER = '00000000-0000-4000-8000-0000000000e1'
const MAC = 'ee000000-0000-4000-8000-0000000000e1'

const setting = (fields: Partial<JobSetting>): JobSetting => ({ ...accountPickSetting('x'), model: null, ...fields })

describe('mainMessagesSetting', () => {
  it('a row on a computer engine is the setting, whatever the account says', () => {
    const r = setting({ engine: 'local', deviceId: MAC })
    expect(mainMessagesSetting(r, 'claude-sonnet-5-5')).toEqual({ setting: r, stored: 'table' })
  })
  it('else the account pick, carrying a row’s rule', () => {
    expect(mainMessagesSetting(null, 'gpt-5.6-luna')).toEqual({ setting: accountPickSetting('gpt-5.6-luna'), stored: 'account' })
    const rule = setting({ ifUnavailable: 'wait', waitMinutes: 30, waitThen: 'fallback' })
    expect(mainMessagesSetting(rule, 'gpt-5.6-luna')).toMatchObject({ stored: 'account', setting: { engine: 'ours', model: 'gpt-5.6-luna', ifUnavailable: 'wait', waitMinutes: 30, waitThen: 'fallback' } })
  })
  it('a rule-only row with no pick is the rule alone; nothing at all is Auto', () => {
    const rule = setting({ ifUnavailable: 'skip', model: 'left-by-hand' })
    expect(mainMessagesSetting(rule, null)).toMatchObject({ stored: 'table', setting: { engine: 'ours', model: null, ifUnavailable: 'skip' } })
    expect(mainMessagesSetting(setting({}), null)).toBeNull()
    expect(mainMessagesSetting(null, null)).toBeNull()
  })
})

describe('readConversationJobSetting', () => {
  it('main_messages: the row on Claude Code beats the account’s pick', async () => {
    const state = fakeState()
    state.rows.push(row(USER, 'main_messages', { engine: 'claude_code', device_id: MAC, model: 'opus' }))
    state.metadata[USER] = { agent_model: 'claude-sonnet-5-5' }
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'main_messages')).toMatchObject({ engine: 'claude_code', deviceId: MAC, model: 'opus' })
  })
  it('main_messages: no row, the pick; before migration 729, still the pick', async () => {
    const state = fakeState()
    state.metadata[USER] = { agent_model: 'gpt-5.6-luna' }
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'main_messages')).toMatchObject({ engine: 'ours', model: 'gpt-5.6-luna' })
    state.tableError = { code: 'PGRST205', message: 'no table' }
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'main_messages')).toMatchObject({ engine: 'ours', model: 'gpt-5.6-luna' })
  })
  it('main_messages: nothing readable is Auto, never a throw', async () => {
    const state = fakeState()
    state.tableError = { message: 'down' }
    state.readMetadataError = { message: 'down' }
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'main_messages')).toBeNull()
  })
  it('meetings and main_scheduled: their own rows only (the account’s pick is not theirs)', async () => {
    const state = fakeState()
    state.metadata[USER] = { agent_model: 'gpt-5.6-luna' }
    state.rows.push(row(USER, 'meetings', { engine: 'local', device_id: MAC }), row(USER, 'main_messages', { engine: 'local', device_id: MAC }))
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'meetings')).toMatchObject({ jobKey: 'meetings', engine: 'local' })
    expect(await readConversationJobSetting(fakeSupabase(state), USER, 'main_scheduled')).toBeNull()
  })
})
