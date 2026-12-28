!macro NSIS_HOOK_POSTINSTALL
  ; Register "Imprimir con TruePrint" in Windows right-click context menu for all images (no admin needed)
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint" "" "Imprimir con TruePrint"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint" "Icon" '"$INSTDIR\trueprint.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint\command" "" '"$INSTDIR\trueprint.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Cleanly remove context menu entry on uninstall
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint"
!macroend
