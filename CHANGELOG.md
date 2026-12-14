# Changelog

## 3.0.0 (2026-12-14)

### Changed

- **ArcJournal is much lighter.** The app no longer brings its own copy of Chromium: it uses the
  web engine your system already has (WebView2 on Windows, WebKit on macOS and Linux). On Windows
  the download shrinks from 156 MB to about 3 MB, and the window opens much sooner: on a busy test
  computer in about a second, where 2.x took 14 seconds or more. Memory use stays about the same.
  Details are in [docs/performance.md](docs/performance.md).
- **Updating from 2.x.** On Windows the update takes two restarts, and you stay signed in with your
  journal unlocked as it was. On macOS and Linux, sign in and enter your passphrase once more: the
  new app cannot read the copy 2.x kept there. Your entries are on the server, so nothing is lost.
- **Windows:** the installer is now `ArcJournal_<version>_x64-setup.exe`. It installs for your user
  only and removes the 2.x program. Your backups and settings stay where they are.
- **macOS:** 12 Monterey or later is enough. Version 2.x needed macOS 13.
- **Linux:** you need Ubuntu 22.04, Debian 12 or a newer release, with WebKitGTK 4.1. Instead of the
  zip there is now an AppImage: one file that you make executable and run. After updating a `.deb` or
  `.rpm` install from 2.x, open ArcJournal from the menu once.
- An update is only installed when it carries ArcJournal's own signature, on every system.
- The journal, stats and admin pages load when you open them, and pictures and fonts are smaller,
  so the first screen appears sooner.

### Fixed

- Autosave works while you keep typing. It used to wait for 90 seconds without typing, and then
  closed the editor. It now saves every 90 seconds, only when something changed, and leaves you in
  the editor.
- Keyboard users can see where they are: every button, link and field shows a clear ring when it
  has focus, and the borders of text fields are easy to see.
- Confirmations and the passphrase windows work with the keyboard. Escape cancels, Tab stays inside
  the window, and focus returns to the button that opened it. Screen readers announce the window and
  its title. A new recovery key stays on screen when you press Escape, because it is shown only once.

### Server

- For people who run their own server: it accepts requests from the new app
  (`tauri://localhost` and `http://tauri.localhost`). Update the server before the app.

## 2.9.0 (2026-12-14)

Windows only. The last version of the old app, and the step between 2.x and 3.0.0. ArcJournal 2.x
installs it by itself, and it then brings you to 3.0.0.

### Changed

- The next update is the new, much smaller ArcJournal 3. Version 2.9.0 downloads its installer,
  checks that it really comes from ArcJournal, and starts it when you choose to restart. You stay
  signed in and your journal stays as it was.

### Fixed

- Confirmations and the passphrase windows work with the keyboard. Escape cancels, Tab stays inside
  the window, and focus returns to the button that opened it. Screen readers announce the window and
  its title. A new recovery key stays on screen when you press Escape, because it is shown only once.

## 2.2.0 (2026-12-11)

### Changed

- Things that open because you clicked now come out of what you clicked and go back into it
  when they close. The delete confirmation grows from the delete button, the share menu and the
  color menus in the editor unfold from their button, and the comments panel and the user panel
  in the admin area slide in from the right edge.
- Switching to another entry in the journal slides the new entry in from the list. Moving
  between pages in the sidebar, onboarding steps, unlock screens, admin tabs and account
  warnings also slides the new content in from the side you went.
- Messages in the bottom right corner slide in from the right edge and leave the same way.
- With reduced motion turned on in your system settings, all of this is a short fade and nothing
  moves.

## 2.1.1 (2026-11-27)

### Changed

- The calendar and the journal list open faster in months with many entries or pictures. The
  calendar now downloads only which days have entries, and the encryption screen downloads only
  entries from ArcJournal 1.x, instead of the whole journal.
- The mood pictures are 256 pixels instead of 2048. They look the same at their size, and the
  app is about 4 MB smaller.
- On Linux without a keychain, ArcJournal keeps your sign-in in memory instead of in a file, so
  you sign in again after you restart the app.

### Fixed

- An entry with many saved versions and large pictures could stop saving. ArcJournal now drops
  its oldest versions before the entry gets too large to store.
- Opening the app on two devices at the same moment for the first time no longer fails on one
  of them.

### Server

- Large requests are read only after sign-in, so anonymous requests can no longer fill the
  server's memory.
- One entry index covers sorting by newest first, and the two indexes it replaces are dropped.
- Railway installs only the server's dependencies.

## 2.1.0 (2026-10-30)

### Changed

- ArcJournal signs in with Arcnode only. The **Sign in with your ArcJournal 1.x password**
  option is gone, along with connecting an Arcnode account from a password sign-in. If you used
  1.x, sign in with Arcnode and choose **Bring your old journal**, on the welcome screen or in
  Settings, to move your old journal into your Arcnode account.
- Password sessions from 2.0.0 and 2.0.1 no longer work, and the app deletes a saved one when it
  starts. If you were signed in with your 1.x password, sign in with Arcnode.
- ArcJournal uses the normal window frame of your system: minimize, maximize and close on the
  right on Windows, the usual buttons on macOS and Linux. The custom title bar is gone.
- Pages use the width of a large window: Today, Stats, Settings, Account Standing and the admin
  panel are wider, Settings shows two columns, and small text is larger and easier to read.

### Fixed

- Errors from the app no longer start with "Error invoking remote method", and cancelling
  sign-in shows a short note instead of an error.

### Removed

- Password sign-in (`POST /auth/login` now answers `410` with `arcnode_only`; 1.x apps still get
  `426` and the download link) and `POST /user/link-arcnode`.

## 2.0.1

### Fixed

- ArcJournal 1.x apps now show "This version is no longer supported, download the latest version"
  instead of "Sign in failed" or "Your session expired".
- Deleting an entry also deletes its server-side safety copy, and a rejected migration no longer
  leaves one behind.
- Editing a 1.x entry before it was migrated keeps its saved versions.

### Security

- macOS and Linux updates are installed only when the release's checksums carry a valid
  signature from the ArcJournal release key built into the app, and each download is checked
  again right before it is installed.
- Electron fuses: no running as plain Node, no NODE_OPTIONS or inspect flags, and the app only
  loads from its own integrity-checked archive.
- Exact origin checks for navigation and IPC, a redirect guard and a permission check handler.
- Without an OS keychain, the sign-in token is kept in memory instead of written to disk.
- Sign-in checks that the response came from Arcnode, password sign-in takes the same time
  whether or not an account exists, and the editor no longer uses `innerHTML` to read entries.
- Updated editor dependencies, including a fix for a paste XSS in ProseMirror.

### Changed

- The packages no longer include a MongoDB binary used only by the tests, so they are smaller.
- The docs say plainly that 1.x entries keep a plaintext safety copy on the server for 90 days
  after they are encrypted, that macOS 13 is the minimum, and that the Windows installer is not
  code-signed.

## 2.0.0

A rebuild of ArcJournal around privacy and a proper desktop app.

### New

- **End-to-end encryption.** Entries, versions and attachments are encrypted on your computer
  with AES-256-GCM. Choose a passphrase and save a recovery key; the server stores what you write
  in 2.0 only as ciphertext. 1.x entries stay plaintext until you open them in 2.0, and the server
  keeps a plaintext safety copy of each for 90 days after it is encrypted.
- **Sign in with your Arcnode account**, in your browser, with passkeys and two-factor
  authentication. New accounts are made on arcnode.dev.
- **Your 1.x account keeps working**: sign in with your password and connect an Arcnode
  account when you are ready. The password stops working once you have connected.
- **Your 1.x journal is encrypted safely**: a full backup is saved on your computer first,
  every entry is checked after encrypting, and an interrupted migration picks up where it
  stopped.
- **macOS and Linux.** A universal macOS app (macOS 13 or later, Apple silicon and Intel) and `.deb`, `.rpm` and
  `.zip` packages for Linux, next to the Windows installer.
- **Automatic updates on every platform.** New versions download in the background and are
  checked against the release's checksums; restart to update. Linux packages install through
  the system password prompt.
- Keep the journal unlocked on a computer you trust, using the system keychain.
- Lock your journal from the sidebar; change your passphrase or recovery key in Settings.
- A proper macOS menu with copy, paste and zoom, and the native window buttons.
- The window remembers its size and position.

### Changed

- Stats are computed on your computer.
- The current streak no longer resets in the morning before you wrote today's entry.
- Fonts are part of the app instead of loaded from Google.
- Electron 45, Express 5, Vite 7.

### Security

- Suspended and terminated accounts can no longer use the journal API.
- A strict content security policy, a sandboxed interface without Node.js access, and an
  `app://` origin instead of `file://`.
- Development scripts that pointed at `localhost` are no longer in the released app.
- Admin search input is escaped, and the API is rate limited.
- Admins see account activity, never what you wrote.

### Removed

- Creating new accounts with an ArcJournal password, and signing in from 1.x apps.
- Unused AI helpers.

## 1.1.1

- Shows the app version in Settings.

## 1.1.0

- Admin panel, moderation, warnings and account standing.
