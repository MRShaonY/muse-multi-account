; Muse Multi custom NSIS script (v1.0.79).
; Root cause of the v1.0.78 update failure ("Failed to uninstall old
; application files. Please try running the installer again.: 2"):
; the old app (and a watchdog running "Muse Multi.exe" as Node) was
; still alive and locking the exe/DLLs when this installer tried to
; uninstall the old version. customInit runs before the old-version
; uninstall, so close every Muse Multi process first and wait until
; they are really gone (retry loop), only then let install proceed.
; This also fixes upgrading FROM v1.0.77, whose updater spawned the
; installer while the app was still running.
!macro museMultiCloseRunningApp
  Push $R8
  Push $R9
  StrCpy $R9 0
  museMultiCloseLoop:
    nsExec::ExecToLog 'taskkill /IM "Muse Multi.exe" /T /F'
    Pop $R8
    Sleep 1000
    ; find exits 0 while a Muse Multi.exe process still exists
    nsExec::ExecToLog 'cmd /C tasklist /FI "IMAGENAME eq Muse Multi.exe" /NH | find /I "Muse Multi.exe" >NUL'
    Pop $R8
    IntCmp $R8 0 museMultiStillRunning museMultiGone museMultiGone
    museMultiStillRunning:
      IntOp $R9 $R9 + 1
      IntCmp $R9 10 museMultiGone museMultiCloseLoop museMultiGone
    museMultiGone:
  Pop $R9
  Pop $R8
!macroend

!macro customInit
  !insertmacro museMultiCloseRunningApp
!macroend

!macro customUnInit
  !insertmacro museMultiCloseRunningApp
!macroend
