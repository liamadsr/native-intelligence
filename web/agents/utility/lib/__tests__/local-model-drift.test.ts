/**
 * Every eve agent that runs a server job on the person's computer's model
 * keeps a copy of lib/local-model.ts (an agent bundles only its own folder).
 * The copies must stay byte-identical: the request shape, the Gateway guard
 * and the secret handling are one decision, not one per agent. And the
 * headers each agent's proxy sends are the ones the app's local-model route
 * reads (src/lib/local-agent/local-model-caller.ts).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOCAL_CALLER_HEADERS } from '@/lib/local-agent/local-model-caller'
import { LOCAL_MODEL_PROVIDER, LOCAL_MODEL_WINDOW_TOKENS } from '@/lib/local-agent/local-model-wire'
import { LOCAL_WINDOW_TOKENS as SPEC_WINDOW } from '@/lib/eve/utility/spec'
import { LOCAL_MODEL_PROVIDER as AGENT_PROVIDER, LOCAL_WINDOW_TOKENS } from '../local-model'
import { UTILITY_SECRET_HEADER, UTILITY_TOKEN_HEADER } from '@/lib/eve/utility-run-token'
import { AGENT_RUN_SECRET_HEADER, AGENT_RUN_TOKEN_HEADER } from '@/lib/agent-run/agent-run-token'
import { CHAT_RUN_SECRET_HEADER, CHAT_RUN_TOKEN_HEADER } from '@/lib/chat/chat-run-token'
import { LIVE_AGENT_SECRET_HEADER, LIVE_AGENT_TOKEN_HEADER } from '@/lib/live-agent/live-agent-run-token'

const AGENTS = join(__dirname, '../../..')
const copies = readdirSync(AGENTS)
  .map((name) => join(AGENTS, name, 'lib', 'local-model.ts'))
  .filter((path) => existsSync(path))

describe('local-model copies', () => {
  it('exist in exactly the agents that run a job on a computer’s model', () => {
    expect(copies.map((path) => path.split('/').at(-3)).sort()).toEqual(['chat-agent', 'live-agent', 'utility', 'work-agent'])
  })

  it('are byte-identical', () => {
    const canonical = readFileSync(join(AGENTS, 'utility', 'lib', 'local-model.ts'), 'utf8')
    for (const path of copies) expect(readFileSync(path, 'utf8'), path).toBe(canonical)
  })

  it('agree with the app: provider name, window, and the headers each agent sends', () => {
    expect(AGENT_PROVIDER).toBe(LOCAL_MODEL_PROVIDER)
    expect(LOCAL_WINDOW_TOKENS).toBe(SPEC_WINDOW)
    expect(LOCAL_WINDOW_TOKENS).toBe(LOCAL_MODEL_WINDOW_TOKENS)
    expect(LOCAL_CALLER_HEADERS.chat).toEqual({ secret: CHAT_RUN_SECRET_HEADER, token: CHAT_RUN_TOKEN_HEADER })
    expect(LOCAL_CALLER_HEADERS.utility).toEqual({ secret: UTILITY_SECRET_HEADER, token: UTILITY_TOKEN_HEADER })
    expect(LOCAL_CALLER_HEADERS.agent_run).toEqual({ secret: AGENT_RUN_SECRET_HEADER, token: AGENT_RUN_TOKEN_HEADER })
    const utilityClient = readFileSync(join(AGENTS, 'utility', 'lib', 'spec-client.ts'), 'utf8')
    const workClient = readFileSync(join(AGENTS, 'work-agent', 'lib', 'spec-client.ts'), 'utf8')
    const chatClient = readFileSync(join(AGENTS, 'chat-agent', 'lib', 'spec-client.ts'), 'utf8')
    const liveClient = readFileSync(join(AGENTS, 'live-agent', 'lib', 'spec-client.ts'), 'utf8')
    expect(LOCAL_CALLER_HEADERS.live).toEqual({ secret: LIVE_AGENT_SECRET_HEADER, token: LIVE_AGENT_TOKEN_HEADER })
    // The live agent's client spells its headers out (it imports nothing from the app).
    expect(liveClient).toContain(`'${LIVE_AGENT_SECRET_HEADER}'`)
    expect(liveClient).toContain(`'${LIVE_AGENT_TOKEN_HEADER}'`)
    for (const src of [utilityClient, workClient, chatClient, liveClient]) expect(src).toContain('/api/internal/local-model/v1')
  })
})
