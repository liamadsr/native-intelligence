/**
 * Draws the website demo's knowledge map: writes the answer of
 * GET /api/account/knowledge/map into the saved recording of the knowledge
 * screen (src/lib/demo/snapshots/app/knowledge.json).
 *
 * The map is laid out by the app's own code from the demo workspace's made-up
 * claims and links (src/lib/demo/seed.ts), so it needs no database and nobody
 * signed in. The claims themselves are the recorded ones, so the map and the
 * list next to it show the same rows. Run it after changing the seed's claims
 * or the map's layout, then retake the picture (scripts/shoot-demo-screens.ts):
 *
 *   node node_modules/.bin/tsx scripts/build-demo-knowledge-map.ts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { entityLabels, knowledgeRows, seededUuid, type Ref } from '../src/lib/demo/seed'
import { layoutMap, tileMap, type MapResponse, type SourceClaimRow, type SourceLinkRow } from '../src/lib/knowledge/graph-map'

const DIR = 'src/lib/demo/snapshots/app'
const FILE = join(DIR, 'knowledge.json')
const MAP_PATH = '/api/account/knowledge/map'
const CLAIMS_PATH = 'POST /api/account/views/query'

type Recording = { answers: Record<string, unknown> }
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Recording

/** The row ids the recordings know, by the row's title, so a dot on the map is the same row as in the other screens. */
function recordedIds(): Map<string, string> {
  const ids = new Map<string, string>()
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    const title = row.title ?? row.full_name ?? row.name
    if (typeof row.id === 'string' && typeof title === 'string' && !ids.has(title)) ids.set(title, row.id)
    Object.values(row).forEach(visit)
  }
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) visit(read(join(DIR, file)).answers)
  return ids
}

const recording = read(FILE)
const claims = (recording.answers[CLAIMS_PATH] as { data: (SourceClaimRow & { workspace_id: string; created_by: string })[] }).data
const { workspace_id: workspaceId, created_by: memberId } = claims[0]

const labels = entityLabels()
const known = recordedIds()
const ids = new Map<Ref, string>([...labels].map(([ref, label]) => [ref, known.get(label) ?? seededUuid(workspaceId, ref)]))
const refOf = new Map([...ids].map(([ref, id]) => [id, ref]))

// A link counts only from a claim that is in the recording; the replaced claim is not.
const recorded = new Set(claims.map((c) => c.id))
const links = (knowledgeRows(workspaceId, memberId, ids).linkRows as unknown as SourceLinkRow[]).filter(
  (l) => recorded.has(l.source_id) && (l.target_type !== 'claim' || recorded.has(l.target_id)),
)
const linked = new Set(links.map((l) => l.source_id))
const unlinked = claims.filter((c) => !linked.has(c.id))
if (unlinked.length) throw new Error(`Not in the seed, so with nothing to link to: ${unlinked.map((c) => c.text).join(' / ')}`)

const hubs = [...new Map(links.filter((l) => l.target_type !== 'claim').map((l) => [l.target_id, l.target_type]))].map(([id, type]) => ({
  type,
  id,
  label: labels.get(refOf.get(id)!)!,
}))

const newest = claims.map((c) => c.created_at).sort().at(-1)!
const built = tileMap(layoutMap({ claims, links, hubs }), { filters: {}, version: 'demo', nowMs: Date.parse(newest) })
const answer: MapResponse = { ...built.meta, tiles: built.inline }

recording.answers[MAP_PATH] = answer
writeFileSync(FILE, JSON.stringify(recording))
console.log(`${claims.length} claims, ${hubs.length} hubs, ${links.length} links: ${JSON.stringify(answer).length} bytes into ${FILE}`)
