/**
 * `get_job_brief` in parts. Each coding agent keeps only so much of one tool
 * result in its conversation, and drops the rest without telling us: a brief
 * past that reached its model with the middle cut out, or as the name of a
 * file a background job can't open. Seen with the real programs, a brief of
 * known text and a stand-in model:
 *
 *   - Claude Code 2.1.358: over 50,000 characters, the first 2 KB and a file;
 *   - Codex 0.180.0: about 12 KB, the first and last halves of it;
 *   - GitHub Copilot 1.0.129: from 20,000 bytes, a file and a few words.
 *
 * Desktop 0.2.127 raises the first two (codex-app-server.ts
 * TOOL_OUTPUT_TOKENS, mcp-http.ts TOOL_META); Copilot has no such setting. So
 * a brief longer than the agent on that app reads at once is handed over in
 * parts it does, the first of them saying to read the others.
 *
 * A coding agent this file doesn't know is given the smallest: a new one
 * works before anyone measures it.
 */
import { appVersionAtLeast } from '@/lib/environments/types'

/** The first desktop version whose Claude Code and Codex keep a whole tool result. */
export const LONG_RESULTS_APP_VERSION = [0, 2, 127] as const

/** The adapter's own bound on a tool result, less room for its envelope (workers/lib/workspace-tools.ts TOOL_OUTPUT_MAX). */
const LONG = 240_000
const SMALLEST = 11_000

/** The most of one tool result, in bytes of JSON, that `worker` gives its model on this app. Pure. */
export function readableResultBytes(worker: string, appVersion: string | null | undefined): number {
  const long = appVersionAtLeast(appVersion, LONG_RESULTS_APP_VERSION)
  if (worker === 'claude-code') return long ? LONG : 48_000
  if (worker === 'codex') return long ? LONG : SMALLEST
  if (worker === 'copilot') return 18_000
  return SMALLEST
}

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length

export type BriefPart = { part: number; parts: number; read_next?: string; text: string }

/**
 * The brief as one result when it fits in `max`, else its parts, each of
 * which does: the brief's fields one after another as text, split at line
 * ends where there are any. Pure.
 */
export function briefParts(brief: Readonly<Record<string, unknown>>, max: number): [Readonly<Record<string, unknown>>] | BriefPart[] {
  if (bytes(brief) <= max) return [brief]
  const text = Object.entries(brief)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => `# ${k}\n${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('\n\n')
  // Room for the part's own fields and the first one's read_next.
  const room = Math.max(1_000, max - 400)
  const chunks: string[] = []
  let rest = text
  while (rest) {
    let end = Math.min(rest.length, room)
    while (bytes(rest.slice(0, end)) > room) end = Math.floor(end * 0.9)
    if (end < rest.length) {
      const line = rest.lastIndexOf('\n', end)
      if (line > end / 2) end = line + 1
      // Never between the two halves of one character.
      else if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end -= 1
    }
    chunks.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  const n = chunks.length
  const others = n === 2 ? 'part 2' : `parts 2 to ${n}, all at once`
  return chunks.map((chunk, i) => ({
    part: i + 1,
    parts: n,
    ...(i === 0 ? { read_next: `This is only the first of ${n} parts. Before you do anything else, call get_job_brief again for ${others}: {"part": 2}${n > 2 ? ', {"part": 3} and so on' : ''}.` } : {}),
    text: chunk,
  }))
}

/** What was handed over lately, so a job's parts are all of one brief. Process-local: elsewhere the brief is read again. */
const kept = new Map<string, { at: number; parts: ReturnType<typeof briefParts> }>()
const KEEP_MS = 10 * 60_000
const KEEP_MAX = 200

/** The part asked for (`input.part`, the first without one), of the brief `read` gives. Null when there is no brief. */
export async function briefPart(
  args: { key: string; input: unknown; worker: string; appVersion: string | null | undefined; now?: number },
  read: () => Promise<Record<string, unknown> | null>,
): Promise<Readonly<Record<string, unknown>> | null> {
  const now = args.now ?? Date.now()
  const asked = Number((args.input as { part?: unknown } | null | undefined)?.part ?? 1)
  const part = Number.isInteger(asked) && asked > 1 ? asked : 1
  let have = kept.get(args.key)
  if (part === 1 || !have || now - have.at > KEEP_MS) {
    const brief = await read()
    if (!brief) return null
    have = { at: now, parts: briefParts(brief, readableResultBytes(args.worker, args.appVersion)) }
    kept.delete(args.key)
    if (have.parts.length > 1) kept.set(args.key, have)
    while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value!)
  }
  return have.parts[part - 1] ?? { part, parts: have.parts.length, text: `There is no part ${part}: the brief has ${have.parts.length}.` }
}
