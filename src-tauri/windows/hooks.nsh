; Included at the top of the NSIS installer script that Tauri generates.
; Its template sets no CompanyName in the installer's version info.
VIAddVersionKey "CompanyName" "Arcnode"

!macro NSIS_HOOK_PREINSTALL
  ; ArcJournal 2.x (Electron) was installed by Squirrel in %LOCALAPPDATA%\arcjournal.
  ; Tauri's per-user default, %LOCALAPPDATA%\ArcJournal, is that same folder
  ; (Windows paths ignore case, and so does == here), and removing the Squirrel
  ; install deletes it. Install with the other per-user programs instead.
  ${If} $INSTDIR == "$LOCALAPPDATA\${PRODUCTNAME}"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${PRODUCTNAME}"
    SetOutPath $INSTDIR
  ${EndIf}

  ; Remove the Electron build quietly, before this installer writes its own
  ; shortcuts and uninstall entry (Squirrel used the same names). Squirrel only
  ; removes its program folder, shortcuts and uninstall entry: journals live on
  ; the server, and backups in Documents and settings in %APPDATA% stay.
  ${If} ${FileExists} "$LOCALAPPDATA\arcjournal\Update.exe"
    DetailPrint "Removing ArcJournal 2 (Electron)"
    ExecWait '"$LOCALAPPDATA\arcjournal\Update.exe" --uninstall -s'
    ; Squirrel marks a finished uninstall with .dead, but leaves itself and
    ; every file that was still in use: 2.9 is closing while this runs.
    ${If} ${FileExists} "$LOCALAPPDATA\arcjournal\.dead"
      Push $0
      ${For} $0 1 20
        RMDir /r "$LOCALAPPDATA\arcjournal"
        ${IfNot} ${FileExists} "$LOCALAPPDATA\arcjournal\*.*"
          ${Break}
        ${EndIf}
        Sleep 500
      ${Next}
      Pop $0
      ClearErrors
    ${EndIf}
  ${EndIf}
  ; SetOutPath created the default folder before the switch; remove it if empty.
  RMDir "$LOCALAPPDATA\${PRODUCTNAME}"
!macroend
