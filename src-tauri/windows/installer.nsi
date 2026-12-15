Target {{installer_target}}
Unicode {{unicode}}
ManifestDPIAware true
; Add in `dpiAwareness` `PerMonitorV2` to manifest for Windows 10 1607+ (note this should not affect lower versions since they should be able to ignore this and pick up `dpiAware` `true` set by `ManifestDPIAware true`)
; Currently undocumented on NSIS's website but is in the Docs folder of source tree, see
; https://github.com/kichik/nsis/blob/5fc0b87b819a9eec006df4967d08e522ddd651c9/Docs/src/attributes.but#L286-L300
; https://github.com/tauri-apps/tauri/pull/10106
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  ; Set the compression algorithm. We default to LZMA.
  SetCompressor /SOLID "{{compression}}"
!endif

; Keep above !include to stay ahead of any plugin command
; see https://github.com/tauri-apps/tauri/pull/15422#discussion_r3289239624
{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{else}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}
{{/if}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include WordFunc.nsh
!include "FileAssociation.nsh"
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!include "Win\RestartManager.nsh"
!include "StrFunc.nsh"
${StrCase}
${StrLoc}

; The tauri directory, i.e. the one holding `tauri.conf.json`. Defined here
; rather than with the other defines below because the installer hooks are
; included on the next line and a hook can only use what is already defined,
; and pointing at a file kept next to the config is what a hook needs it for:
;   !define MUI_UNICON "${TAURIDIR}\nsis\uninstall.ico"
{{#if tauri_dir}}
!define TAURIDIR "{{tauri_dir}}"
{{/if}}

{{#if installer_hooks}}
!include "{{installer_hooks}}"
{{/if}}

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define HOMEPAGE "{{homepage}}"
!define INSTALLMODE "{{install_mode}}"
!define LICENSE "{{license}}"
!define INSTALLERICON "{{installer_icon}}"
!define SIDEBARIMAGE "{{sidebar_image}}"
!define HEADERIMAGE "{{header_image}}"
!define UNINSTALLERICON "{{uninstaller_icon}}"
!define UNINSTALLERHEADERIMAGE "{{uninstaller_header_image}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define COPYRIGHT "{{copyright}}"
!define OUTFILE "{{out_file}}"
!define ARCH "{{arch}}"
!define ALLOWDOWNGRADES "{{allow_downgrades}}"
!define DISPLAYLANGUAGESELECTOR "{{display_language_selector}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define WINDOWSUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define UNINSTKEY "${WINDOWSUNINSTKEY}\${PRODUCTNAME}"
!define MANUKEY "Software\${MANUFACTURER}"
!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
!define UNINSTALLERSIGNCOMMAND "{{uninstaller_sign_cmd}}"
!define ESTIMATEDSIZE "{{estimated_size}}"
!define STARTMENUFOLDER "{{start_menu_folder}}"

# additional plugins
;
; Keep above the includes below, they use plugin commands
!addplugindir "${ADDITIONALPLUGINSPATH}"

; Command line flags, set to 1 when the flag was passed to the installer
Var PassiveMode    ; /P
Var UpdateMode     ; /UPDATE
Var NoShortcutMode ; /NS

; Start menu folder picked in the start menu page,
; also used by the uninstaller to find the shortcut to delete
Var AppStartMenuFolder

; Uninstall registry key of a previous WiX installation,
; empty when we are not migrating away from WiX
Var WixUninstallKey

; Install directory of a previous installation, read from the registry
Var PreviousInstallDir

; Main binary name of a previous installation, read from the registry.
; We used to use the product name as main binary name,
; so this is not necessarily `${MAINBINARYNAME}.exe`
Var OldMainBinaryName

; Install directory passed with `/D=`, empty if there is none.
; Kept because `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
Var CmdLineInstallDir

; Version of a previous installation, empty if there is none
Var ExistingVersion

; How ${VERSION} compares to the version of a previous installation,
; 0 if equal, 1 if we are upgrading and -1 if we are downgrading
Var VersionCompareResult

; Macros and variables only, with no instructions and no dependency on installer
; state, so that they stay safe to include from anywhere in a template
!include "console.nsh"
!include "context.nsh"
!include "dpi.nsh"
!include "process.nsh"
!include "shell.nsh"

; Functions built on top of the macros above
!include "shortcuts.nsh"

Name "${PRODUCTNAME}"
BrandingText "${COPYRIGHT}"
OutFile "${OUTFILE}"

; We don't actually use this value as default install path,
; it's just for nsis to append the product name folder in the directory selector
; https://nsis.sourceforge.io/Reference/InstallDir
!define PLACEHOLDER_INSTALL_DIR "placeholder\${PRODUCTNAME}"
InstallDir "${PLACEHOLDER_INSTALL_DIR}"

VIProductVersion "${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME}"
VIAddVersionKey "LegalCopyright" "${COPYRIGHT}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

; Uninstaller signing command
!if "${UNINSTALLERSIGNCOMMAND}" != ""
  !uninstfinalize '${UNINSTALLERSIGNCOMMAND}'
!endif

; Handle install mode, `perUser`, `perMachine` or `both`
!if "${INSTALLMODE}" == "perMachine"
  RequestExecutionLevel admin
!endif

!if "${INSTALLMODE}" == "currentUser"
  RequestExecutionLevel user
!endif

!if "${INSTALLMODE}" == "both"
  !define MULTIUSER_MUI
  !define MULTIUSER_INSTALLMODE_INSTDIR "${PRODUCTNAME}"
  !define MULTIUSER_INSTALLMODE_COMMANDLINE
  !if "${ARCH}" == "x64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !else if "${ARCH}" == "arm64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !endif
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_KEY "${UNINSTKEY}"
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_VALUENAME "CurrentUser"
  !define MULTIUSER_INSTALLMODEPAGE_SHOWUSERNAME
  !define MULTIUSER_INSTALLMODE_FUNCTION SetMultiUserInstallLocation
  !define MULTIUSER_EXECUTIONLEVEL Highest
  !include MultiUser.nsh
!endif

; Installer icon, unless an installer hook already defined one
!if "${INSTALLERICON}" != ""
  !ifndef MUI_ICON
    !define MUI_ICON "${INSTALLERICON}"
  !endif
!endif

; Installer sidebar image
!if "${SIDEBARIMAGE}" != ""
  !define MUI_WELCOMEFINISHPAGE_BITMAP "${SIDEBARIMAGE}"
!endif

; Enable header images for installer and uninstaller pages when either image is configured.
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!else if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!endif

; Installer header image
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_BITMAP "${HEADERIMAGE}"
!endif

; Uninstaller header image
!if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_UNBITMAP "${UNINSTALLERHEADERIMAGE}"
!endif

; Uninstaller icon, unless an installer hook already defined one
!if "${UNINSTALLERICON}" != ""
  !ifndef MUI_UNICON
    !define MUI_UNICON "${UNINSTALLERICON}"
  !endif
!endif

; Define registry key to store installer language
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "${MANUPRODUCTKEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"

; Installer pages, must be ordered as they appear
; 1. Welcome Page
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_WELCOME

; 2. License Page (if defined)
!if "${LICENSE}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MUI_PAGE_LICENSE "${LICENSE}"
!endif

; 3. Install mode (if it is set to `both`)
!if "${INSTALLMODE}" == "both"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MULTIUSER_PAGE_INSTALLMODE
!endif

; 4. Custom page to ask user if he wants to reinstall/uninstall
;    only if a previous installation was detected
!include "pages\reinstall.nsh"
Page custom PageReinstall PageLeaveReinstall

; 5. Choose install directory page
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_DIRECTORY

; 6. Start menu shortcut page
!if "${STARTMENUFOLDER}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !define MUI_STARTMENUPAGE_DEFAULTFOLDER "${STARTMENUFOLDER}"
!else
  !define MUI_PAGE_CUSTOMFUNCTION_PRE Skip
!endif
!insertmacro MUI_PAGE_STARTMENU Application $AppStartMenuFolder

; 6b. DocIt : choix des composants à installer (tout est coché par défaut)
!define MUI_COMPONENTSPAGE_SMALLDESC
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!insertmacro MUI_PAGE_COMPONENTS

; 7. Installation page
!insertmacro MUI_PAGE_INSTFILES

; 8. Finish page
;
; Don't auto jump to finish page after installation page,
; because the installation page has useful info that can be used debug any issues with the installer.
!define MUI_FINISHPAGE_NOAUTOCLOSE
; Use show readme button in the finish page as a button create a desktop shortcut
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(createDesktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateOrUpdateDesktopShortcut
; Show run app after installation.
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunMainBinary
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
; Allow hooks to `!undef` or redefine the finish page defines above
!ifmacrodef NSIS_HOOK_PREFINISHPAGE
  !insertmacro NSIS_HOOK_PREFINISHPAGE
!endif
!insertmacro MUI_PAGE_FINISH

Function RunMainBinary
  nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
FunctionEnd

; Uninstaller Pages
; 1. Confirm uninstall page
!include "pages\uninstall-confirm.nsh"
; DocIt : la case de suppression dit clairement ce qu'elle enlève, avec la place occupée.
Var DocitDataMB
Function un.DocitConfirmShow
  Call un.ConfirmShow
  StrCpy $DocitDataMB 0
  SetShellVarContext current
  ${If} ${FileExists} "$LOCALAPPDATA\${BUNDLEID}\*.*"
    ${GetSize} "$LOCALAPPDATA\${BUNDLEID}" "/S=0M" $R0 $R1 $R2
    IntOp $DocitDataMB $DocitDataMB + $R0
  ${EndIf}
  ${If} ${FileExists} "$APPDATA\${BUNDLEID}\*.*"
    ${GetSize} "$APPDATA\${BUNDLEID}" "/S=0M" $R0 $R1 $R2
    IntOp $DocitDataMB $DocitDataMB + $R0
  ${EndIf}
  ${If} $DocitDataMB >= 1024
    IntOp $R3 $DocitDataMB / 1024
    IntOp $R4 $DocitDataMB % 1024
    IntOp $R4 $R4 * 10
    IntOp $R4 $R4 / 1024
    StrCpy $R5 "$R3,$R4 $(DocitUnitGB)"
  ${Else}
    StrCpy $R5 "$DocitDataMB $(DocitUnitMB)"
  ${EndIf}
  ${ScaleToDpi} 420 $ConfirmPageDpi $R6
  ${ScaleToDpi} 25 $ConfirmPageDpi $R7
  System::Call "user32::SetWindowPos(p $DeleteAppDataCheckbox, p 0, i 0, i 0, i $R6, i $R7, i 0x16)"
  SendMessage $DeleteAppDataCheckbox ${WM_SETTEXT} 0 "STR:$(DocitDelData) ($R5)"
FunctionEnd
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.DocitConfirmShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.ConfirmLeave
!define MUI_PAGE_CUSTOMFUNCTION_PRE un.SkipIfPassive
!insertmacro MUI_UNPAGE_CONFIRM

; 2. Uninstalling Page
!insertmacro MUI_UNPAGE_INSTFILES

;Languages
; PageReinstall reads the misspelled `choowHowToInstall` as a fallback, and makensis warns
; about a language string that is read but never set, so default it to an empty string for
; every language. This runs before the language files are included, so a custom language
; file that only defines the old spelling overrides the default and the fallback shows its
; text. `0` as the language id means the language inserted right above.
; TODO: remove the `choowHowToInstall` fallback in a future major version
{{#each languages}}
!insertmacro MUI_LANGUAGE "{{this}}"
LangString choowHowToInstall 0 ""
{{/each}}
!insertmacro MUI_RESERVEFILE_LANGDLL
{{#each language_files}}
  !include "{{this}}"
{{/each}}

; Textes de DocIt (français et anglais : l'installateur suit la langue de Windows)
LangString DocitSecMainName ${LANG_FRENCH} "DocIt (application)"
LangString DocitSecMainName ${LANG_ENGLISH} "DocIt (app)"
LangString DocitSecVideoName ${LANG_FRENCH} "Outils vidéo et audio (environ 190 Mo)"
LangString DocitSecVideoName ${LANG_ENGLISH} "Video and audio tools (about 190 MB)"
LangString DocitVideoAlready ${LANG_FRENCH} "Outils vidéo déjà installés."
LangString DocitVideoAlready ${LANG_ENGLISH} "Video tools already installed."
LangString DocitVideoDl ${LANG_FRENCH} "Téléchargement de ffmpeg (environ 200 Mo, patience…)"
LangString DocitVideoDl ${LANG_ENGLISH} "Downloading ffmpeg (about 200 MB, this can take a while)"
LangString DocitVideoOk ${LANG_FRENCH} "Outils vidéo installés."
LangString DocitVideoOk ${LANG_ENGLISH} "Video tools installed."
LangString DocitVideoFail ${LANG_FRENCH} "Les outils vidéo n'ont pas pu être téléchargés : DocIt proposera de réessayer au premier usage."
LangString DocitVideoFail ${LANG_ENGLISH} "The video tools could not be downloaded. DocIt will offer to try again the first time you need them."
LangString DocitSecPdfName ${LANG_FRENCH} "Outils PDF avancés (environ 10 Mo)"
LangString DocitSecPdfName ${LANG_ENGLISH} "Advanced PDF tools (about 10 MB)"
LangString DocitPdfAlready ${LANG_FRENCH} "Outils PDF avancés déjà installés."
LangString DocitPdfAlready ${LANG_ENGLISH} "Advanced PDF tools already installed."
LangString DocitPdfDl ${LANG_FRENCH} "Téléchargement des outils PDF avancés (qpdf, 10 Mo)…"
LangString DocitPdfDl ${LANG_ENGLISH} "Downloading the advanced PDF tools (qpdf, 10 MB)"
LangString DocitPdfOk ${LANG_FRENCH} "Outils PDF avancés installés."
LangString DocitPdfOk ${LANG_ENGLISH} "Advanced PDF tools installed."
LangString DocitPdfFail ${LANG_FRENCH} "Les outils PDF avancés n'ont pas pu être téléchargés : DocIt proposera de réessayer au premier usage."
LangString DocitPdfFail ${LANG_ENGLISH} "The advanced PDF tools could not be downloaded. DocIt will offer to try again the first time you need them."
LangString DocitSecImageName ${LANG_FRENCH} "IA d'images (environ 430 Mo)"
LangString DocitSecImageName ${LANG_ENGLISH} "Image AI (about 430 MB)"
LangString DocitImageLater ${LANG_FRENCH} "L'IA d'images sera installée au premier lancement de DocIt."
LangString DocitImageLater ${LANG_ENGLISH} "The image AI will be installed when DocIt first starts."
LangString DocitSecSubsName ${LANG_FRENCH} "IA de sous-titres (environ 500 Mo)"
LangString DocitSecSubsName ${LANG_ENGLISH} "Subtitle AI (about 500 MB)"
LangString DocitSubsLater ${LANG_FRENCH} "L'IA de sous-titres sera installée au premier lancement de DocIt."
LangString DocitSubsLater ${LANG_ENGLISH} "The subtitle AI will be installed when DocIt first starts."
LangString DocitSecTextName ${LANG_FRENCH} "IA de texte (environ 2,6 Go)"
LangString DocitSecTextName ${LANG_ENGLISH} "Text AI (about 2.6 GB)"
LangString DocitTextLater ${LANG_FRENCH} "L'IA de texte sera installée au premier lancement de DocIt."
LangString DocitTextLater ${LANG_ENGLISH} "The text AI will be installed when DocIt first starts."
LangString DocitSecFontsName ${LANG_FRENCH} "Polices pour les éditeurs (environ 3 Mo)"
LangString DocitSecFontsName ${LANG_ENGLISH} "Fonts for the editors (about 3 MB)"
LangString DocitSecMenuName ${LANG_FRENCH} "Menu clic droit « Ouvrir avec DocIt »"
LangString DocitSecMenuName ${LANG_ENGLISH} "$\"Open with DocIt$\" right-click menu"
LangString DocitOpenWith ${LANG_FRENCH} "Ouvrir avec DocIt"
LangString DocitOpenWith ${LANG_ENGLISH} "Open with DocIt"
LangString DocitMenuOk ${LANG_FRENCH} "Menu clic droit ajouté."
LangString DocitMenuOk ${LANG_ENGLISH} "Right-click menu added."
LangString DocitDescMain ${LANG_FRENCH} "L'application DocIt avec tous les outils PDF, images, conversions et utilitaires. Obligatoire."
LangString DocitDescMain ${LANG_ENGLISH} "The DocIt app with all PDF, image, conversion and utility tools. Required."
LangString DocitDescVideo ${LANG_FRENCH} "ffmpeg : conversion, compression, découpe et réparation de vidéos et de sons."
LangString DocitDescVideo ${LANG_ENGLISH} "ffmpeg: converting, compressing, trimming and repairing video and audio."
LangString DocitDescMenu ${LANG_FRENCH} "Fais un clic droit sur n'importe quel fichier dans l'explorateur Windows, puis « Ouvrir avec DocIt » : DocIt te montre tout ce que tu peux en faire."
LangString DocitDescMenu ${LANG_ENGLISH} "Right-click any file in Windows Explorer, then $\"Open with DocIt$\" to see everything you can do with it."
LangString DocitDescPdf ${LANG_FRENCH} "qpdf : protéger un PDF par mot de passe, le déverrouiller, et mieux réparer les PDF abîmés."
LangString DocitDescPdf ${LANG_ENGLISH} "qpdf: add or remove a PDF password and repair damaged PDFs more reliably."
LangString DocitDescImage ${LANG_FRENCH} "Supprimer l'arrière-plan, gomme magique, agrandir une image, détourage dans l'éditeur d'images. Facultatif : téléchargeable plus tard."
LangString DocitDescImage ${LANG_ENGLISH} "Background removal, magic eraser, image upscaling and cutouts in the image editor. Optional, can be downloaded later."
LangString DocitDescSubs ${LANG_FRENCH} "Sous-titres automatiques de l'éditeur vidéo et transcription d'un audio en texte. Facultatif : téléchargeable plus tard."
LangString DocitDescSubs ${LANG_ENGLISH} "Automatic subtitles in the video editor and audio-to-text transcription. Optional, can be downloaded later."
LangString DocitDescText ${LANG_FRENCH} "Résumer, traduire et discuter avec un document sans Internet. Lourd et lent sur un petit PC. Facultatif."
LangString DocitDescText ${LANG_ENGLISH} "Summarize, translate and chat with a document without Internet. Heavy and slow on a small PC. Optional."
LangString DocitDescFonts ${LANG_FRENCH} "Une quinzaine de polices libres (titres, manuscrites) pour l'éditeur vidéo, l'éditeur d'images et les miniatures."
LangString DocitDescFonts ${LANG_ENGLISH} "About fifteen free fonts (titles, handwriting) for the video editor, image editor and thumbnails."
LangString DocitDelData ${LANG_FRENCH} "Supprimer aussi les IA, les outils téléchargés et mes réglages"
LangString DocitDelData ${LANG_ENGLISH} "Also delete the AIs, downloaded tools and my settings"
LangString DocitUnitGB ${LANG_FRENCH} "Go"
LangString DocitUnitGB ${LANG_ENGLISH} "GB"
LangString DocitUnitMB ${LANG_FRENCH} "Mo"
LangString DocitUnitMB ${LANG_ENGLISH} "MB"

Function .onInit
  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/NS" $NoShortcutMode
  ${IfNot} ${Errors}
    StrCpy $NoShortcutMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  !if "${DISPLAYLANGUAGESELECTOR}" == "true"
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro SetContext

  ${If} $INSTDIR != "${PLACEHOLDER_INSTALL_DIR}"
    ; Remember the install dir passed with `/D=`,
    ; `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
    StrCpy $CmdLineInstallDir $INSTDIR
  ${Else}
    ; Set default install location
    !if "${INSTALLMODE}" == "perMachine"
      ${If} ${RunningX64}
        !if "${ARCH}" == "x64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else if "${ARCH}" == "arm64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else
          StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
        !endif
      ${Else}
        StrCpy $INSTDIR "$PROGRAMFILES\${PRODUCTNAME}"
      ${EndIf}
    !else if "${INSTALLMODE}" == "currentUser"
      StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
    !endif

    Call RestorePreviousInstallLocation
  ${EndIf}


  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_INIT
  !endif

  ; Abort downgrades if they are disabled, in the modes that skip the reinstall page choice:
  ; silent, passive and update
  !if "${ALLOWDOWNGRADES}" == "false"
  ${If} ${Silent}
  ${OrIf} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    ; Compare with the same installation the reinstall page would: a WiX one first
    Call FindWixInstall
    ${If} $WixSearchResult != ""
      ReadRegStr $ExistingVersion HKLM "$WixSearchResult" "DisplayVersion"
    ${Else}
      ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${EndIf}
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    ; If downgrading
    ${If} $VersionCompareResult = -1
      ${If} ${Silent}
        !insertmacro WriteErrorToConsole "$(silentDowngrades)"
      ${Else}
        MessageBox MB_ICONSTOP "$(silentDowngrades)"
      ${EndIf}
      Abort
    ${EndIf}
  ${EndIf}
  !endif
FunctionEnd

; Sections run in the order they are declared,
; so this has to stay above `Section Install`
!include "webview2.nsh"

; Size of the installation in KB and the amount of files and directories
; it contains, only the size is used but `${GetSize}` needs all three
Var InstalledSize
Var InstalledFileCount
Var InstalledDirCount

Section "!$(DocitSecMainName)" SecMain
  SectionIn RO
  SetOutPath $INSTDIR

  !ifmacrodef NSIS_HOOK_PREINSTALL
    !insertmacro NSIS_HOOK_PREINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Copy main executable
  File "${MAINBINARYSRCPATH}"

  ; Copy resources
  {{#each resources_dirs}}
    CreateDirectory "$INSTDIR\\{{this}}"
  {{/each}}
  {{#each resources}}
    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"
  {{/each}}

  ; Copy external binaries
  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  ; Create file associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
       !insertmacro APP_ASSOCIATE "{{ext}}" "{{or association.name ext}}" "{{association-description association.description ext}}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0" "Open with ${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
    {{/each}}
  {{/each}}

  ; Register deep links
  {{#each deep_link_protocols as |protocol| ~}}
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "URL Protocol" ""
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "" "URL:${BUNDLEID} protocol"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  {{/each}}

  ; Create uninstaller
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; Save $INSTDIR in registry for future installations
  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR

  !if "${INSTALLMODE}" == "both"
    ; Save install mode to be selected by default for the next installation such as updating
    ; or when uninstalling
    WriteRegStr SHCTX "${UNINSTKEY}" $MultiUser.InstallMode 1
  !endif

  ; Remove old main binary if it doesn't match new main binary name
  ReadRegStr $OldMainBinaryName SHCTX "${UNINSTKEY}" "MainBinaryName"
  ${If} $OldMainBinaryName != ""
  ${AndIf} $OldMainBinaryName != "${MAINBINARYNAME}.exe"
    Delete "$INSTDIR\$OldMainBinaryName"
  ${EndIf}

  ; Save current MAINBINARYNAME for future updates
  WriteRegStr SHCTX "${UNINSTKEY}" "MainBinaryName" "${MAINBINARYNAME}.exe"

  ; Registry information for add/remove programs
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" "1"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" "1"

  ${GetSize} "$INSTDIR" "/M=uninstall.exe /S=0K /G=0" $InstalledSize $InstalledFileCount $InstalledDirCount
  IntOp $InstalledSize $InstalledSize + ${ESTIMATEDSIZE}
  IntFmt $InstalledSize "0x%08X" $InstalledSize
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" "$InstalledSize"

  !if "${HOMEPAGE}" != ""
    WriteRegStr SHCTX "${UNINSTKEY}" "URLInfoAbout" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "URLUpdateInfo" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "HelpLink" "${HOMEPAGE}"
  !endif

  ; Create start menu shortcut
  !insertmacro MUI_STARTMENU_WRITE_BEGIN Application
    Call CreateOrUpdateStartMenuShortcut
  !insertmacro MUI_STARTMENU_WRITE_END

  ; Create desktop shortcut for silent and passive installers
  ; because finish page will be skipped
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTINSTALL
    !insertmacro NSIS_HOOK_POSTINSTALL
  !endif

  ; Auto close this page for passive mode
  ${If} $PassiveMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

; ---------------------------------------------------------------------
; DocIt : composants supplémentaires, téléchargés pendant l'installation.
; Le téléchargement est fait par un petit script PowerShell écrit dans le
; dossier temporaire (les commandes NSIS sont limitées à 1024 caractères).
; En cas d'échec, DocIt proposera de les installer au premier usage.
; ---------------------------------------------------------------------
Var DocitScriptReady
Function DocitWriteScript
  ${If} $DocitScriptReady == "1"
    Return
  ${EndIf}
  InitPluginsDir
  FileOpen $9 "$PLUGINSDIR\docit-components.ps1" w
  FileWrite $9 `param([string]$$Mode, [string]$$Dir)$\r$\n`
  FileWrite $9 `$$ErrorActionPreference = 'Stop'$\r$\n`
  FileWrite $9 `$$ProgressPreference = 'SilentlyContinue'$\r$\n`
  FileWrite $9 `[Net.ServicePointManager]::SecurityProtocol = 'Tls12'$\r$\n`
  FileWrite $9 `Add-Type -AssemblyName System.Net.Http$\r$\n`
  FileWrite $9 `function Get-File($$u, $$o) {$\r$\n`
  FileWrite $9 `  $$c = New-Object Net.Http.HttpClient$\r$\n`
  FileWrite $9 `  $$c.Timeout = [TimeSpan]::FromMinutes(5)$\r$\n`
  FileWrite $9 `  $$c.DefaultRequestHeaders.Add('User-Agent', 'DocIt')$\r$\n`
  FileWrite $9 `  $$r = $$c.GetAsync($$u, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).Result$\r$\n`
  FileWrite $9 `  [void]$$r.EnsureSuccessStatusCode()$\r$\n`
  FileWrite $9 `  $$t = $$r.Content.Headers.ContentLength$\r$\n`
  FileWrite $9 `  $$s = $$r.Content.ReadAsStreamAsync().Result$\r$\n`
  FileWrite $9 `  $$f = [IO.File]::Create($$o + '.part')$\r$\n`
  FileWrite $9 `  $$b = New-Object byte[] 262144$\r$\n`
  FileWrite $9 `  $$n = 0; $$p = -10$\r$\n`
  FileWrite $9 `  while (($$k = $$s.Read($$b, 0, $$b.Length)) -gt 0) {$\r$\n`
  FileWrite $9 `    $$f.Write($$b, 0, $$k); $$n += $$k$\r$\n`
  FileWrite $9 `    if ($$t) { $$q = [math]::Floor($$n * 100 / $$t); if ($$q -ge $$p + 10) { $$p = $$q; Write-Output ('   ' + $$q + ' %   (' + [math]::Round($$n / 1MB) + ' / ' + [math]::Round($$t / 1MB) + ' Mo)') } }$\r$\n`
  FileWrite $9 `  }$\r$\n`
  FileWrite $9 `  $$f.Close(); $$s.Close(); $$c.Dispose()$\r$\n`
  FileWrite $9 `  if ($$t -and $$n -lt $$t) { Remove-Item ($$o + '.part') -Force; throw 'Telechargement incomplet' }$\r$\n`
  FileWrite $9 `  Move-Item -Force ($$o + '.part') $$o$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `New-Item -ItemType Directory -Force -Path $$Dir | Out-Null$\r$\n`
  FileWrite $9 `if ($$Mode -eq 'ffmpeg') {$\r$\n`
  FileWrite $9 `  $$z = Join-Path $$env:TEMP 'docit-ffmpeg.zip'; $$x = Join-Path $$env:TEMP 'docit-ffmpeg'$\r$\n`
  FileWrite $9 `  Get-File 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' $$z$\r$\n`
  FileWrite $9 `  Write-Output '   Decompression...'$\r$\n`
  FileWrite $9 `  if (Test-Path $$x) { Remove-Item $$x -Recurse -Force }$\r$\n`
  FileWrite $9 `  New-Item -ItemType Directory -Force -Path $$x | Out-Null$\r$\n`
  FileWrite $9 `  tar -xf $$z -C $$x$\r$\n`
  FileWrite $9 `  if ($$LASTEXITCODE -ne 0) { Expand-Archive -Force $$z $$x }$\r$\n`
  FileWrite $9 `  Get-ChildItem $$x -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $$Dir -Force$\r$\n`
  FileWrite $9 `  Remove-Item $$z, $$x -Recurse -Force$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `if ($$Mode -eq 'qpdf') {$\r$\n`
  FileWrite $9 `  $$r = Invoke-RestMethod -UseBasicParsing -TimeoutSec 60 -Uri 'https://api.github.com/repos/qpdf/qpdf/releases/latest' -Headers @{ 'User-Agent' = 'DocIt' }$\r$\n`
  FileWrite $9 `  $$a = $$r.assets | Where-Object { $$_.name -like '*msvc64.zip' } | Select-Object -First 1$\r$\n`
  FileWrite $9 `  $$z = Join-Path $$env:TEMP 'docit-qpdf.zip'; $$x = Join-Path $$env:TEMP 'docit-qpdf'$\r$\n`
  FileWrite $9 `  Get-File $$a.browser_download_url $$z$\r$\n`
  FileWrite $9 `  if (Test-Path $$x) { Remove-Item $$x -Recurse -Force }$\r$\n`
  FileWrite $9 `  Expand-Archive -Force $$z $$x$\r$\n`
  FileWrite $9 `  Get-ChildItem $$x -Recurse -File | Where-Object { $$_.Directory.Name -eq 'bin' } | Copy-Item -Destination $$Dir -Force$\r$\n`
  FileWrite $9 `  Remove-Item $$z, $$x -Recurse -Force$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `Write-Output '   OK'$\r$\n`
  FileClose $9
  StrCpy $DocitScriptReady "1"
FunctionEnd

!macro DocitRun MODE DIR
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File "$PLUGINSDIR\docit-components.ps1" -Mode ${MODE} -Dir "${DIR}"`
  Pop $0
!macroend

Section "$(DocitSecVideoName)" SecVideo
  SetDetailsView show
  StrCpy $R9 "$LOCALAPPDATA\${BUNDLEID}\bin"
  ${If} ${FileExists} "$R9\ffmpeg.exe"
  ${AndIf} ${FileExists} "$R9\ffprobe.exe"
    DetailPrint "$(DocitVideoAlready)"
    Return
  ${EndIf}
  Call DocitWriteScript
  DetailPrint "$(DocitVideoDl)"
  !insertmacro DocitRun "ffmpeg" "$R9"
  ${If} $0 == 0
    DetailPrint "$(DocitVideoOk)"
  ${Else}
    DetailPrint "$(DocitVideoFail)"
  ${EndIf}
SectionEnd

Section "$(DocitSecPdfName)" SecPdf
  SetDetailsView show
  StrCpy $R9 "$LOCALAPPDATA\${BUNDLEID}\bin\qpdf"
  ${If} ${FileExists} "$R9\qpdf.exe"
    DetailPrint "$(DocitPdfAlready)"
    Return
  ${EndIf}
  Call DocitWriteScript
  DetailPrint "$(DocitPdfDl)"
  !insertmacro DocitRun "qpdf" "$R9"
  ${If} $0 == 0
    DetailPrint "$(DocitPdfOk)"
  ${Else}
    DetailPrint "$(DocitPdfFail)"
  ${EndIf}
SectionEnd

; Packs lourds : décochés par défaut. DocIt les installe tout seul au premier lancement
; (ils restent aussi téléchargeables plus tard, au premier usage).
!macro DocitPending PACK
  SetShellVarContext current
  CreateDirectory "$LOCALAPPDATA\${BUNDLEID}"
  FileOpen $9 "$LOCALAPPDATA\${BUNDLEID}\pending-packs.txt" a
  FileSeek $9 0 END
  FileWrite $9 "${PACK}$\r$\n"
  FileClose $9
!macroend
Section /o "$(DocitSecImageName)" SecPackImage
  !insertmacro DocitPending "image"
  DetailPrint "$(DocitImageLater)"
SectionEnd
Section /o "$(DocitSecSubsName)" SecPackSubs
  !insertmacro DocitPending "subtitles"
  DetailPrint "$(DocitSubsLater)"
SectionEnd
Section /o "$(DocitSecTextName)" SecPackText
  !insertmacro DocitPending "text"
  DetailPrint "$(DocitTextLater)"
SectionEnd
Section /o "$(DocitSecFontsName)" SecPackFonts
  !insertmacro DocitPending "fonts"
SectionEnd

Section "$(DocitSecMenuName)" SecMenu
  ; Ajoute « Ouvrir avec DocIt » au clic droit sur un fichier dans l'explorateur Windows
  WriteRegStr HKCU "Software\Classes\*\shell\DocIt" "" "$(DocitOpenWith)"
  WriteRegStr HKCU "Software\Classes\*\shell\DocIt" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr HKCU "Software\Classes\*\shell\DocIt\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  DetailPrint "$(DocitMenuOk)"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "$(DocitDescMain)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecVideo} "$(DocitDescVideo)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMenu} "$(DocitDescMenu)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPdf} "$(DocitDescPdf)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPackImage} "$(DocitDescImage)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPackSubs} "$(DocitDescSubs)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPackText} "$(DocitDescText)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPackFonts} "$(DocitDescFonts)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; Arguments passed with the `/ARGS` flag,
; forwarded to the app when it is started by the installer
Var LaunchArgs

Function .onInstSuccess
  ; Check for `/R` flag only in silent and passive installers because
  ; GUI installer has a toggle for the user to (re)start the app
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    ${GetOptions} $CMDLINE "/R" $LaunchArgs
    ${IfNot} ${Errors}
      ${GetOptions} $CMDLINE "/ARGS" $LaunchArgs
      nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" "$LaunchArgs"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetContext

  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_UNINIT
  !endif

  !insertmacro MUI_UNGETLANGUAGE

  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  ; Delete app data without user interaction (e.g. in silent or passive mode),
  ; also pre-checks the `Delete app data` check box in interactive mode
  ${GetOptions} $CMDLINE "/DELETEAPPDATA" $DeleteAppDataCheckboxState
  ${IfNot} ${Errors}
    StrCpy $DeleteAppDataCheckboxState 1
  ${EndIf}
FunctionEnd

{{#if deep_link_protocols}}
; Command a deep link protocol is registered to open,
; used to check whether the protocol belongs to this app
Var DeepLinkCommand
{{/if}}

Section Uninstall

  !ifmacrodef NSIS_HOOK_PREUNINSTALL
    !insertmacro NSIS_HOOK_PREUNINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Delete the app directory and its content from disk
  ; Copy main executable
  Delete "$INSTDIR\${MAINBINARYNAME}.exe"

  ; Delete resources
  {{#each resources}}
    Delete "$INSTDIR\\{{this.[1]}}"
  {{/each}}

  ; Delete external binaries
  {{#each binaries}}
    Delete "$INSTDIR\\{{this}}"
  {{/each}}

  ; Delete app associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      !insertmacro APP_UNASSOCIATE "{{ext}}" "{{or association.name ext}}"
    {{/each}}
  {{/each}}

  ; Supprime le menu clic droit « Ouvrir avec DocIt »
  DeleteRegKey HKCU "Software\Classes\*\shell\DocIt"

  ; Delete deep links
  {{#each deep_link_protocols as |protocol| ~}}
    ReadRegStr $DeepLinkCommand SHCTX "Software\Classes\\{{protocol}}\shell\open\command" ""
    ${If} $DeepLinkCommand == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
      DeleteRegKey SHCTX "Software\Classes\\{{protocol}}"
    ${EndIf}
  {{/each}}


  ; Delete uninstaller
  Delete "$INSTDIR\uninstall.exe"

  {{#each resources_ancestors}}
  RMDir /REBOOTOK "$INSTDIR\\{{this}}"
  {{/each}}
  RMDir "$INSTDIR"

  ; Remove shortcuts if not updating
  ${If} $UpdateMode <> 1
    !insertmacro DeleteAppUserModelId

    ; Remove start menu shortcut
    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    !insertmacro IsShortcutTarget "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    ${EndIf}
    !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}

    ; Remove desktop shortcuts
    !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
      Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  ; Remove registry information for add/remove programs
  !if "${INSTALLMODE}" == "both"
    DeleteRegKey SHCTX "${UNINSTKEY}"
  !else if "${INSTALLMODE}" == "perMachine"
    DeleteRegKey HKLM "${UNINSTKEY}"
  !else
    DeleteRegKey HKCU "${UNINSTKEY}"
  !endif

  ; Removes the Autostart entry for ${PRODUCTNAME} from the HKCU Run key if it exists.
  ; This ensures the program does not launch automatically after uninstallation if it exists.
  ; If it doesn't exist, it does nothing.
  ; We do this when not updating (to preserve the registry value on updates)
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${EndIf}

  ; Delete app data if the checkbox is selected
  ; and if not updating
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; Clear the install location $INSTDIR from registry
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"

    ; Clear the install language from registry
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    DeleteRegKey /ifempty HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"

    SetShellVarContext current
    RmDir /r "$APPDATA\${BUNDLEID}"
    RmDir /r "$LOCALAPPDATA\${BUNDLEID}"
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTUNINSTALL
    !insertmacro NSIS_HOOK_POSTUNINSTALL
  !endif

  ; Auto close if passive mode or updating
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

!if "${INSTALLMODE}" == "both"
Function SetMultiUserInstallLocation
  ; MultiUser defaults to the installer's Program Files folder. Use the app's
  ; architecture when a native x64 installer contains a 32-bit application.
  !if "${ARCH}" == "x86"
    ${If} $MultiUser.InstallMode == "AllUsers"
      StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
    ${EndIf}
  !endif

  Call RestorePreviousInstallLocation
FunctionEnd
!endif

Function RestorePreviousInstallLocation
  ; Install dir passed with `/D=` takes precedence
  ${If} $CmdLineInstallDir != ""
    StrCpy $INSTDIR $CmdLineInstallDir
    Return
  ${EndIf}

  ReadRegStr $PreviousInstallDir SHCTX "${MANUPRODUCTKEY}" ""
  StrCmp $PreviousInstallDir "" +2 0
    StrCpy $INSTDIR $PreviousInstallDir
FunctionEnd

Function Skip
  Abort
FunctionEnd

Function SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
Function un.SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
