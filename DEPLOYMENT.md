# Deployment

## API on Railway

The API is the `ArcJournal` service in the Arcnode project on Railway (region
`europe-west4`), with the `ArcJournal MongoDB` service next to it. It deploys from `main`
at [arcjournal-production.up.railway.app](https://arcjournal-production.up.railway.app/health).

[`railway.json`](railway.json) and [`nixpacks.toml`](nixpacks.toml) install only the API with
`npm ci --prefix server --omit=dev` (the desktop app's tooling at the root is never installed
there), start `node server/index.js` and wait for `/health`.
[`.dockerignore`](.dockerignore) keeps the desktop app out of the build. Railway reads the
Node.js version from `engines` in the root `package.json`.

### Variables

| Variable | Value |
| --- | --- |
| `MONGODB_URI` | Reference to the `ArcJournal MongoDB` connection URL. |
| `ARCJOURNAL_CLIENT_ID` | The ArcJournal OAuth client ID from Backboard (below). |
| `ARCNODE_ISSUER` | `https://backboard.arcnode.dev` (the default). |
| `ARCNODE_JWKS_URL` | `https://backboard.arcnode.dev/.well-known/jwks.json` (the default). |
| `CORS_ORIGINS` | Leave empty. The app's own origins (`tauri://localhost`, `http://tauri.localhost`, and `app://arcjournal` for 2.x) are always allowed. |
| `JWT_SECRET` | Keep the existing value. It recognizes sessions saved by 1.x apps, so those apps are told to update. |

`JWT_EXPIRES_IN` is no longer read and can be removed.

### What happens on the first 2.0 start

- Indexes are synced: email is no longer unique and usernames only exist on 1.x accounts.
- The `wraps` collection from 1.x is dropped. It held entry titles and grades in plaintext,
  and wraps are now computed in the app.
- 1.x accounts and entries stay as they are. Their owners sign in with Arcnode and choose
  **Bring your old journal** (`POST /user/link-legacy`), which checks the old password once,
  merges the 1.x account into the Arcnode account and deletes it. Since 2.1.0 a 1.x password
  never signs in on its own: `POST /auth/login` answers `410 arcnode_only` to 2.0 apps.
- ArcJournal 1.x apps get `426 Upgrade Required` with a link to the download page, both when
  they sign in and when they start with a saved 1.x session. 1.x loads from `file://`, so
  `/auth` accepts the `file://` and `null` origins (tested in `server/test/api.test.js`).

## Encrypting 1.x journals, and undoing it

The app encrypts a 1.x journal right after its owner sets a passphrase:

1. It saves a full plaintext export (entries, versions, attachments) to
   `Documents/ArcJournal backups` on that computer. Nothing is encrypted if that fails.
2. It seals each entry, opens it again and checks it matches the original exactly.
3. The server copies the plaintext entry into `legacybackups`, then replaces it with the
   ciphertext. One entry at a time, so an interruption leaves each entry either untouched or
   fully encrypted, and the next unlock continues where it stopped.

Server snapshots expire after 90 days and are deleted with the journal or the account. To put
a user's 1.x entries back exactly as they were (support only):

```bash
node server/scripts/restore-legacy-backup.js <email or user id> --dry-run
node server/scripts/restore-legacy-backup.js <email or user id>
```

The app encrypts the restored entries again on the next unlock.

Before you deploy 2.0 or later over a server that still runs 1.x, take a manual backup of its MongoDB
volume as well.

## Arcnode sign-in (Backboard)

ArcJournal is an OAuth client in Backboard. Register it once at
[backboard.arcnode.dev/oauth-clients](https://backboard.arcnode.dev/oauth-clients) (owner or
admin):

| Field | Value |
| --- | --- |
| Name | ArcJournal |
| Type | Public (PKCE, no secret) |
| Redirect URIs | `http://127.0.0.1:47825/callback` and `http://127.0.0.1:47826/callback` |
| Scopes | `openid`, `profile`, `email` |

Put the client ID in `package.json` under `arcnode.clientId` (the app reads it from there) and
in `ARCJOURNAL_CLIENT_ID` on Railway. Backboard shows a secret once at registration; ArcJournal
does not use it, so do not store it.

## Desktop releases

Every release is one step: **merge a release PR into `main`** (or push a tag `v<version>` that
points at `main`). [`release.yml`](.github/workflows/release.yml) then builds Windows, macOS and
Linux with Tauri, builds the bridge for 2.x installs, signs and checks everything, and publishes
the GitHub release with `latest.json` last. Nothing is uploaded by hand.

### The release PR

1. Set the version in `package.json`, `client/package.json`, `server/package.json` and
   `src-tauri/Cargo.toml` (then `cargo check --manifest-path src-tauri/Cargo.toml` updates
   `Cargo.lock`). `tauri.conf.json` reads it from `package.json`.
2. Rename `## Unreleased` in [`CHANGELOG.md`](CHANGELOG.md) to `## <version> (<date>)`. That
   section becomes the release notes and the text in the app's update banner.
3. Merge it. The workflow stops early with a clear message when a version or the changelog
   section is missing, and does nothing when that version is already released.

If a run fails, fix the cause and run the workflow again from the Actions tab; it replaces the
unfinished draft. A published release cannot be taken back from people who already updated, so
fix forward with a higher patch version. Deleting a bad release stops others from getting it.

### What it publishes, and who uses it

| File | For |
| --- | --- |
| `ArcJournal_<v>_x64-setup.exe` (+ `.sig`) | Windows installer and updates. |
| `ArcJournal_<v>_universal.dmg`, `ArcJournal_<v>_universal.app.tar.gz` (+ `.sig`) | macOS install and updates. |
| `arcjournal_<v>_amd64.deb`, `arcjournal-<v>-1.x86_64.rpm`, `ArcJournal_<v>_amd64.AppImage` (+ `.sig`) | Linux install and updates. The `.deb` and `.rpm` replace the 2.x package `arcjournal`. |
| `latest.json` | The updater's manifest, read from `releases/latest/download/latest.json`. |
| `ArcJournal-darwin-universal-<v>.zip`, `ArcJournal-linux-x64-<v>.zip` | 2.x updaters on macOS and the Linux zip. |
| `RELEASES`, `arcjournal-2.9.0-full.nupkg` | 2.x updaters on Windows (the bridge, below). |
| `SHA256SUMS`, `SHA256SUMS.sig` | The checksums every 2.x updater verifies. |

### Signing keys

| Key | Where | Public half |
| --- | --- | --- |
| Updater key (minisign, no password). Signs every Tauri update. | `%USERPROFILE%\.arcnode\arcjournal-updater.key` | `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` |
| Release key (Ed25519). Signs `SHA256SUMS` for 2.x installs. | `%USERPROFILE%\.arcnode\arcjournal-release-key.pem` | `tools/release-lib.mjs` |

Keep both on the key backup drive and never in the repository. Losing the updater key means
installed apps can no longer update themselves. To replace it, publish one release signed with
the old key that contains the new public key.

### One-time setup on GitHub

Steps 1, 2 and 4 were done for 3.0.0. Step 3 is still open.

1. Create an environment named `release` (Settings, Environments). Limit it to the branch
   `main` and tags `v*`. The release jobs are the only ones that can read its secrets; pull
   requests never can.
2. Put the two keys in that environment. Run these in PowerShell; `gh` reads the files itself,
   so nothing is shown:

   ```powershell
   cmd /c "gh secret set TAURI_SIGNING_PRIVATE_KEY --env release --repo stinoooo/ArcJournal < %USERPROFILE%\.arcnode\arcjournal-updater.key"
   cmd /c "gh secret set ARCJOURNAL_RELEASE_KEY_PEM --env release --repo stinoooo/ArcJournal < %USERPROFILE%\.arcnode\arcjournal-release-key.pem"
   ```

   The updater key has no password, so `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` stays unset.
3. Protect `main` and tags `v*`, so only a merged pull request can start a release.
4. Push the bridge branch once: `git push -u origin release/electron-bridge`.

### Moving 2.x installs over (the bridge)

ArcJournal 2.x on Windows updates through Squirrel and
[update.electronjs.org](https://github.com/electron/update.electronjs.org), which only installs
Squirrel packages and cannot run the new NSIS installer. The branch `release/electron-bridge`
holds one last Electron version, 2.9.0: above any other 2.x, below 3.0.0, so the first Tauri
release has to be 3.0.0 or later. Its updater skips Squirrel: it finds the newest
`ArcJournal_<v>_x64-setup.exe`, checks it against the signed `SHA256SUMS`, and on **Restart to
update** runs it and quits. The new installer then silently removes the Squirrel install
(`%LOCALAPPDATA%\arcjournal`); it never touches the data in `%APPDATA%\ArcJournal`.

`release.yml` rebuilds the bridge with every release and attaches its `RELEASES` and
`arcjournal-2.9.0-full.nupkg`, because update.electronjs.org only looks at the newest release:

- **Windows 2.x** goes to 2.9.0 (Squirrel, in the background), then to the new app.
- **macOS 2.x** goes straight to the new app, from `ArcJournal-darwin-universal-<v>.zip`.
- **Linux 2.x** goes straight to the new app, from the `.deb`, `.rpm` or zip. After a `.deb` or
  `.rpm` update, open the new app from the menu once: the old program file is gone.

On Windows the new app moves the 2.x sign-in, the remembered journal key and the window size over on
its first start (`src-tauri/src/electron.rs`), then deletes the old secrets folder. If that fails, and
on macOS and Linux, where Electron's key is guarded against other apps, people sign in once in their
browser and enter their passphrase once. Entries are on the server, so nothing is lost.

3.0.0, published on 14 December 2026, was the first release with Tauri. This was the order for it:

1. Do the one-time setup above.
2. Merge the Tauri port without a version bump. Railway deploys the API, which now accepts the
   new app's origins. Check `/health`, and that the release workflow did nothing.
3. Install the Windows build from that pull request's CI run on a spare account or virtual
   machine that has ArcJournal 2.x. Check that 2.x is gone and your journal opens.
4. Merge the release PR. When the workflow is done, check that a 2.2.0 install updates to 2.9.0
   and then to the new version.
5. Update the download page on arcnode.dev (requirements, file names, sizes).

Keep the bridge and the 2.x files in every release until nobody runs 2.x any more. Then remove
the `bridge` job, the zips, `RELEASES` and the release key together.

### macOS signing

The macOS build is not signed or notarized yet, so Gatekeeper asks for confirmation on the
first launch. Signing needs an Apple Developer account; Tauri reads the certificate and the
notarization account from `APPLE_*` environment variables in the build step.
