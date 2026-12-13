/**
 * The decisions behind updating, kept free of Electron so they can be tested:
 * which version is newer, how this copy of ArcJournal was installed, which
 * release file replaces it, and the checksum that file must have.
 */
const path = require('path');
const crypto = require('crypto');

/**
 * The public half of the ArcJournal release key. Every release's SHA256SUMS
 * is signed with the private half (tools/sign-release.mjs), which never
 * leaves the maintainer's computer. Updates whose checksums do not carry a
 * valid signature are offered as a download link instead of installed.
 */
const RELEASE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAtzvjEZRPUDPnEEiK6+WDg6m75SHChkC0Q0NQp2BQxC4=';

/** True when `signature` (base64, Ed25519) signs exactly `sums`. */
function verifySums(sums, signature, publicKey = RELEASE_PUBLIC_KEY) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(sums, 'utf8'), key, Buffer.from(String(signature).trim(), 'base64'));
  } catch {
    return false;
  }
}

function newer(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

/**
 * How this copy was installed, which decides how it updates:
 * - nsis: the Windows (Squirrel) install. This is the bridge release: it moves
 *   to the ArcJournal 3 installer, which removes the Squirrel install itself.
 * - mac-app: an ArcJournal.app bundle; replaced with the new bundle.
 * - deb / rpm: a Linux package; the new package is installed with pkexec.
 * - portable: the Linux zip; its folder is replaced.
 */
function installKind({ platform, execPath, exists }) {
  if (platform === 'win32') return { kind: 'nsis' };
  if (platform === 'darwin') {
    const at = execPath.indexOf('.app/Contents/MacOS/');
    return at === -1 ? { kind: 'manual' } : { kind: 'mac-app', target: execPath.slice(0, at + 4) };
  }
  if (platform === 'linux') {
    if (exists('/var/lib/dpkg/info/arcjournal.list')) return { kind: 'deb' };
    if (execPath.startsWith('/usr/lib/arcjournal/') && exists('/var/lib/rpm')) return { kind: 'rpm' };
    return { kind: 'portable', target: path.posix.dirname(execPath) };
  }
  return { kind: 'manual' };
}

const PATTERNS = {
  nsis: (v) => new RegExp(`^ArcJournal_${v.replace(/\./g, '\\.')}_x64-setup\\.exe$`),
  'mac-app': (v) => new RegExp(`^ArcJournal-darwin-(universal|arm64|x64)-${v.replace(/\./g, '\\.')}\\.zip$`),
  portable: (v) => new RegExp(`^ArcJournal-linux-x64-${v.replace(/\./g, '\\.')}\\.zip$`),
  deb: (v) => new RegExp(`^arcjournal_${v.replace(/\./g, '\\.')}_amd64\\.deb$`),
  rpm: (v) => new RegExp(`^arcjournal-${v.replace(/\./g, '\\.')}-\\d+\\.x86_64\\.rpm$`),
};

/** The release file for this kind of install, preferring the universal macOS build. */
function pickAsset(assets, kind, version) {
  const pattern = PATTERNS[kind]?.(version);
  if (!pattern) return null;
  const matches = assets.filter((a) => pattern.test(a.name));
  return matches.find((a) => a.name.includes('universal')) || matches[0] || null;
}

/** Parses a `sha256sum` file: "<64 hex>  <name>" per line. */
function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}

module.exports = { newer, installKind, pickAsset, parseSums, verifySums, RELEASE_PUBLIC_KEY };
