; NSIS installer hooks for Windows per-user / per-machine file association registration.
; Registered via tauri.conf.json -> bundle.windows.nsis.installerHooks
;
; Why custom hooks:
; Tauri's built-in `fileAssociations` only emits WiX MSI ProgIds and does NOT write
; RegisteredApplications / Capabilities / OpenWithProgids required for Windows 11
; Settings -> Default Apps and right-click "Open with". These hooks do it cleanly
; under SHCTX (HKCU for perUser install mode), and fully remove them on uninstall.

!macro LVP_REGISTER_ONE_EXT EXT
  ; Per-extension ProgId (e.g. LocalVideoPlayer.mp4), command receives single file path as "%1"
  WriteRegStr SHCTX "Software\Classes\LocalVideoPlayer.${EXT}" "" "${PRODUCTNAME} (${EXT})"
  WriteRegStr SHCTX "Software\Classes\LocalVideoPlayer.${EXT}\DefaultIcon" "" `"$INSTDIR\${MAINBINARYNAME}.exe",0`
  WriteRegStr SHCTX "Software\Classes\LocalVideoPlayer.${EXT}\shell\open\command" "" `"$INSTDIR\${MAINBINARYNAME}.exe" "%1"`

  ; Show this player in right-click "Open with" list without forcing default
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "LocalVideoPlayer.${EXT}" ""

  ; Windows Default Apps capability entry for this extension
  WriteRegStr SHCTX "Software\LocalVideoPlayer\Capabilities\FileAssociations" ".${EXT}" "LocalVideoPlayer.${EXT}"

  ; Applications\<exe>\SupportedTypes for legacy/default program queries
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".${EXT}" ""
!macroend

!macro LVP_UNREGISTER_ONE_EXT EXT
  DeleteRegKey SHCTX "Software\Classes\LocalVideoPlayer.${EXT}"
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "LocalVideoPlayer.${EXT}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Application registration under Classes\Applications\<exe>
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\DefaultIcon" "" `"$INSTDIR\${MAINBINARYNAME}.exe",0`
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" `"$INSTDIR\${MAINBINARYNAME}.exe" "%1"`

  ; RegisteredApplications -> Capabilities (lets Windows 11 Default Apps page list this player)
  WriteRegStr SHCTX "Software\LocalVideoPlayer\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\LocalVideoPlayer\Capabilities" "ApplicationDescription" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\RegisteredApplications" "LocalVideoPlayer" "Software\LocalVideoPlayer\Capabilities"

  !insertmacro LVP_REGISTER_ONE_EXT "mp4"
  !insertmacro LVP_REGISTER_ONE_EXT "m4v"
  !insertmacro LVP_REGISTER_ONE_EXT "webm"
  !insertmacro LVP_REGISTER_ONE_EXT "ogv"
  !insertmacro LVP_REGISTER_ONE_EXT "ogg"
  !insertmacro LVP_REGISTER_ONE_EXT "mov"
  !insertmacro LVP_REGISTER_ONE_EXT "mkv"
  !insertmacro LVP_REGISTER_ONE_EXT "avi"
  !insertmacro LVP_REGISTER_ONE_EXT "flv"
  !insertmacro LVP_REGISTER_ONE_EXT "wmv"
  !insertmacro LVP_REGISTER_ONE_EXT "ts"
  !insertmacro LVP_REGISTER_ONE_EXT "m2ts"
  !insertmacro LVP_REGISTER_ONE_EXT "mts"
  !insertmacro LVP_REGISTER_ONE_EXT "mpg"
  !insertmacro LVP_REGISTER_ONE_EXT "mpeg"
  !insertmacro LVP_REGISTER_ONE_EXT "3gp"
  !insertmacro LVP_REGISTER_ONE_EXT "3g2"
  !insertmacro LVP_REGISTER_ONE_EXT "vob"
  !insertmacro LVP_REGISTER_ONE_EXT "f4v"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro LVP_UNREGISTER_ONE_EXT "mp4"
  !insertmacro LVP_UNREGISTER_ONE_EXT "m4v"
  !insertmacro LVP_UNREGISTER_ONE_EXT "webm"
  !insertmacro LVP_UNREGISTER_ONE_EXT "ogv"
  !insertmacro LVP_UNREGISTER_ONE_EXT "ogg"
  !insertmacro LVP_UNREGISTER_ONE_EXT "mov"
  !insertmacro LVP_UNREGISTER_ONE_EXT "mkv"
  !insertmacro LVP_UNREGISTER_ONE_EXT "avi"
  !insertmacro LVP_UNREGISTER_ONE_EXT "flv"
  !insertmacro LVP_UNREGISTER_ONE_EXT "wmv"
  !insertmacro LVP_UNREGISTER_ONE_EXT "ts"
  !insertmacro LVP_UNREGISTER_ONE_EXT "m2ts"
  !insertmacro LVP_UNREGISTER_ONE_EXT "mts"
  !insertmacro LVP_UNREGISTER_ONE_EXT "mpg"
  !insertmacro LVP_UNREGISTER_ONE_EXT "mpeg"
  !insertmacro LVP_UNREGISTER_ONE_EXT "3gp"
  !insertmacro LVP_UNREGISTER_ONE_EXT "3g2"
  !insertmacro LVP_UNREGISTER_ONE_EXT "vob"
  !insertmacro LVP_UNREGISTER_ONE_EXT "f4v"

  DeleteRegKey SHCTX "Software\LocalVideoPlayer\Capabilities"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "LocalVideoPlayer"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
!macroend
