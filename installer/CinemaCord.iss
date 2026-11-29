; CinemaCord Windows Installer (Inno Setup 6)
; Non-Destructive Add-on Installer for Vencord & Equicord (GPL-3.0)

#define MyAppName "CinemaCord"
#ifndef MyAppVersion
  #define MyAppVersion "0.1.1"
#endif
#define MyAppPublisher "SavinCord"
#define MyAppURL "https://github.com/MVP-Savyn/CinemaCord"

[Setup]
AppId={{9F24B1D0-4E81-4A73-A1C9-63F01A28B442}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
DefaultDirName={localappdata}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
OutputDir=..\release-out
OutputBaseFilename=CinemaCord-Installer
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile=assets\cinemacord.ico
UninstallDisplayIcon={app}\cinemacord.ico
CloseApplications=no
RestartIfNeededByRun=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
spanish.WelcomeLabel1=Bienvenido al instalador de CinemaCord {#MyAppVersion}
spanish.WelcomeLabel2=Modo Cine integrado en llamadas de voz de Discord impulsado por Stremio, pipeline HLS/fMP4 multilingüe compartido y P2P WebRTC.%n%nEste instalador añade CinemaCord de forma no destructiva sobre tu Vencord o Equicord existente sin sustituirlo y sobreviviendo a sus actualizaciones.

[Files]
Source: "..\release-out\addon-dist\*"; DestDir: "{app}\addon-dist"; Flags: ignoreversion recursesubdirs
Source: "assets\cinemacord.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "windows\install-addon.ps1"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"""; StatusMsg: "Encadenando CinemaCord sobre Vencord/Equicord..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -RestartDiscord"; Description: "Reiniciar Discord ahora para activar CinemaCord"; Flags: postinstall runhidden nowait

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -Uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallCinemaCord"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\addon-dist"
Type: files; Name: "{app}\addon-target.json"
Type: dirifempty; Name: "{app}"
