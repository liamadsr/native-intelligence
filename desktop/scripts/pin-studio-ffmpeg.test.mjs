// node --test desktop/scripts/*.test.mjs   (CI: .github/workflows/desktop-scripts.yml)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';

import {
  COMPONENTS_JSON, PinError, applyPin, checkAddress, formatComponents, inspectArchive, main, readZip, sha256, unwrapArtifact,
} from './pin-studio-ffmpeg.mjs';

const VERSION = '7.1.5-r12';
const HOST = 'downloads.example.com';
const urlFor = (target, version = VERSION, host = HOST) => `https://${host}/studio-ffmpeg/${version}/studio-ffmpeg-${target}.zip`;

/** A zip: entries [name, bytes, { mode, method }] (stored by default; method 8 deflates). */
function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, body, opts = {}] of entries) {
    const data = Buffer.from(body);
    const method = opts.method ?? 0;
    const packed = method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(((opts.mode ?? 0o100644) << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function macProgram(tag) {
  const b = Buffer.alloc(64, 0);
  b.writeUInt32LE(0xfeedfacf, 0); b.writeUInt32LE(0x0100000c, 4); b.write(tag, 32);
  return b;
}
function winProgram(tag) {
  const b = Buffer.alloc(256, 0);
  b.writeUInt16LE(0x5a4d, 0); b.writeUInt32LE(0x80, 0x3c); b.writeUInt32LE(0x00004550, 0x80); b.writeUInt16LE(0x8664, 0x84); b.write(tag, 160);
  return b;
}

/** The files package.sh puts in a target's zip; `edit` changes them before SHA256SUMS is written. */
function packageFiles(target, edit = (f) => f) {
  const exe = target.startsWith('win') ? '.exe' : '';
  const program = exe ? winProgram : macProgram;
  const encoder = exe ? 'h264_mf' : 'h264_videotoolbox';
  let files = {
    [`ffmpeg${exe}`]: program('ffmpeg'),
    [`ffprobe${exe}`]: program('ffprobe'),
    'LICENSE.LGPL-2.1.txt': 'GNU LESSER GENERAL PUBLIC LICENSE\n',
    'NOTICE.md': '# FFmpeg 7.1.5 (LGPL 2.1 or later)\n\nNo GPL or non-free part is in them.\n',
    'source/ffmpeg-7.1.5.tar.xz': 'source bytes',
    'source/build.sh': '#!/usr/bin/env bash\n',
    'source/configure.txt': `./configure --disable-everything --enable-encoder=${encoder}\n`,
  };
  files = edit(files);
  return files;
}
function packageZip(target, { edit, sums, modes = {}, method = 8 } = {}) {
  const prefix = `studio-ffmpeg-${target}`;
  const files = packageFiles(target, edit);
  const list = sums ?? Object.entries(files).map(([f, d]) => `${sha256(Buffer.from(d))}  ${f}`).join('\n') + '\n';
  const entries = Object.entries({ ...files, SHA256SUMS: list }).map(([f, d]) => [`${prefix}/${f}`, d, { method, mode: modes[f] ?? (/^ff(mpeg|probe)/.test(f) ? 0o100755 : 0o100644) }]);
  return makeZip(entries);
}

// The committed components.json with FFmpeg as the placeholder it was before its first pin, so these tests pin from a
// clean start whatever the committed pin is.
const components = () => {
  const c = JSON.parse(readFileSync(COMPONENTS_JSON, 'utf8'));
  c.ffmpeg.version = 'unreleased';
  for (const t of Object.values(c.ffmpeg.targets)) {
    Object.assign(t, { url: null, sha256: null, size: 0, unpackedBytes: 0 });
    for (const b of t.binaries) Object.assign(b, { sha256: null, size: 0 });
  }
  return c;
};
const pinOf = (target) => components().ffmpeg.targets[target];
const refused = (fn, pattern) => assert.throws(fn, (e) => e instanceof PinError && pattern.test(e.message), `expected a refusal matching ${pattern}`);

test('the zip reader reads stored and deflated entries', () => {
  const zip = makeZip([['a/x', 'hello'], ['a/y', 'world world world', { method: 8 }]]);
  const entries = readZip(zip);
  assert.deepEqual(entries.map(e => [e.name, e.read().toString()]), [['a/x', 'hello'], ['a/y', 'world world world']]);
  refused(() => readZip(Buffer.from('not a zip at all, not even close')), /no end of central directory/);
  const odd = makeZip([['a/x', 'hello']]);
  odd.writeUInt16LE(14, odd.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
  refused(() => readZip(odd)[0].read(), /method 14/);
});

for (const target of ['darwin-arm64', 'win32-x64']) {
  test(`a ${target} zip as package.sh makes it is measured`, () => {
    const zip = packageZip(target);
    const got = inspectArchive(zip, target, pinOf(target));
    const exe = target.startsWith('win') ? '.exe' : '';
    assert.equal(got.sha256, sha256(zip));
    assert.equal(got.size, zip.length);
    assert.equal(got.ffmpegVersion, '7.1.5');
    const files = packageFiles(target);
    assert.equal(got.binaries[0].path, `ffmpeg${exe}`);
    assert.equal(got.binaries[0].sha256, sha256(files[`ffmpeg${exe}`]));
    assert.equal(got.binaries[1].size, files[`ffprobe${exe}`].length);
    const sums = readZip(zip).find(e => e.name.endsWith('SHA256SUMS')).read().length;
    assert.equal(got.unpackedBytes, Object.values(files).reduce((n, d) => n + Buffer.from(d).length, 0) + sums);
  });
}

test('a zip that is not exactly the package is refused', () => {
  const pin = pinOf('darwin-arm64');
  const check = (zip) => () => inspectArchive(zip, 'darwin-arm64', pin);
  refused(check(packageZip('win32-x64')), /outside studio-ffmpeg-darwin-arm64\//);
  refused(check(packageZip('darwin-arm64', { edit: f => { delete f.ffprobe; return f; } })), /no studio-ffmpeg-darwin-arm64\/ffprobe/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, 'extra.dylib': 'x' }) })), /does not put there: extra\.dylib/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, 'source/ffmpeg-7.1.4.tar.xz': 'x' }) })), /one source\/ffmpeg-<version>/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, 'NOTICE.md': '# FFmpeg 7.1.5 LGPL\nConfigure: --enable-gpl\n' }) })), /GPL or non-free/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, 'source/configure.txt': './configure --enable-libx264 --enable-encoder=h264_videotoolbox' }) })), /GPL or non-free/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, 'source/configure.txt': './configure --enable-encoder=h264_mf' }) })), /does not build h264_videotoolbox/);
  refused(check(packageZip('darwin-arm64', { edit: f => ({ ...f, ffmpeg: winProgram('ffmpeg') }) })), /not a macOS arm64 program/);
  refused(check(packageZip('darwin-arm64', { modes: { ffmpeg: 0o100644 } })), /not executable/);
  refused(check(packageZip('darwin-arm64', { sums: 'nonsense\n' })), /not "<sha256>  <file>"/);
  refused(check(packageZip('darwin-arm64', { sums: `${'0'.repeat(64)}  ffmpeg\n` })), /not the file SHA256SUMS names/);
  const files = packageFiles('darwin-arm64');
  const partial = Object.entries(files).filter(([f]) => f !== 'NOTICE.md').map(([f, d]) => `${sha256(Buffer.from(d))}  ${f}`).join('\n');
  refused(check(packageZip('darwin-arm64', { sums: partial })), /does not list NOTICE\.md/);
  refused(check(packageZip('darwin-arm64', { sums: `${partial}\n${'1'.repeat(64)}  NOTICE.md\n${'2'.repeat(64)}  gone.txt` })), /not the file SHA256SUMS names/);

  const prefix = 'studio-ffmpeg-darwin-arm64';
  refused(check(makeZip([[`${prefix}/../evil`, 'x']])), /the archive names/);
  refused(check(makeZip([[`${prefix}/ffmpeg`, 'x'], [`${prefix}/ffmpeg`, 'y']])), /twice/);
  refused(check(makeZip([[`${prefix}/ffmpeg`, '/usr/bin/true', { mode: 0o120777 }]])), /symbolic link/);
  refused(check(makeZip([[`${prefix}\\ffmpeg`, 'x']])), /the archive names/);
});

test('the address must be https under its version, ending in the file', () => {
  const pin = pinOf('darwin-arm64');
  assert.equal(checkAddress(urlFor('darwin-arm64'), VERSION, pin, '7.1.5'), HOST);
  assert.equal(checkAddress(urlFor('darwin-arm64', '7.1.5'), '7.1.5', pin, '7.1.5'), HOST);
  refused(() => checkAddress(urlFor('darwin-arm64').replace('https:', 'http:'), VERSION, pin, '7.1.5'), /plain https/);
  refused(() => checkAddress(`${urlFor('darwin-arm64')}?x=1`, VERSION, pin, '7.1.5'), /plain https/);
  refused(() => checkAddress(urlFor('darwin-arm64').replace(HOST, `${HOST}:8443`), VERSION, pin, '7.1.5'), /plain https/);
  refused(() => checkAddress(urlFor('win32-x64'), VERSION, pin, '7.1.5'), /should end in/);
  refused(() => checkAddress(urlFor('darwin-arm64', 'r11'), VERSION, pin, '7.1.5'), /should end in/);
  refused(() => checkAddress(urlFor('darwin-arm64', '7.2-r1'), '7.2-r1', pin, '7.1.5'), /not FFmpeg 7\.1\.5's/);
  refused(() => checkAddress(urlFor('darwin-arm64'), '7.1.5/../x', pin, '7.1.5'), /letters, digits/);
});

test('a pin fills the target, keeps the rest, and holds the host to downloadHosts', () => {
  const before = components();
  const inspected = inspectArchive(packageZip('darwin-arm64'), 'darwin-arm64', before.ffmpeg.targets['darwin-arm64']);
  const args = { target: 'darwin-arm64', version: VERSION, url: urlFor('darwin-arm64'), host: HOST, inspected };
  refused(() => applyPin(before, { ...args, addHost: false }), /not in components\.json's downloadHosts/);
  const after = applyPin(before, { ...args, addHost: true });
  assert.deepEqual(before, components(), 'the input is not changed');
  assert.ok(after.downloadHosts.includes(HOST));
  assert.equal(after.ffmpeg.version, VERSION);
  const t = after.ffmpeg.targets['darwin-arm64'];
  assert.equal(t.url, urlFor('darwin-arm64'));
  assert.equal(t.sha256, inspected.sha256);
  assert.equal(t.size, inspected.size);
  assert.equal(t.unpackedBytes, inspected.unpackedBytes);
  assert.deepEqual(t.binaries.map(b => [b.role, b.path, b.sha256, b.size]), inspected.binaries.map(b => [b.role, b.path, b.sha256, b.size]));
  assert.deepEqual(after.chrome, before.chrome);
  assert.deepEqual(after.ffmpeg.targets['win32-x64'], before.ffmpeg.targets['win32-x64']);
  // The other target, once pinned, must be from the same run.
  const win = inspectArchive(packageZip('win32-x64'), 'win32-x64', after.ffmpeg.targets['win32-x64']);
  refused(() => applyPin(after, { target: 'win32-x64', version: '7.1.5-r13', url: urlFor('win32-x64', '7.1.5-r13'), host: HOST, addHost: false, inspected: win }), /pin both targets from one run/);
  const both = applyPin(after, { target: 'win32-x64', version: VERSION, url: urlFor('win32-x64'), host: HOST, addHost: false, inspected: win });
  assert.equal(both.ffmpeg.targets['win32-x64'].sha256, win.sha256);
});

test('the CLI pins from a downloaded artifact, checks the hosted copy, and writes nothing on a refusal', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pin-ffmpeg-'));
  const file = path.join(dir, 'components.json');
  const original = formatComponents(components());
  writeFileSync(file, original);
  const zip = packageZip('darwin-arm64');
  // As a browser downloads the workflow's artifact: a zip holding the zip and its report.
  const artifact = path.join(dir, 'studio-ffmpeg-darwin-arm64-artifact.zip');
  writeFileSync(artifact, makeZip([['studio-ffmpeg-darwin-arm64.zip', zip], ['studio-ffmpeg-darwin-arm64.txt', 'report']]));
  assert.deepEqual(unwrapArtifact(readFileSync(artifact), 'studio-ffmpeg-darwin-arm64.zip'), zip);
  const base = ['--target', 'darwin-arm64', '--version', VERSION, '--url', urlFor('darwin-arm64'), '--zip', artifact, '--components', file, '--add-host'];
  const quiet = () => undefined;

  await assert.rejects(main(base, { fetchUrl: async () => Buffer.from('another file'), log: quiet }), /is not this zip/);
  assert.equal(readFileSync(file, 'utf8'), original, 'nothing written');
  await assert.rejects(main(base.filter(a => a !== '--add-host'), { fetchUrl: async () => zip, log: quiet }), /downloadHosts/);
  assert.equal(readFileSync(file, 'utf8'), original, 'nothing written');

  const fetched = [];
  assert.equal(await main(base, { fetchUrl: async (u) => { fetched.push(u); return zip; }, log: quiet }), 0);
  assert.deepEqual(fetched, [urlFor('darwin-arm64')]);
  const written = readFileSync(file, 'utf8');
  const pinned = JSON.parse(written);
  assert.equal(written, formatComponents(pinned));
  assert.equal(pinned.ffmpeg.targets['darwin-arm64'].sha256, sha256(zip));
  assert.ok(pinned.downloadHosts.includes(HOST));

  // From the url alone, and --no-fetch with a local zip.
  writeFileSync(file, original);
  assert.equal(await main(base.filter((a, i) => a !== '--zip' && base[i - 1] !== '--zip'), { fetchUrl: async () => zip, log: quiet }), 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).ffmpeg.targets['darwin-arm64'].sha256, sha256(zip));
  writeFileSync(file, original);
  assert.equal(await main([...base, '--no-fetch'], { fetchUrl: async () => assert.fail('fetched'), log: quiet }), 0);
  assert.equal(await main(['--target', 'darwin-arm64'], { log: quiet }), 2, 'usage');
});

test('the committed components.json is formatted as the script writes it', () => {
  const text = readFileSync(COMPONENTS_JSON, 'utf8');
  assert.equal(text, formatComponents(JSON.parse(text)));
});
