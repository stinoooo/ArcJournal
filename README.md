<p align="center">
  <img src="assets/icons/256x256.png" width="96" alt="" />
</p>

<h1 align="center">ArcJournal</h1>

<p align="center">
  A private daily journal for Windows, macOS and Linux. End-to-end encrypted, part of
  <a href="https://arcnode.dev">Arcnode</a>.
</p>

<p align="center">
  <a href="https://arcnode.dev/downloads#arcjournal">Download</a> ·
  <a href="https://arcnode.dev/projects/arcjournal">Project page</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## What it does

- **Daily entries** with a rich text editor, a 1 to 10 grade for the day, a mood, colors,
  comments on your own text, attachments and the last ten versions of every entry.
- **A calendar** of every day you wrote, with search and several entries per day.
- **Stats**: streaks, words written, grade and mood trends, your busiest days and months.
- **End-to-end encryption.** Everything you write is encrypted on your computer before
  it leaves it, so the server stores it only as ciphertext and nobody else can read it, including
  Arcnode. See [1.x journals](#coming-from-arcjournal-1x) for the one exception.
- **One Arcnode account** to sign in, with the passkeys and two-factor authentication you
  already set up on arcnode.dev.

## How the encryption works

Each journal has one random 256-bit key. Entries, their versions and their attachments are
sealed with AES-256-GCM using that key, and each sealed entry is bound to its date, so it cannot
be moved to another day without breaking it. Only the calendar date of an entry and when it was
saved are visible to the server.

The journal key itself is stored on the server twice, never in the clear:

1. wrapped by a key derived from your **passphrase** (PBKDF2-SHA256, 600,000 iterations), and
2. wrapped by your **recovery key**, 32 random bytes shown once as 52 letters and numbers.

Changing your passphrase rewraps the key; nothing has to be re-encrypted. If you forget your
passphrase, the recovery key unlocks your journal and sets a new one. If you lose both, the
journal cannot be recovered by anyone; you can only delete it and start over.

You can keep the journal unlocked on a computer you trust. The key is then stored with the
operating system's keychain (Windows Credential Manager, macOS Keychain, the Secret Service on
Linux). On
Linux without a keychain the option is not offered.

All cryptography is the browser's WebCrypto; see [`client/src/lib/crypto.js`](client/src/lib/crypto.js).

## Signing in

ArcJournal signs in with an Arcnode account through Backboard, Arcnode's identity provider,
using OAuth 2.0 with PKCE in your browser ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252)).
The app is a public client: it holds no secret, receives the code on a loopback address
(`127.0.0.1:47825` or `47826`) and keeps the refresh token in the operating system's keychain,
outside the page. The interface only ever sees short-lived access tokens.

### Coming from ArcJournal 1.x

ArcJournal signs in with an Arcnode account only; your 1.x password no longer signs in. To
bring your 1.x journal along, sign in with Arcnode (or create an Arcnode account first), then
choose **Used ArcJournal before? Bring your old journal**, on the welcome screen or later in
Settings. Enter your old email or username and password once: your entries, settings and
standing move into your Arcnode account, and the old account is closed.

When you set your passphrase, your 1.x entries are encrypted. First the app saves a full
unencrypted backup to `Documents/ArcJournal backups`, and then, on your computer, it checks that
every encrypted entry decrypts to exactly the original before the plaintext on the server is
replaced. If it is interrupted, it continues on the next unlock.

Entries written in 2.0 or later are only ever stored encrypted. Two exceptions apply to journals
from ArcJournal 1.x: entries you have not opened since 2.0 stay in plaintext on the server
until you do, and when they are encrypted the server keeps a plaintext safety copy of each one
for 90 days (so a failed migration can be undone), then deletes it. Deleting an entry or your
journal deletes its copy straight away. See [DEPLOYMENT.md](DEPLOYMENT.md).

## Install

Download the latest version from [arcnode.dev/downloads](https://arcnode.dev/downloads#arcjournal)
or the [releases](https://github.com/stinoooo/ArcJournal/releases).

| System | File | Notes |
| --- | --- | --- |
| Windows 10 and 11 (64-bit) | `ArcJournal_<version>_x64-setup.exe` (about 3 MB) | Installs for your user only, no administrator needed. Not code-signed yet: if SmartScreen appears, choose **More info**, then **Run anyway**. |
| macOS 12 or later | `ArcJournal_<version>_universal.dmg` (Apple silicon and Intel) | Not signed yet: the first time, right-click the app and choose **Open**. |
| Debian 12, Ubuntu 22.04 or later | `arcjournal_<version>_amd64.deb` | `sudo apt install ./arcjournal_*.deb` |
| Fedora | `arcjournal-<version>-1.x86_64.rpm` | `sudo dnf install ./arcjournal-*.rpm` |
| Other Linux (also openSUSE) | `ArcJournal_<version>_amd64.AppImage` | Make it executable and run it. |

ArcJournal draws its window with the web engine your system already has, so there is no browser
in the download: WebView2 on Windows (part of Windows 11 and of updated Windows 10; the installer
adds it when it is missing), WebKit on macOS, and WebKitGTK 4.1 on Linux (installed along with the
package). Measurements are in [docs/performance.md](docs/performance.md).

ArcJournal updates itself on every system. New versions download in the background, and a banner
offers to restart into them. An update is only installed when it is signed with the ArcJournal
updater key, whose public half is built into the app. On macOS the app has to sit in a folder you
can write to (it does in Applications); `.deb` and `.rpm` updates ask for your password.

### Coming from ArcJournal 2.x

2.x updates to ArcJournal 3 by itself:

- **Windows:** in two steps, first to 2.9.0 and then to 3, so you are asked to restart twice. You
  stay signed in, your journal stays unlocked if you chose that, and the old program is removed.
- **macOS and Linux:** in one step. Sign in and enter your passphrase once more, because the new app
  cannot read the copy 2.x kept there. After updating a `.deb` or `.rpm` install, open ArcJournal from
  the menu once.

Your entries are stored on the server, so none are lost.

## Known limitations

- An encrypted entry is bound to its date, but not yet to its own id: someone with access to the
  server could swap two entries of the same day without breaking them. Binding the id changes the
  encrypted format, so it is planned for a later version.
- Editing a 1.x entry encrypts it right away, the same way the migration does.
- The Windows installer and the macOS app are not code-signed yet.
- The editor (TipTap 2) has moderate npm audit notices that need the move to TipTap 3.

## Project layout

| Path | What |
| --- | --- |
| `src-tauri/` | The desktop shell in Rust (Tauri 2): window, sign-in, keychain, backups, updates. |
| `client/` | The interface: React 18, Vite 7, TipTap. Encryption in `src/lib/`. |
| `server/` | The API: Express 5, MongoDB. Stores accounts and sealed entries. |
| `assets/` | `icon.png` and the icons built from it (`npm run icons`). |
| `tools/` | Release signing, the performance measurement and a smoke test. |

## Develop

Needs Node.js 22.12 or later, [Rust](https://rustup.rs) with the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), and a MongoDB (local or Docker).

```bash
npm run setup          # installs the root, client/ and server/
cp .env.example .env   # then fill in MONGODB_URI and ARCJOURNAL_CLIENT_ID
npm run dev            # API, Vite and the Tauri app together
npm test               # release tools, server API tests and client unit tests
cargo test --manifest-path src-tauri/Cargo.toml
```

To try the interface without Backboard or a database, run the throwaway API and the browser
bridge, then open http://localhost:5173:

```bash
node server/dev-server.js
VITE_DEV_BRIDGE=1 VITE_API_URL=http://localhost:8080 npm --prefix client run dev
```

The dev API seeds a 1.x account (`legacy@example.com`, password `legacy-password`) to try
**Bring your old journal** and the encryption of old entries.

## Build and release

```bash
npm run package                      # installers for this computer, in src-tauri/target/release/bundle
node tools/smoke.mjs                 # opens the built app (Windows) and checks the first screen
./tools/measure-desktop.ps1 -Exe src-tauri\target\release\arcjournal.exe   # start-up time and memory
```

`npm run package` needs `TAURI_SIGNING_PRIVATE_KEY` for the signed updater files. Without it, add
`-- --config '{"bundle":{"createUpdaterArtifacts":false}}'`.

A release is one step: merge a pull request that sets the new version and its changelog section.
The [release workflow](.github/workflows/release.yml) then builds, signs and publishes it for every
system, and the API deploys to Railway from `main`. See [DEPLOYMENT.md](DEPLOYMENT.md).

## License

[MIT](LICENSE)
