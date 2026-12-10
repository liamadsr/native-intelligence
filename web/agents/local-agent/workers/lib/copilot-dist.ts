/**
 * GitHub Copilot's unpacked package. The `copilot` binary carries its code
 * packed inside it and unpacks it (about 335 MB) into its cache folder the
 * first time a version runs, `--version` included. Inside the fence that
 * can't be done: the package holds an `.app` bundle and `.mcp.json` files,
 * names no writable place of the fence may hold (agent-profile.ts). So the
 * job runs on the copy the person's own Copilot already unpacked, read-only:
 * `COPILOT_CLI_DIST_DIR` names it (Copilot 1.0.124 then unpacks nothing,
 * read-only folder and all), and the profile lets it be read.
 *
 * Found here, outside the fence, without running the CLI: the version is the
 * one in the npm package beside the binary (`@github/copilot` and its
 * platform package carry the same); with none, the newest unpacked version.
 * The person's copy is in `~/Library/Caches/copilot/pkg/<platform>/<version>`,
 * there after any run of their Copilot, `copilot login` included.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/

/** The version of the npm package that holds `bin` (its realpath), or null for a binary of another install. */
export function copilotPackageVersion(bin: string): string | null {
  let dir: string
  try {
    dir = dirname(realpathSync(bin))
  } catch {
    return null
  }
  for (let i = 0; i < 2; i += 1, dir = dirname(dir)) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown }
      if (typeof pkg.name === 'string' && pkg.name.startsWith('@github/copilot') && typeof pkg.version === 'string' && VERSION.test(pkg.version)) return pkg.version
    } catch {
      // no package here
    }
  }
  return null
}

const newer = (a: string, b: string) => {
  const [x, y] = [VERSION.exec(a)!.slice(1).map(Number), VERSION.exec(b)!.slice(1).map(Number)]
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

/**
 * The person's unpacked Copilot for `bin`: `<home>/Library/Caches/copilot/pkg/<platform>-<arch>/<version>`
 * (realpath), or null when there is none to run on.
 */
export function copilotDistDir(bin: string, home: string, platform: string = `${process.platform}-${process.arch}`): string | null {
  const root = join(home, 'Library', 'Caches', 'copilot', 'pkg', platform)
  const ok = (v: string) => {
    const dir = join(root, v)
    try {
      return statSync(dir).isDirectory() && existsSync(join(dir, 'package.json')) ? realpathSync(dir) : null
    } catch {
      return null
    }
  }
  const version = copilotPackageVersion(bin)
  if (version) return ok(version)
  let names: string[]
  try {
    names = readdirSync(root).filter((n) => VERSION.test(n))
  } catch {
    return null
  }
  const newest = names.reduce<string | null>((best, n) => (best === null || newer(n, best) ? n : best), null)
  return newest ? ok(newest) : null
}
