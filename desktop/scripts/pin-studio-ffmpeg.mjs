#!/usr/bin/env node
/**
 * Pins one of the Studio's FFmpeg builds into src-tauri/src/studio_local/components.json (its `ffmpeg` target), from
 * the zip .github/workflows/studio-ffmpeg.yml made and the address it is hosted at. No dependencies: plain Node 20+.
 *
 *   node desktop/scripts/pin-studio-ffmpeg.mjs --target darwin-arm64 --version 7.1.5-r12 \
 *     --url https://<the R2 bucket's public host>/studio-ffmpeg/7.1.5-r12/studio-ffmpeg-darwin-arm64.zip \
 *     [--zip <the zip, or the workflow's artifact as downloaded>] [--add-host] [--no-fetch] [--components <path>]
 *
 * - With --zip, the hosted file is downloaded too and must be byte for byte the same (--no-fetch skips that; the
 *   app's own download checks the SHA-256 in any case). Without --zip, the hosted file is the one pinned.
 * - A GitHub artifact downloaded from the browser is a zip holding the zip: it is opened for the one inside.
 * - The url must be https, end in the target's file name, sit under a folder named for --version, and its host must be
 *   in components.json's `downloadHosts` (--add-host adds it: the app downloads from nowhere else).
 * - The zip must be exactly what package.sh makes: every entry under `studio-ffmpeg-<target>/`, no links, no
 *   duplicates, stored or deflated entries only; ffmpeg and ffprobe (.exe on Windows), LICENSE.LGPL-2.1.txt,
 *   NOTICE.md (an LGPL build, no GPL or non-free part), source/ffmpeg-<v>.tar.xz with build.sh and configure.txt, and a
 *   SHA256SUMS that lists every other file with its right hash. Anything else is refused, and nothing is written.
 *
 * It writes the target's url, sha256, size and unpackedBytes, each binary's sha256 and size, and the component's
 * version (shared by both targets: their files live under it on the computer). Then commit components.json and
 * release the desktop app: nothing changes for anyone before a signed release carries the pin.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const COMPONENTS_JSON = fileURLToPath(new URL('../src-tauri/src/studio_local/components.json', import.meta.url));
export const TARGETS = { 'darwin-arm64': '', 'win32-x64': '.exe' };
const MAX_ZIP_BYTES = 512 * 1024 * 1024;

export class PinError extends Error {}
const refuse = (message) => { throw new PinError(message); };
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The entries of a zip (no Zip64, no encryption, stored or deflated): name, method, sizes, unix mode, and read(). */
export function readZip(buf) {
  if (buf.length < 22) refuse('not a zip: too short');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) refuse('not a zip: no end of central directory');
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) refuse('a Zip64 archive: not what package.sh makes');
  if (cdOffset + cdSize > eocd) refuse('not a zip: its central directory is out of bounds');
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) refuse('not a zip: a bad central directory entry');
    const madeBy = buf.readUInt16LE(p + 4), flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16), compressed = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const external = buf.readUInt32LE(p + 38), local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) refuse(`${name} is encrypted`);
    if (compressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) refuse(`${name}: a Zip64 entry`);
    const mode = madeBy >> 8 === 3 ? external >>> 16 : null;
    entries.push({
      name, method, size, compressed, crc, mode,
      read() {
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) refuse(`${name}: a bad local header`);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        if (start + compressed > buf.length) refuse(`${name}: its data is out of bounds`);
        const raw = buf.subarray(start, start + compressed);
        let data;
        if (method === 0) data = raw;
        else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: size + 1 });
        else refuse(`${name} is compressed with method ${method}; the app reads stored and deflated entries only`);
        if (data.length !== size) refuse(`${name} unpacks to ${data.length} bytes, not ${size}`);
        if (typeof zlib.crc32 === 'function' && zlib.crc32(data) !== crc) refuse(`${name} fails its CRC`);
        return data;
      },
    });
  }
  return entries;
}

/** A name's parts under `prefix/`, as the app's own unzip checks them (studio_local/unzip.rs entry_parts). */
function partsOf(name, prefix) {
  if (name.includes('\\') || name.includes('\0')) refuse(`the archive names ${JSON.stringify(name)}`);
  const parts = name.split('/');
  if (parts.at(-1) === '') parts.pop();
  if (parts[0] !== prefix) refuse(`${JSON.stringify(name)} is outside ${prefix}/`);
  const rest = parts.slice(1);
  if (rest.some(p => p === '' || p === '.' || p === '..' || p.includes(':'))) refuse(`the archive names ${JSON.stringify(name)}`);
  return rest;
}

/** The GitHub artifact as a browser downloads it holds our zip as its one file: that zip, else `buf` itself. */
export function unwrapArtifact(buf, file) {
  let entries;
  try { entries = readZip(buf); } catch { return buf; }
  const files = entries.filter(e => !e.name.endsWith('/'));
  const inner = files.find(e => e.name === file);
  if (inner && files.every(e => e === inner || e.name.endsWith('.txt'))) return inner.read();
  return buf;
}

/**
 * Check a zip against the target's pin (its file, prefix, binaries) and measure it. Throws PinError with what is wrong.
 * Answers the archive's sha256 and size, what it unpacks to, each binary's sha256 and size, and FFmpeg's version.
 */
export function inspectArchive(buf, target, pin) {
  const exe = TARGETS[target];
  if (exe === undefined) refuse(`the target is ${Object.keys(TARGETS).join(' or ')}, not ${target}`);
  if (pin.prefix !== `studio-ffmpeg-${target}`) refuse(`components.json's prefix for ${target} is ${pin.prefix}`);
  const files = new Map();
  let unpackedBytes = 0;
  for (const entry of readZip(buf)) {
    const parts = partsOf(entry.name, pin.prefix);
    if (entry.mode !== null && (entry.mode & 0o170000) === 0o120000) refuse(`${entry.name} is a symbolic link`);
    if (parts.length === 0 || entry.name.endsWith('/')) continue;
    const rel = parts.join('/');
    if (files.has(rel)) refuse(`${rel} is in the archive twice`);
    const data = entry.read();
    files.set(rel, { data, mode: entry.mode });
    unpackedBytes += data.length;
  }
  const want = [`ffmpeg${exe}`, `ffprobe${exe}`, 'LICENSE.LGPL-2.1.txt', 'NOTICE.md', 'source/build.sh', 'source/configure.txt', 'SHA256SUMS'];
  for (const f of want) if (!files.has(f)) refuse(`the archive has no ${pin.prefix}/${f}`);
  const tarballs = [...files.keys()].filter(f => /^source\/ffmpeg-[0-9][0-9A-Za-z.]*\.tar\.xz$/.test(f));
  if (tarballs.length !== 1) refuse(`the archive should hold one source/ffmpeg-<version>.tar.xz, not ${tarballs.length}`);
  const ffmpegVersion = tarballs[0].slice('source/ffmpeg-'.length, -'.tar.xz'.length);
  const extra = [...files.keys()].filter(f => !want.includes(f) && f !== tarballs[0]);
  if (extra.length) refuse(`the archive holds what package.sh does not put there: ${extra.join(', ')}`);

  // SHA256SUMS: every other file, each once, with its right hash.
  const listed = new Map();
  for (const line of files.get('SHA256SUMS').data.toString('utf8').split('\n').map(l => l.replace(/\r$/, '')).filter(Boolean)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!m) refuse(`SHA256SUMS has a line that is not "<sha256>  <file>": ${JSON.stringify(line)}`);
    if (listed.has(m[2])) refuse(`SHA256SUMS lists ${m[2]} twice`);
    listed.set(m[2], m[1]);
  }
  for (const [rel, { data }] of files) {
    if (rel === 'SHA256SUMS') continue;
    if (!listed.has(rel)) refuse(`SHA256SUMS does not list ${rel}`);
    if (listed.get(rel) !== sha256(data)) refuse(`${rel} is not the file SHA256SUMS names`);
    listed.delete(rel);
  }
  if (listed.size) refuse(`SHA256SUMS lists files the archive lacks: ${[...listed.keys()].join(', ')}`);

  const notice = files.get('NOTICE.md').data.toString('utf8');
  if (!/LGPL|Lesser General Public License/.test(notice)) refuse('NOTICE.md does not say the build is LGPL');
  if (/--enable-(gpl|nonfree)|libx264|libx265|libfdk/.test(notice)) refuse('NOTICE.md says the build has GPL or non-free parts');
  if (!notice.includes(`FFmpeg ${ffmpegVersion}`)) refuse(`NOTICE.md is not for FFmpeg ${ffmpegVersion}`);
  const configure = files.get('source/configure.txt').data.toString('utf8');
  if (/gpl|nonfree|x264|x265|fdk/.test(configure)) refuse('source/configure.txt has GPL or non-free parts');
  const encoder = exe ? 'h264_mf' : 'h264_videotoolbox';
  if (!configure.includes(encoder)) refuse(`source/configure.txt does not build ${encoder}: not a ${target} build`);

  const binaries = pin.binaries.map(b => {
    const file = files.get(b.path);
    if (!file) refuse(`the archive has no ${pin.prefix}/${b.path}`);
    if (!exe && file.mode !== null && (file.mode & 0o111) === 0) refuse(`${b.path} is not executable in the archive`);
    if (!(exe ? isWindowsX64(file.data) : isMacArm64(file.data))) refuse(`${b.path} is not a ${exe ? 'Windows x64' : 'macOS arm64'} program`);
    return { role: b.role, path: b.path, sha256: sha256(file.data), size: file.data.length };
  });
  return { sha256: sha256(buf), size: buf.length, unpackedBytes, binaries, ffmpegVersion };
}

/** A 64-bit Mach-O for arm64 (thin: package.sh checks lipo says arm64 alone). */
export const isMacArm64 = (data) => data.length >= 8 && data.readUInt32LE(0) === 0xfeedfacf && data.readUInt32LE(4) === 0x0100000c;
/** A PE program for x64. */
export function isWindowsX64(data) {
  if (data.length < 64 || data.readUInt16LE(0) !== 0x5a4d) return false;
  const pe = data.readUInt32LE(0x3c);
  return pe + 6 <= data.length && data.readUInt32LE(pe) === 0x00004550 && data.readUInt16LE(pe + 4) === 0x8664;
}

/** Check the url and version for a target's pin. Answers the url's host. */
export function checkAddress(url, version, pin, ffmpegVersion) {
  if (!/^[0-9A-Za-z.-]+$/.test(version) || version === '..' || version === '.') refuse(`the version ${JSON.stringify(version)} is not letters, digits, dots and dashes`);
  if (version !== ffmpegVersion && !version.startsWith(`${ffmpegVersion}-`)) refuse(`the version ${version} is not FFmpeg ${ffmpegVersion}'s (${ffmpegVersion} or ${ffmpegVersion}-<build>)`);
  let u;
  try { u = new URL(url); } catch { refuse(`${url} is not a url`); }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash) refuse(`${url}: the app downloads plain https urls only (no port, credentials, query or fragment)`);
  if (!u.pathname.endsWith(`/${version}/${pin.file}`)) refuse(`${url} should end in /${version}/${pin.file}`);
  return u.hostname;
}

/** components.json with the target pinned (a new object; the input is not changed). */
export function applyPin(components, { target, version, url, host, addHost, inspected }) {
  const next = structuredClone(components);
  const hosts = next.downloadHosts;
  if (!Array.isArray(hosts)) refuse('components.json has no downloadHosts');
  if (!hosts.includes(host)) {
    if (!addHost) refuse(`${host} is not in components.json's downloadHosts: pass --add-host to let the app download from it`);
    hosts.push(host);
  }
  const pin = next.ffmpeg.targets[target];
  // One version for both targets (their files live under it on the computer): both from one run of the workflow.
  for (const [other, p] of Object.entries(next.ffmpeg.targets)) {
    if (other !== target && p.url && next.ffmpeg.version !== version) refuse(`${other} is pinned at ${next.ffmpeg.version}, not ${version}: pin both targets from one run of the workflow`);
  }
  next.ffmpeg.version = version;
  Object.assign(pin, { url, sha256: inspected.sha256, size: inspected.size, unpackedBytes: inspected.unpackedBytes });
  pin.binaries = pin.binaries.map(b => {
    const got = inspected.binaries.find(i => i.path === b.path);
    return { ...b, sha256: got.sha256, size: got.size };
  });
  return next;
}

export const formatComponents = (components) => `${JSON.stringify(components, null, 2)}\n`;

function parseArgs(argv) {
  const args = { addHost: false, fetch: true, components: COMPONENTS_JSON };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) refuse(`${a} needs a value`); return v; };
    if (a === '--target') args.target = value();
    else if (a === '--version') args.version = value();
    else if (a === '--url') args.url = value();
    else if (a === '--zip') args.zip = value();
    else if (a === '--components') args.components = path.resolve(value());
    else if (a === '--add-host') args.addHost = true;
    else if (a === '--no-fetch') args.fetch = false;
    else if (a === '-h' || a === '--help') args.help = true;
    else refuse(`unknown argument ${a}`);
  }
  return args;
}

async function download(url) {
  const res = await fetch(url, { redirect: 'error' });
  if (!res.ok) refuse(`${url} answered ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_ZIP_BYTES) refuse(`${url} is ${length} bytes: too big`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_ZIP_BYTES) refuse(`${url} is too big`);
  return buf;
}

export async function main(argv, { fetchUrl = download, log = console.log } = {}) {
  const args = parseArgs(argv);
  if (args.help || !args.target || !args.version || !args.url) {
    log('usage: pin-studio-ffmpeg.mjs --target darwin-arm64|win32-x64 --version <7.1.5-rN> --url <https://…/<version>/studio-ffmpeg-<target>.zip> [--zip <file>] [--add-host] [--no-fetch] [--components <path>]');
    return args.help ? 0 : 2;
  }
  const components = JSON.parse(readFileSync(args.components, 'utf8'));
  const pin = components.ffmpeg?.targets?.[args.target];
  if (!pin) refuse(`components.json has no ffmpeg target ${args.target}`);
  let buf;
  if (args.zip) {
    buf = unwrapArtifact(readFileSync(args.zip), pin.file);
    if (args.fetch) {
      const hosted = await fetchUrl(args.url);
      if (sha256(hosted) !== sha256(buf)) refuse(`${args.url} is not this zip (${sha256(hosted)}, not ${sha256(buf)}): upload it again`);
    }
  } else {
    if (!args.fetch) refuse('--no-fetch needs --zip');
    buf = await fetchUrl(args.url);
  }
  const inspected = inspectArchive(buf, args.target, pin);
  const host = checkAddress(args.url, args.version, pin, inspected.ffmpegVersion);
  const next = applyPin(components, { target: args.target, version: args.version, url: args.url, host, addHost: args.addHost, inspected });
  writeFileSync(args.components, formatComponents(next));
  log(`pinned ffmpeg ${args.target} at ${args.version} (FFmpeg ${inspected.ffmpegVersion}) in ${path.relative(process.cwd(), args.components) || args.components}`);
  log(`  ${args.url}`);
  log(`  zip ${inspected.sha256}  ${inspected.size} bytes, unpacks to ${inspected.unpackedBytes}`);
  for (const b of inspected.binaries) log(`  ${b.path} ${b.sha256}  ${b.size} bytes`);
  if (!components.downloadHosts.includes(host)) log(`  added ${host} to downloadHosts`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    console.error(error instanceof PinError ? `pin-studio-ffmpeg: ${error.message}` : error);
    process.exit(1);
  });
}
