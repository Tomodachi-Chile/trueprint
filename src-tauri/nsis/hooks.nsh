!macro NSIS_HOOK_POSTINSTALL
  ; Register "Imprimir con TruePrint" in Windows right-click context menu for images, SVG, PDF, PSD
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint" "" "Imprimir con TruePrint"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint" "Icon" '"$INSTDIR\trueprint.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint\command" "" '"$INSTDIR\trueprint.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.svg\shell\TruePrint" "" "Imprimir con TruePrint"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.svg\shell\TruePrint" "Icon" '"$INSTDIR\trueprint.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.svg\shell\TruePrint\command" "" '"$INSTDIR\trueprint.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\TruePrint" "" "Imprimir con TruePrint"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\TruePrint" "Icon" '"$INSTDIR\trueprint.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\TruePrint\command" "" '"$INSTDIR\trueprint.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.psd\shell\TruePrint" "" "Imprimir con TruePrint"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.psd\shell\TruePrint" "Icon" '"$INSTDIR\trueprint.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.psd\shell\TruePrint\command" "" '"$INSTDIR\trueprint.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\TruePrint"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.svg\shell\TruePrint"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\TruePrint"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.psd\shell\TruePrint"
!macroend
