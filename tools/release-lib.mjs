// What a release needs besides the builds, kept free of I/O so it can be
// tested: the signed SHA256SUMS that ArcJournal 2.x (Electron) installs trust,
// the Tauri updater's minisign signatures, and latest.json.
import { createHash, createPublicKey, verify } from 'node:crypto';

/**
 * The public half of the ArcJournal release key (Ed25519). The 2.x updaters
 * only install a download whose SHA-256 is in a SHA256SUMS signed with the
 * private half. That key is the GitHub Actions secret ARCJOURNAL_RELEASE_KEY_PEM
 * and is backed up at %USERPROFILE%\.arcnode\arcjournal-release-key.pem.
 */
export const RELEASE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAtzvjEZRPUDPnEEiK6+WDg6m75SHChkC0Q0NQp2BQxC4=';

/** True when `signature` (base64, Ed25519) signs exactly `sums`. */
export function verifySums(sums, signature, publicKey = RELEASE_PUBLIC_KEY) {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(sums, 'utf8'), key, Buffer.from(String(signature).trim(), 'base64'));
  } catch {
    return false;
  }
}

/** `sha256sum` output for [name, bytes] pairs, sorted by name. */
export function sumsFor(files) {
  return [...files]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`)
    .join('');
}

/** Parses a `sha256sum` file: "<64 hex>  <name>" per line. */
export function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}

const ed25519 = (raw) =>
  createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' });
const lines = (b64) => Buffer.from(String(b64).trim(), 'base64').toString('utf8').split(/\r?\n/);

/**
 * Checks a Tauri updater signature (minisign, as `tauri signer sign` writes it:
 * the .sig file and the configured pubkey are both base64 of minisign's text
 * format) against the file it signs. Both the file signature and the global
 * signature over the trusted comment must verify, with the same key id.
 */
export function verifyMinisign(bytes, sigFile, pubkey) {
  try {
    const pk = Buffer.from(lines(pubkey)[1], 'base64');
    const [, sigLine, trusted, globalLine] = lines(sigFile);
    const sig = Buffer.from(sigLine, 'base64');
    if (pk.length !== 42 || sig.length !== 74 || !trusted.startsWith('trusted comment: ')) return false;
    if (!pk.subarray(2, 10).equals(sig.subarray(2, 10))) return false;
    const alg = sig.subarray(0, 2).toString('latin1');
    const message = alg === 'ED' ? createHash('blake2b512').update(bytes).digest() : alg === 'Ed' ? Buffer.from(bytes) : null;
    if (!message) return false;
    const key = ed25519(pk.subarray(10));
    const signature = sig.subarray(10);
    const comment = Buffer.from(trusted.slice('trusted comment: '.length), 'utf8');
    return verify(null, message, key, signature) && verify(null, Buffer.concat([signature, comment]), key, Buffer.from(globalLine, 'base64'));
  } catch {
    return false;
  }
}

/** Which latest.json platform keys each updater bundle serves. */
const PLATFORMS = [
  [/_x64-setup\.exe$/, ['windows-x86_64', 'windows-x86_64-nsis']],
  [/\.app\.tar\.gz$/, ['darwin-x86_64', 'darwin-aarch64', 'darwin-x86_64-app', 'darwin-aarch64-app']],
  [/\.AppImage$/, ['linux-x86_64', 'linux-x86_64-appimage']],
  [/\.deb$/, ['linux-x86_64-deb']],
  [/\.rpm$/, ['linux-x86_64-rpm']],
];

/**
 * latest.json for the Tauri updater. `files` maps asset name to bytes; every
 * updater bundle must come with a valid <name>.sig, or this throws.
 */
export function manifest({ version, notes, pubDate, baseUrl, files, pubkey }) {
  const platforms = {};
  for (const [pattern, keys] of PLATFORMS) {
    const name = [...files.keys()].find((n) => pattern.test(n));
    if (!name) throw new Error(`No updater bundle matches ${pattern}`);
    const signature = files.get(`${name}.sig`)?.toString('utf8').trim();
    if (!signature) throw new Error(`${name} has no .sig`);
    if (!verifyMinisign(files.get(name), signature, pubkey)) throw new Error(`${name}.sig does not verify with the updater key`);
    for (const key of keys) platforms[key] = { signature, url: `${baseUrl}/${encodeURIComponent(name)}` };
  }
  return { version, notes, pub_date: pubDate, platforms };
}

/** The CHANGELOG.md section for a version, without its heading. */
export function notesFor(changelog, version) {
  const escaped = version.replace(/\./g, '\\.');
  const m = String(changelog).match(new RegExp(`^## \\[?${escaped}\\]?[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'));
  if (!m || !m[1].trim()) throw new Error(`CHANGELOG.md has no notes for ${version}`);
  return m[1].trim();
}
