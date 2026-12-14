# Desktop performance

The next ArcJournal release replaces the Electron shell of 2.x with Tauri 2. The interface is the same
React app; on Windows it now runs in the WebView2 that ships with Windows instead of a bundled
Chromium. This page records what that changed, measured the same way before and after.

## Method

- **Machine:** Intel Core Ultra 5 225F, 31.6 GB RAM, Windows 11 Pro 10.0.26300, WebView2
  158.0.4370.61. Other programs were running and were not controlled, so compare the
  order of magnitude, not single milliseconds.
- **Builds:** before = Electron 45, ArcJournal 2.1.1 (`electron-forge package` / `make`).
  After = Tauri 2, release profile (`opt-level = "s"`, LTO, one codegen unit, stripped),
  `npx tauri build --bundles nsis`. Same front end apart from the changes listed below.
- **Dates:** launch and memory in the night of 11 to 12 December 2026, with an older Tauri build on a
  busy computer. They were not measured again on the final code. Sizes are from 13 December, from the
  code that also has the 2.2.0 animations, the keyboard fix for dialogs and the import of the 2.x
  sign-in.
- **Script:** [`tools/measure-desktop.ps1`](../tools/measure-desktop.ps1), 5 runs per build.
  Each run starts the app cold (no copy running), times `Start-Process` until the app has a
  visible main window, waits 30 seconds, then sums "Working Set - Private" over the app process
  and every process it started (Electron's renderer, GPU and utility processes; Tauri's
  WebView2 processes). Both builds only show their window once the page has painted, so
  "window visible" is the first paint of the sign-in screen, not an empty frame.
- Electron ran with `--user-data-dir` in `%TEMP%`, so it started signed out like Tauri.
- Sizes are bytes on disk. "Unpacked" is the installed program folder.

```powershell
./tools/measure-desktop.ps1 -Exe out\ArcJournal-win32-x64\arcjournal.exe -ExtraArgs "--user-data-dir=$env:TEMP\aj-measure-electron"
./tools/measure-desktop.ps1 -Exe src-tauri\target\release\arcjournal.exe
```

## Results (Windows x64)

| | Electron 2.1.1 | Tauri | Budget |
| --- | --- | --- | --- |
| Installer | 156,105,216 B (148.9 MiB, Squirrel `Setup.exe`) | 3,266,695 B (3.1 MiB, NSIS) | < 10 MB: met |
| Installed program | 375,969,361 B (358.6 MiB) | 10,256,896 B (9.8 MiB, one `.exe`) | |
| Cold launch to first paint, median (older Tauri build) | 23,906 ms | 627 ms | < 1 s: met |
| Idle private memory, whole process tree, median (older Tauri build) | 82.3 MB (4 processes) | 80.6 MB (7 processes) | < 120 MB: met |
| JavaScript loaded at start | 729,432 B (one bundle) | 345,857 B (+ 2,143 B bridge) | |
| JavaScript in total | 729,432 B | 742,552 B, split into 9 files | |
| Images shipped | 602,824 B (PNG) | 84,028 B (WebP) | |
| Display font (Syne) | 284,704 B (5 weights, woff and woff2) | 60,532 B (one variable font) | |
| `client/dist` | 1,749,519 B | 1,015,507 B | |

Samples:

- Electron launch (ms): 47,339; 23,906; 29,777; 13,825; 18,467. Idle tree: 80.9 to 85.5 MB.
  The installed 2.1.1 from arcnode.dev took 17.7 s and 23.6 s on the same machine, so the slow
  start is not an artifact of the unpacked build. Most of it is spent before the window is
  shown; the synchronous keychain check in the preload (`safeStorage`) is the likely cause.
- Tauri launch (ms): 976; 556; 627; 244; 1,253. Idle tree: 78.4 to 83.9 MB.
  An earlier series (1,634; 307; 656; 389; 542 ms, 78.5 to 97.4 MB) does not count, because someone
  signed in through the test window during run 2. After that the Tauri app had a saved session, so
  the series above shows its "You're offline" card (the API did not accept the new app yet) where
  Electron showed the sign-in card. Both cards are about the same size of page.

### Reading the numbers

- **Size and start-up** are where the change pays off: the download is 48 times smaller and the
  window appears in about 0.6 seconds (0.2 to 1.3) instead of 14 to 47 seconds.
- **Memory is about the same.** WebView2 is still Chromium, with its own browser, GPU and
  renderer processes; it is just not shipped inside the app. Its shared runtime pages are not
  counted as private, which favours neither build much. The 120 MB budget holds, but do not
  expect a memory win from this port.
- macOS and Linux were not measured here. There the app uses the system WebKit.

## What changed in the front end

- Journal, Arc Wrapped and the admin panel load when first opened (`React.lazy`), so the editor
  (TipTap) is no longer part of the start-up bundle.
- The mood, birthday and comment images are WebP at the size they are shown (192, 128 and
  64 px); unused copies (4.3 MB of 2048 px PNGs in `src/assets`, `icon.png`, a duplicate logo,
  READMEs) are no longer in the repository or the build.
- Syne is one variable font file per script instead of 30 static files.
- Autosave runs every 90 seconds while you write (it used to wait until you stopped typing for
  90 seconds), skips saving when nothing changed, keeps you in the editor, and only reloads the
  calendar when a day gets its first entry.
