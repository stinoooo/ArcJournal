import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { manifest, notesFor, parseSums, sumsFor, verifyMinisign, verifySums } from './release-lib.mjs';

// A minisign key and signer built from scratch, in the format `tauri signer` uses.
function minisignKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const id = Buffer.from('0123456789abcdef', 'hex');
  const pub = Buffer.from(`untrusted comment: minisign public key\n${Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64')}\n`).toString('base64');
  const signFile = (bytes, alg = 'ED') => {
    const message = alg === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes;
    const sig = sign(null, message, privateKey);
    const comment = 'timestamp:1\tfile:x';
    const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
    const text = `untrusted comment: signature from tauri secret key\n${Buffer.concat([Buffer.from(alg), id, sig]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
    return Buffer.from(text).toString('base64');
  };
  return { pub, signFile };
}

test('minisign signatures verify only for the right file and key', () => {
  const { pub, signFile } = minisignKey();
  const other = minisignKey();
  const file = Buffer.from('installer bytes');
  assert.equal(verifyMinisign(file, signFile(file), pub), true);
  assert.equal(verifyMinisign(file, signFile(file, 'Ed'), pub), true);
  assert.equal(verifyMinisign(Buffer.from('tampered'), signFile(file), pub), false);
  assert.equal(verifyMinisign(file, other.signFile(file), pub), false);
  assert.equal(verifyMinisign(file, 'not a signature', pub), false);
});

test('the updater public key in tauri.conf.json is a minisign key', () => {
  const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const text = Buffer.from(conf.plugins.updater.pubkey, 'base64').toString('utf8');
  assert.match(text, /^untrusted comment: minisign public key/);
  assert.equal(Buffer.from(text.split('\n')[1], 'base64').length, 42);
});

test('latest.json covers every platform and refuses unsigned bundles', () => {
  const { pub, signFile } = minisignKey();
  const names = [
    'ArcJournal_3.0.0_x64-setup.exe',
    'ArcJournal_3.0.0_universal.app.tar.gz',
    'ArcJournal_3.0.0_amd64.AppImage',
    'arcjournal_3.0.0_amd64.deb',
    'arcjournal-3.0.0-1.x86_64.rpm',
  ];
  const files = new Map();
  for (const n of names) {
    files.set(n, Buffer.from(n));
    files.set(`${n}.sig`, Buffer.from(signFile(Buffer.from(n))));
  }
  const base = 'https://github.com/stinoooo/ArcJournal/releases/download/v3.0.0';
  const m = manifest({ version: '3.0.0', notes: 'n', pubDate: 'd', baseUrl: base, files, pubkey: pub });
  assert.deepEqual(Object.keys(m.platforms).sort(), [
    'darwin-aarch64', 'darwin-aarch64-app', 'darwin-x86_64', 'darwin-x86_64-app',
    'linux-x86_64', 'linux-x86_64-appimage', 'linux-x86_64-deb', 'linux-x86_64-rpm',
    'windows-x86_64', 'windows-x86_64-nsis',
  ]);
  assert.equal(m.platforms['windows-x86_64'].url, `${base}/ArcJournal_3.0.0_x64-setup.exe`);

  files.set('arcjournal_3.0.0_amd64.deb.sig', Buffer.from(signFile(Buffer.from('something else'))));
  assert.throws(() => manifest({ version: '3.0.0', notes: '', pubDate: '', baseUrl: base, files, pubkey: pub }), /does not verify/);
  files.delete('arcjournal_3.0.0_amd64.deb.sig');
  assert.throws(() => manifest({ version: '3.0.0', notes: '', pubDate: '', baseUrl: base, files, pubkey: pub }), /no \.sig/);
});

test('SHA256SUMS round-trips and only trusts the release key', () => {
  const sums = sumsFor([['b.exe', Buffer.from('b')], ['a.deb', Buffer.from('a')]]);
  assert.match(sums, /^[a-f0-9]{64} {2}a\.deb\n[a-f0-9]{64} {2}b\.exe\n$/);
  assert.equal(parseSums(sums).get('b.exe'), createHash('sha256').update('b').digest('hex'));
  assert.equal(parseSums(`${'c'.repeat(64)} *x.exe\nnot a line\n`).get('x.exe'), 'c'.repeat(64));

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const signature = sign(null, Buffer.from(sums), privateKey).toString('base64');
  assert.equal(verifySums(sums, signature, spki), true);
  assert.equal(verifySums(`${sums} `, signature, spki), false);
  assert.equal(verifySums(sums, signature), false, 'a key that is not the release key');
});

test('release notes come from the CHANGELOG section of that version', () => {
  const changelog = '# Changelog\n\n## Unreleased\n\n- Later\n\n## 3.0.0 - 2026-12-12\n\n- Lighter app\n\n## 2.1.1\n\n- Fix\n';
  assert.equal(notesFor(changelog, '3.0.0'), '- Lighter app');
  assert.equal(notesFor(changelog, '2.1.1'), '- Fix');
  assert.throws(() => notesFor(changelog, '9.9.9'), /no notes/);
});
