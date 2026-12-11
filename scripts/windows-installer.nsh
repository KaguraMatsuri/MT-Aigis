LangString desktopWindowsRequired 1033 "MT-Aigis requires Windows 10 22H2 (build 19045) or Windows 11."
LangString desktopWindowsRequired 2052 "MT-Aigis 需要 Windows 10 22H2（版本 19045）或 Windows 11。"
LangString desktopWindowsRequired 1028 "MT-Aigis 需要 Windows 10 22H2（組建 19045）或 Windows 11。"
LangString desktopWindowsRequired 1041 "MT-Aigis には Windows 10 22H2 (ビルド 19045) または Windows 11 が必要です。"

LangString desktopArchitectureRequired 1033 "Choose the MT-Aigis installer for your Windows processor architecture."
LangString desktopArchitectureRequired 2052 "请选择与 Windows 处理器架构对应的 MT-Aigis 安装包。"
LangString desktopArchitectureRequired 1028 "請選擇與 Windows 處理器架構對應的 MT-Aigis 安裝套件。"
LangString desktopArchitectureRequired 1041 "Windows のプロセッサアーキテクチャに対応する MT-Aigis インストーラーを選んでください。"

!macro customInit
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  ${If} $0 < 19045
    MessageBox MB_OK|MB_ICONSTOP "$(desktopWindowsRequired)" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  !ifdef APP_ARM64
    ${IfNot} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "$(desktopArchitectureRequired)" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  !else ifdef APP_64
    ${IfNot} ${IsNativeAMD64}
      MessageBox MB_OK|MB_ICONSTOP "$(desktopArchitectureRequired)" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  !endif
!macroend
