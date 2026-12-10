/**
 * The Engines tab's test and screenshot data: built by the real
 * buildEnginesResponse (src/lib/ai/jobs/engines.ts) from made-up computers.
 * One online computer with Ollama and a server the person added, one offline
 * computer, one Windows computer. Names, ids and addresses are made up.
 *
 * Phase 5's background agents are set here per computer (`background`), as
 * the API contract (engines.ts EngineBackgroundAgent) describes them: the
 * studio's Claude Code on (used by two jobs) or off (it can be asked), the
 * Windows PC's Codex unavailable with its sentence, nothing on the laptop.
 */
import { jobDefinition } from '@/lib/ai/jobs/catalog'
import { buildEnginesResponse, type DeviceExtras, type EngineBackgroundAgent, type EnginesResponse } from '@/lib/ai/jobs/engines'
import { codexUpdateWords } from '@/lib/environments/types'
import type { MacEnvironment } from '@/lib/environments/types'

export const NOW = Date.parse('2026-12-05T12:00:00.000Z')

export const STUDIO = 'd1000000-0000-4000-8000-000000000001'
export const LAPTOP = 'd2000000-0000-4000-8000-000000000002'
export const DESKTOP_PC = 'd3000000-0000-4000-8000-000000000003'

function mac(over: Partial<MacEnvironment> & Pick<MacEnvironment, 'id' | 'deviceId' | 'deviceName'>): MacEnvironment {
  return {
    kind: 'mac',
    name: over.deviceName,
    appVersion: '0.2.118',
    supportsBaseBranch: true,
    online: true,
    lastSeenAt: new Date(NOW - 20_000).toISOString(),
    worker: null,
    offeredWorkers: [],
    ...over,
  } as MacEnvironment
}

export const COMPUTERS: MacEnvironment[] = [
  mac({
    id: 'e1000000-0000-4000-8000-000000000001',
    deviceId: STUDIO,
    deviceName: 'Studio computer',
    worker: 'claude-code',
    offeredWorkers: [
      { id: 'claude-code', label: 'Claude Code' },
      { id: 'codex', label: 'Codex' },
    ] as MacEnvironment['offeredWorkers'],
  }),
  mac({
    id: 'e2000000-0000-4000-8000-000000000002',
    deviceId: LAPTOP,
    deviceName: 'Travel laptop',
    online: false,
    lastSeenAt: new Date(NOW - 3 * 60 * 60 * 1000).toISOString(),
  }),
  mac({
    id: 'e3000000-0000-4000-8000-000000000003',
    deviceId: DESKTOP_PC,
    deviceName: 'Office PC',
    offeredWorkers: [{ id: 'codex', label: 'Codex' }] as MacEnvironment['offeredWorkers'],
  }),
]

export const EXTRAS = new Map<string, DeviceExtras>([
  [
    STUDIO,
    {
      platform: 'macos',
      capabilities: ['localAgent', 'localModels'],
      localModels: {
        canRunLocal: true,
        servers: [
          { id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'gpt-oss:20b'], addedByYou: false, onThisComputer: true, refused: null },
          {
            id: 'http://192.168.1.20:11434',
            kind: 'ollama',
            url: 'http://192.168.1.20:11434',
            running: true,
            models: ['qwen3-coder:30b'],
            addedByYou: true,
            onThisComputer: false,
            refused: null,
          },
        ],
        chosen: { server: 'ollama', model: 'qwen3:32b' },
      },
    },
  ],
  [LAPTOP, { platform: 'macos', capabilities: ['localAgent', 'localModels'], localModels: { canRunLocal: true, servers: [], chosen: { server: null, model: null } } }],
  [DESKTOP_PC, { platform: 'windows', capabilities: ['localAgent', 'localModels'], localModels: { canRunLocal: false, servers: [], chosen: { server: null, model: null } } }],
])

/** The background agents per computer: the studio's Claude Code `on` or `off`; `none`: no computer says anything. */
export function backgroundAgents(state: 'on' | 'off' | 'none'): Map<string, EngineBackgroundAgent[]> {
  if (state === 'none') return new Map()
  return new Map([
    [
      STUDIO,
      [
        {
          id: 'claude-code',
          label: 'Claude Code',
          state,
          reason: null,
          canAsk: state === 'off',
          jobs: state === 'on' ? [jobDefinition('dreamer').label, jobDefinition('helpers').label] : [],
        },
        { id: 'codex', label: 'Codex', state: 'unavailable', reason: codexUpdateWords('Studio computer'), canAsk: false, jobs: [] },
      ],
    ],
    // A Windows computer has none (C11: no coding agent runs there).
  ])
}

export function makeEngines(
  over: { plan?: EnginesResponse['plan']; connected?: boolean; admin?: boolean; localJobsOn?: string; background?: 'on' | 'off' | 'none' } = {},
): EnginesResponse {
  const background = backgroundAgents(over.background ?? 'none')
  const data = buildEnginesResponse({
    plan: over.plan === undefined ? 'paid' : over.plan,
    costs: { byJob: new Map([['main_messages', { costUsd: 4.12, calls: 200, byModel: [] }]]), unsplit: null, since: '2026-11-05T00:00:00.000Z' } as never,
    ownKey: over.admin ? [{ vendor: 'anthropic', own_key_calls: 812, credit_calls: 3, credit_cost_usd: '0.41' }] : null,
    connection: over.connected
      ? ({ status: 'active', planEnabled: true, email: 'sam.rivera@example.com' } as never)
      : null,
    macs: COMPUTERS,
    extras: EXTRAS,
    // Phase 4: the Dreamer and drafts thinking on one computer's model.
    settings: over.localJobsOn
      ? (['dreamer', 'drafts'] as const).map((jobKey) => ({ jobKey, engine: 'local' as const, model: null, effort: null, deviceId: over.localJobsOn!, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: '2026-12-01T10:00:00.000Z' }))
      : [],
  })
  return { ...data, computers: data.computers.map((c) => ({ ...c, backgroundAgents: background.get(c.deviceId) ?? [] })) }
}
