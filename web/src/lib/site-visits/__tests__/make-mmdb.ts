/** Writes a small list of networks in MaxMind's file form, for tests: IPv6 tree, 24-bit records, IPv4 under ::/96 as the real lists have it. */
type V = string | number | V[] | { [k: string]: V }

const bytes = (...b: number[]) => Uint8Array.from(b)
function join(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  return all
}
function put(v: V): Uint8Array {
  const head = (type: number, size: number): Uint8Array => {
    const more = size >= 285 ? [30, (size - 285) >> 8, (size - 285) & 255] : size >= 29 ? [29, size - 29] : [size]
    return type > 7 ? bytes(more[0], type - 7, ...more.slice(1)) : bytes((type << 5) | more[0], ...more.slice(1))
  }
  if (typeof v === 'string') {
    const text = new TextEncoder().encode(v)
    return join([head(2, text.length), text])
  }
  if (typeof v === 'number') return join([head(6, 4), bytes(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)])
  if (Array.isArray(v)) return join([head(11, v.length), ...v.map(put)])
  const all = Object.entries(v)
  return join([head(7, all.length), ...all.flatMap(([k, x]) => [put(k), put(x)])])
}

export function makeMmdb(nets: Array<{ net: string; bits: number; value: V }>): Uint8Array {
  const nodes: Array<[number | null, number | null]> = [[null, null]]
  const leaves: Array<{ node: number; side: 0 | 1; at: number }> = []
  const data: Uint8Array[] = []
  let size = 0
  for (const { net, bits, value } of nets) {
    const ip = [...Array<number>(12).fill(0), ...net.split('.').map(Number)]
    const depth = 96 + bits
    let node = 0
    for (let i = 0; i < depth; i++) {
      const side = ((ip[i >> 3] >> (7 - (i & 7))) & 1) as 0 | 1
      if (i === depth - 1) leaves.push({ node, side, at: size })
      else node = nodes[node][side] ??= nodes.push([null, null]) - 1
    }
    const b = put(value)
    data.push(b)
    size += b.length
  }
  const count = nodes.length
  for (const l of leaves) nodes[l.node][l.side] = count + 16 + l.at
  const tree = new Uint8Array(count * 6)
  nodes.forEach((n, i) => n.forEach((v, side) => tree.set([(v ?? count) >> 16, ((v ?? count) >> 8) & 255, (v ?? count) & 255], i * 6 + side * 3)))
  return join([tree, new Uint8Array(16), ...data, bytes(0xab, 0xcd, 0xef), new TextEncoder().encode('MaxMind.com'), put({ node_count: count, record_size: 24, ip_version: 6, binary_format_major_version: 2 })])
}
/** Addresses nobody has (RFC 5737), in made-up places. */
export const TOWNS = makeMmdb([
  { net: '203.0.113.0', bits: 24, value: { city: { names: { en: 'Hudson (Downtown)' } }, country: { iso_code: 'US' }, subdivisions: [{ names: { en: 'New York' } }] } },
  { net: '198.51.100.0', bits: 24, value: { city: { names: { en: 'Berlin' } }, country: { iso_code: 'DE' } } },
  { net: '192.0.2.0', bits: 24, value: { city: { names: { en: 'Ashburn' } }, country: { iso_code: 'US' }, subdivisions: [{ names: { en: 'Virginia' } }] } },
])
export const NETWORKS = makeMmdb([
  { net: '203.0.113.0', bits: 24, value: { autonomous_system_number: 64500, autonomous_system_organization: 'Hudson Valley Cable' } },
  { net: '192.0.2.0', bits: 24, value: { autonomous_system_number: 64501, autonomous_system_organization: 'Amazon.com, Inc.' } },
])
