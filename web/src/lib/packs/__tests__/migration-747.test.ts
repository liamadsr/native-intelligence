/**
 * Migration 747: the flows playbook names a loop's agent by the fields
 * create_flow and update_flow take. Pins the file: it changes one sentence of
 * one system row, in the text 641 left; the old sentence is there exactly
 * once; a second run changes nothing; and the file holds no backslash.
 */
import { describe, it, expect } from 'vitest'
import { allShippedSkills, promptRewrites, readMigration, sentenceEdits } from './playbook-seeds'

const SQL = readMigration('747_flows_playbook_agent_fields.sql')
const BODY = SQL.split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')
  .replace(/\s+/g, ' ')
const [EDIT, ...MORE] = sentenceEdits('747_flows_playbook_agent_fields.sql')
const BEFORE = promptRewrites('641_flow_triggers_playbooks.sql').find((r) => r.id === EDIT.id && r.slug === EDIT.slug)!.prompt

describe('migration 747', () => {
  it('is one fenced update of the flows playbook’s text, and nothing else', () => {
    expect(MORE).toEqual([])
    expect(EDIT.slug).toBe('flows-playbook')
    expect(BODY.match(/\bupdate public\.\w+/g)).toEqual(['update public.recipe'])
    expect(BODY).not.toMatch(/\b(delete\s+from|truncate|insert\s+into|drop|alter)\b/i)
    expect(BODY).toContain('where r.id = e.id and r.slug = e.slug and r.is_system and strpos(r.system_prompt, e.old_text) > 0;')
    expect(BODY).toContain("set local lock_timeout = '5s';")
    expect(SQL.includes(String.fromCharCode(92))).toBe(false)
  })

  it('changes the one sentence 641 left, and a second run changes nothing', () => {
    expect(BEFORE.split(EDIT.from)).toHaveLength(2)
    const after = BEFORE.replace(EDIT.from, () => EDIT.to)
    expect(after).not.toContain('bot_character')
    expect(after).not.toContain(EDIT.from)
    expect(after.replace(EDIT.to, () => EDIT.from)).toBe(BEFORE)
    expect(allShippedSkills().find((s) => s.slug === 'flows-playbook')!.prompt).toBe(after)
  })

  it('names the fields the tools take', () => {
    for (const field of ['ai_team_member_id', 'bot_new', 'bot_name']) expect(EDIT.to).toContain('`' + field + '`')
  })
})
