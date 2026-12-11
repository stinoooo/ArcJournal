// Finishes a release folder after the builds (see .github/workflows/release.yml):
//
//   node tools/release.mjs assemble <dir> <version>
//     writes notes.md, latest.json (refusing any updater bundle whose .sig
//     does not verify with the key in tauri.conf.json), SHA256SUMS and its
//     Ed25519 signature SHA256SUMS.sig, then runs `verify`.
//   node tools/release.mjs verify <dir> <version>
//     checks every file against SHA256SUMS, SHA256SUMS.sig against the release
//     key, and latest.json against the updater key. Run on the uploaded draft too.
//
// The release key comes from ARCJOURNAL_RELEASE_KEY_PEM (a GitHub Actions
// secret) or, on the maintainer's computer, %USERPROFILE%\.arcnode\arcjournal-release-key.pem.
// Nothing about it is printed.
import { createPrivateKey, sign } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { manifest, notesFor, parseSums, sumsFor, verifyMinisign, verifySums } from './release-lib.mjs';

const [command, dir, version] = process.argv.slice(2);
if (!['assemble', 'verify'].includes(command) || !dir || !/^\d+\.\d+\.\d+$/.test(version || '')) {
  throw new Error('Usage: node tools/release.mjs assemble|verify <dir> <version>');
}
const root = new URL('..', import.meta.url);
const pubkey = JSON.parse(readFileSync(new URL('src-tauri/tauri.conf.json', root), 'utf8')).plugins.updater.pubkey;
const OWN = new Set(['SHA256SUMS', 'SHA256SUMS.sig', 'latest.json', 'notes.md']);
const read = () => new Map(readdirSync(dir).map((n) => [n, readFileSync(join(dir, n))]));

function releaseKey() {
  const pem = process.env.ARCJOURNAL_RELEASE_KEY_PEM
    || (existsSync(join(homedir(), '.arcnode', 'arcjournal-release-key.pem')) && readFileSync(join(homedir(), '.arcnode', 'arcjournal-release-key.pem'), 'utf8'));
  if (!pem) throw new Error('No release key: set ARCJOURNAL_RELEASE_KEY_PEM');
  return createPrivateKey(pem);
}

function verifyAll() {
  const files = read();
  const sums = files.get('SHA256SUMS')?.toString('utf8');
  if (!sums) throw new Error('SHA256SUMS is missing');
  if (!verifySums(sums, files.get('SHA256SUMS.sig')?.toString('utf8') || '')) throw new Error('SHA256SUMS.sig does not verify with the release key');
  const listed = parseSums(sums);
  const expected = sumsFor([...files].filter(([n]) => !OWN.has(n)));
  if (expected !== sums) throw new Error('SHA256SUMS does not match the files');
  for (const required of [`ArcJournal_${version}_x64-setup.exe`, 'RELEASES']) {
    if (!listed.has(required)) throw new Error(`${required} is missing; the 2.x Windows bridge needs it`);
  }
  const latest = JSON.parse(files.get('latest.json')?.toString('utf8') || 'null');
  if (latest?.version !== version) throw new Error('latest.json is missing or for another version');
  for (const [platform, { url, signature }] of Object.entries(latest.platforms)) {
    const name = decodeURIComponent(url.split('/').pop());
    if (!url.startsWith(`https://github.com/stinoooo/ArcJournal/releases/download/v${version}/`)) throw new Error(`${platform}: unexpected URL`);
    if (!files.has(name) || !verifyMinisign(files.get(name), signature, pubkey)) throw new Error(`${platform}: ${name} does not verify`);
  }
  console.log(`Verified ${listed.size} files, SHA256SUMS.sig and ${Object.keys(latest.platforms).length} updater platforms for ${version}`);
}

if (command === 'assemble') {
  const notes = notesFor(readFileSync(new URL('CHANGELOG.md', root), 'utf8'), version);
  writeFileSync(join(dir, 'notes.md'), `${notes}\n`);
  const files = read();
  const latest = manifest({
    version,
    notes,
    pubDate: new Date().toISOString(),
    baseUrl: `https://github.com/stinoooo/ArcJournal/releases/download/v${version}`,
    files,
    pubkey,
  });
  writeFileSync(join(dir, 'latest.json'), `${JSON.stringify(latest, null, 2)}\n`);
  const sums = sumsFor([...files].filter(([n]) => !OWN.has(n)));
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  writeFileSync(join(dir, 'SHA256SUMS.sig'), `${sign(null, Buffer.from(sums, 'utf8'), releaseKey()).toString('base64')}\n`);
}
verifyAll();
