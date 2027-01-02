/**
 * A reader for the one file format network lists come in (MaxMind DB 2.0,
 * https://maxmind.github.io/MaxMind-DB/), which answers "what is known of this
 * address" from disk. The town list is over 100 MB, so it is never loaded: a
 * look reads a few bytes a hundred times, from the system's own cache. No
 * package: this is all of the format we need. Server only.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { isIP } from 'node:net'

const MARK = '\xab\xcd\xefMaxMind.com'
type Value = string | number | boolean | bigint | null | Value[] | { [k: string]: Value }

/** An address as its bits; an IPv4 one inside an IPv6 list is its last 32. Null when it isn't one. */
export function addressBytes(ip: string): Uint8Array | null {
  const kind = isIP(ip)
  if (kind === 4) return Uint8Array.from(ip.split('.').map(Number))
  if (kind !== 6) return null
  const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip)
  const parts = v4 ? v4[2].split('.').map(Number) : null
  const text = (v4 && parts ? `${v4[1]}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}` : ip).split('%')[0]
  const [head, tail] = text.split('::')
  const a = head ? head.split(':') : []
  const b = tail ? tail.split(':') : []
  const all = text.includes('::') ? [...a, ...Array<string>(8 - a.length - b.length).fill('0'), ...b] : a
  const out = new Uint8Array(16)
  all.forEach((h, i) => {
    const n = parseInt(h, 16)
    out[i * 2] = n >> 8
    out[i * 2 + 1] = n & 255
  })
  // ::ffff:203.0.113.7 is that IPv4 address.
  return out.subarray(0, 10).every((n) => n === 0) && out[10] === 255 && out[11] === 255 ? out.slice(12) : out
}

function readAt(fd: number, at: number, n: number): Buffer {
  const b = new Uint8Array(n)
  if (readSync(fd, b, 0, n, at) !== n) throw new Error('a network list that ends early')
  return Buffer.from(b.buffer)
}

export class Mmdb {
  private readonly nodes: number
  private readonly size: number
  private readonly six: boolean
  private readonly data: number
  private constructor(private readonly fd: number, tail: Buffer, tailAt: number) {
    const at = tail.lastIndexOf(MARK, undefined, 'latin1')
    if (at < 0) throw new Error('not a network list')
    const meta = this.read(tailAt + at + MARK.length, tailAt + at + MARK.length)[0] as Record<string, Value>
    this.nodes = Number(meta.node_count)
    this.size = Number(meta.record_size)
    this.six = Number(meta.ip_version) === 6
    if (![24, 28, 32].includes(this.size) || !(this.nodes > 0)) throw new Error('a network list of a kind we can’t read')
    this.data = (this.nodes * this.size) / 4 + 16
  }
  static open(path: string): Mmdb {
    const fd = openSync(path, 'r')
    try {
      const length = fstatSync(fd).size
      const size = Math.min(length, 128 * 1024)
      return new Mmdb(fd, readAt(fd, length - size, size), length - size)
    } catch (err) {
      closeSync(fd)
      throw err
    }
  }
  close(): void {
    closeSync(this.fd)
  }
  private bytes(at: number, n: number): Buffer {
    return readAt(this.fd, at, n)
  }
  private child(node: number, right: number): number {
    const b = this.bytes((node * this.size) / 4, this.size / 4)
    if (this.size === 24) return b.readUIntBE(right * 3, 3)
    if (this.size === 32) return b.readUInt32BE(right * 4)
    return right ? ((b[3] & 15) << 24) | b.readUIntBE(4, 3) : ((b[3] >> 4) << 24) | b.readUIntBE(0, 3)
  }

  /** What the list says of an address, or null. */
  get(ip: string): Record<string, Value> | null {
    const bits = addressBytes(ip)
    if (!bits || (bits.length === 16 && !this.six)) return null
    let node = 0
    if (this.six && bits.length === 4) for (let i = 0; i < 96 && node < this.nodes; i++) node = this.child(node, 0)
    for (let i = 0; i < bits.length * 8 && node < this.nodes; i++) node = this.child(node, (bits[i >> 3] >> (7 - (i & 7))) & 1)
    if (node <= this.nodes) return null
    const v = this.read(node - this.nodes - 16 + this.data, this.data)[0]
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  }

  /** One value and where the next begins. `base`: what pointers count from. */
  private read(at: number, base: number, depth = 0): [Value, number] {
    if (depth > 16) throw new Error('a network list that goes too deep')
    const first = this.bytes(at++, 1)[0]
    let type = first >> 5
    if (type === 1) {
      const n = ((first >> 3) & 3) + 1
      const b = this.bytes(at, n)
      const low = n === 4 ? b.readUInt32BE(0) : ((first & 7) << (8 * n)) + b.readUIntBE(0, n) + [0, 0, 2048, 526336][n]
      return [this.read(base + low, base, depth + 1)[0], at + n]
    }
    if (type === 0) type = 7 + this.bytes(at++, 1)[0]
    let size = first & 31
    if (size >= 29) {
      const n = size - 28
      size = this.bytes(at, n).readUIntBE(0, n) + [0, 29, 285, 65821][n]
      at += n
    }
    if (type === 7) {
      const out: Record<string, Value> = {}
      for (let i = 0; i < size; i++) {
        const [k, next] = this.read(at, base, depth + 1)
        ;[out[String(k)], at] = this.read(next, base, depth + 1)
      }
      return [out, at]
    }
    if (type === 11) {
      const out: Value[] = []
      for (let i = 0; i < size; i++) {
        const [v, next] = this.read(at, base, depth + 1)
        out.push(v)
        at = next
      }
      return [out, at]
    }
    if (type === 14) return [size === 1, at]
    const b = this.bytes(at, size)
    at += size
    if (type === 2) return [b.toString('utf8'), at]
    if (type === 3) return [b.readDoubleBE(0), at]
    if (type === 15) return [b.readFloatBE(0), at]
    if (type === 5 || type === 6) return [size ? b.readUIntBE(0, size) : 0, at]
    if (type === 8) return [size ? (b.readUIntBE(0, size) << (32 - size * 8)) >> (32 - size * 8) : 0, at]
    if (type === 9 || type === 10) return [BigInt(`0x${b.toString('hex') || '0'}`), at]
    return [null, at]
  }
}
