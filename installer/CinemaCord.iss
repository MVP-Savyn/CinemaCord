; CinemaCord Windows Installer (Inno Setup 6)
; 3-Mode Installer with Client Auto-Detection (GPL-3.0):
;   1. Con Vencord (Vencord + CinemaCord)
;   2. Con Equicord (Equicord + CinemaCord)
;   3. Solo añadir el plugin (encadena CinemaCord sobre tu Vencord / Equicord / DiscordP2P actual sin sustituirlo)

#define MyAppName "CinemaCord"
#ifndef MyAppVersion
  #define MyAppVersion "0.2.0"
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
spanish.WelcomeLabel2=Modo Cine integrado en llamadas de voz de Discord impulsado por Stremio, pipeline HLS/fMP4 multilingüe compartido y P2P WebRTC.%n%nEl instalador detectará automáticamente si ya tienes Vencord o Equicord y te dejará elegir entre 3 modos:%n1. Parchear con Vencord + CinemaCord%n2. Parchear con Equicord + CinemaCord%n3. Solo añadir el plugin CinemaCord (conserva tu Vencord/Equicord y otros plugins intactos)
spanish.SelectComponentsLabel2=Elige cómo instalar CinemaCord (modo preseleccionado automáticamente según tu sistema):
english.WelcomeLabel1=Welcome to CinemaCord {#MyAppVersion} Setup
english.WelcomeLabel2=Cinema Mode integrated into Discord voice calls powered by Stremio, shared multi-language HLS/fMP4 pipeline, and WebRTC P2P.%n%nSetup automatically detects Vencord or Equicord and lets you choose between 3 modes:%n1. Patch with Vencord + CinemaCord%n2. Patch with Equicord + CinemaCord%n3. Add plugin only (keeps your existing Vencord/Equicord and plugins intact)
english.SelectComponentsLabel2=Choose how to install CinemaCord (auto-selected based on your system):

[Types]
Name: "vencord"; Description: "1. Con Vencord (instala/parchea Vencord + CinemaCord)"
Name: "equicord"; Description: "2. Con Equicord (instala/parchea Equicord + CinemaCord)"
Name: "existing"; Description: "3. Solo añadir el plugin (añade CinemaCord a tu Vencord/Equicord sin sustituirlo)"

[Components]
Name: "discordpatch"; Description: "Modo de instalación en Discord (elige 1)"; Types: vencord equicord existing
Name: "discordpatch\vencord"; Description: "Parchear Discord con Vencord + CinemaCord"; Types: vencord; Flags: exclusive
Name: "discordpatch\equicord"; Description: "Parchear Discord con Equicord + CinemaCord"; Types: equicord; Flags: exclusive
Name: "discordpatch\existing"; Description: "Solo añadir el plugin CinemaCord (conserva tu Vencord/Equicord actual intacto)"; Types: existing; Flags: exclusive

[Files]
Source: "..\release-out\addon-dist\*"; DestDir: "{app}\addon-dist"; Flags: ignoreversion recursesubdirs
Source: "..\release-out\clients-dist\vencord-dist\*"; DestDir: "{app}\clients\vencord-dist"; Components: discordpatch\vencord; Flags: ignoreversion recursesubdirs
Source: "..\release-out\clients-dist\equicord.asar"; DestDir: "{app}\clients"; Components: discordpatch\equicord; Flags: ignoreversion
Source: "assets\cinemacord.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "windows\install-addon.ps1"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode vencord"; Components: discordpatch\vencord; StatusMsg: "Instalando Vencord + CinemaCord en Discord..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode equicord"; Components: discordpatch\equicord; StatusMsg: "Instalando Equicord + CinemaCord en Discord..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode existing"; Components: discordpatch\existing; StatusMsg: "Añadiendo el plugin CinemaCord sin sustituir tu cliente..."; Flags: runhidden waituntilterminated

Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode auto -SkipClientDownload -RestartDiscord"; Description: "Reiniciar Discord ahora para activar CinemaCord"; Flags: postinstall runhidden nowait

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-addon.ps1"" -Uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallCinemaCord"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\addon-dist"
Type: filesandordirs; Name: "{app}\clients"
Type: files; Name: "{app}\addon-target.json"
Type: dirifempty; Name: "{app}"

[Code]
var
  HasVencord: Boolean;
  HasEquicord: Boolean;
  HasDiscordP2P: Boolean;
  DetectedLabel: TNewStaticText;

function ReadTrimmedFile(const Path: String): String;
var
  Raw: AnsiString;
begin
  Result := '';
  if FileExists(Path) and LoadStringFromFile(Path, Raw) then
    Result := Lowercase(Trim(String(Raw)));
end;

procedure DetectInstalledClients;
var
  P2PMode: String;
begin
  HasVencord :=
    FileExists(ExpandConstant('{userappdata}\Vencord\vencord.asar')) or
    FileExists(ExpandConstant('{userappdata}\Vencord\desktop.asar')) or
    FileExists(ExpandConstant('{userappdata}\Vencord\dist\patcher.js')) or
    FileExists(ExpandConstant('{userappdata}\Vencord\dist\desktop\patcher.js'));

  HasEquicord :=
    FileExists(ExpandConstant('{userappdata}\Equicord\equicord.asar')) or
    FileExists(ExpandConstant('{userappdata}\Equicord\desktop.asar')) or
    FileExists(ExpandConstant('{userappdata}\Equicord\dist\desktop\patcher.js')) or
    FileExists(ExpandConstant('{userappdata}\Equicord\dist\patcher.js'));

  HasDiscordP2P :=
    FileExists(ExpandConstant('{localappdata}\DiscordP2P\bundles\addon-dist\chain-loader.js'));

  if HasDiscordP2P then
  begin
    P2PMode := ReadTrimmedFile(ExpandConstant('{localappdata}\DiscordP2P\active-mode.txt'));
    if (P2PMode = 'equicord') and FileExists(ExpandConstant('{localappdata}\DiscordP2P\bundles\equicord-dist\patcher.js')) then
      HasEquicord := True
    else if (P2PMode = 'vencord') and FileExists(ExpandConstant('{localappdata}\DiscordP2P\bundles\vencord-dist\patcher.js')) then
      HasVencord := True;
  end;
end;

function BuildDetectionSummary: String;
var
  Found: String;
  IsEs: Boolean;
begin
  IsEs := (ActiveLanguage = 'spanish');
  Found := '';
  if HasEquicord then
    Found := 'Equicord';
  if HasVencord then
  begin
    if Found <> '' then Found := Found + ' + Vencord' else Found := 'Vencord';
  end;
  if HasDiscordP2P then
  begin
    if Found <> '' then Found := Found + ' (+ DiscordP2P)' else Found := 'DiscordP2P';
  end;

  if Found <> '' then
  begin
    if IsEs then
      Result := 'Detectado en tu PC: ' + Found + '  ->  Se preseleccionó "Solo añadir el plugin".'
    else
      Result := 'Detected on your PC: ' + Found + '  ->  Pre-selected "Add plugin only".';
  end
  else
  begin
    if IsEs then
      Result := 'No se detectó Vencord ni Equicord  ->  Se preseleccionó "Con Vencord".'
    else
      Result := 'Vencord / Equicord not detected  ->  Pre-selected "With Vencord".';
  end;
end;

procedure InitializeWizard;
var
  TargetIdx, I: Integer;
  Cap, Badge: String;
begin
  DetectInstalledClients;

  if ActiveLanguage = 'spanish' then
    Badge := ' [Detectado]'
  else
    Badge := ' [Detected]';

  DetectedLabel := TNewStaticText.Create(WizardForm);
  DetectedLabel.Parent := WizardForm.SelectComponentsPage;
  DetectedLabel.Left := WizardForm.TypesCombo.Left;
  DetectedLabel.Top := WizardForm.TypesCombo.Top;
  DetectedLabel.Width := WizardForm.TypesCombo.Width;
  DetectedLabel.WordWrap := True;
  DetectedLabel.AutoSize := True;
  DetectedLabel.Font.Style := [fsBold];
  if HasEquicord or HasVencord or HasDiscordP2P then
    DetectedLabel.Font.Color := $002A7B1B
  else
    DetectedLabel.Font.Color := $00995500;
  DetectedLabel.Caption := BuildDetectionSummary;

  WizardForm.TypesCombo.Top := WizardForm.TypesCombo.Top + ScaleY(24);
  WizardForm.ComponentsList.Top := WizardForm.ComponentsList.Top + ScaleY(24);
  WizardForm.ComponentsList.Height := WizardForm.ComponentsList.Height - ScaleY(24);

  if HasEquicord or HasVencord or HasDiscordP2P then
    TargetIdx := 2
  else
    TargetIdx := 0;

  if WizardForm.TypesCombo.Items.Count > TargetIdx then
  begin
    WizardForm.TypesCombo.ItemIndex := TargetIdx;
    if WizardForm.TypesCombo.OnChange <> nil then
      WizardForm.TypesCombo.OnChange(WizardForm.TypesCombo);
  end;

  for I := 0 to WizardForm.ComponentsList.Items.Count - 1 do
  begin
    Cap := WizardForm.ComponentsList.ItemCaption[I];
    if HasVencord and (Pos('Vencord +', Cap) > 0) then
      WizardForm.ComponentsList.ItemCaption[I] := Cap + Badge
    else if HasEquicord and (Pos('Equicord +', Cap) > 0) then
      WizardForm.ComponentsList.ItemCaption[I] := Cap + Badge
    else if (HasVencord or HasEquicord or HasDiscordP2P) and (Pos('Solo añadir', Cap) > 0) then
    begin
      if ActiveLanguage = 'spanish' then
        WizardForm.ComponentsList.ItemCaption[I] := Cap + ' [Recomendado]'
      else
        WizardForm.ComponentsList.ItemCaption[I] := Cap + ' [Recommended]';
    end;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  HasSelection: Boolean;
  Msg: String;
begin
  Result := True;
  if CurPageID = wpSelectComponents then
  begin
    HasSelection := WizardIsComponentSelected('discordpatch\vencord')
                 or WizardIsComponentSelected('discordpatch\equicord')
                 or WizardIsComponentSelected('discordpatch\existing');

    if not HasSelection then
    begin
      if ActiveLanguage = 'spanish' then
        MsgBox('Debes seleccionar un modo de instalación para continuar.', mbInformation, MB_OK)
      else
        MsgBox('You must select an installation mode to continue.', mbInformation, MB_OK);
      Result := False;
      Exit;
    end;

    if WizardIsComponentSelected('discordpatch\existing') and (not HasVencord) and (not HasEquicord) and (not HasDiscordP2P) then
    begin
      if ActiveLanguage = 'spanish' then
        Msg := 'No se detectó Vencord ni Equicord instalado en este equipo.' + #13#10 + #13#10 +
               'Si continúas con "Solo añadir el plugin", necesitas tener uno previamente instalado.' + #13#10 +
               '¿Quieres continuar igualmente? (Pulsa No para elegir Vencord o Equicord)'
      else
        Msg := 'Neither Vencord nor Equicord was detected on this PC.' + #13#10 + #13#10 +
               'To use "Add plugin only", an existing mod must already be installed.' + #13#10 +
               'Continue anyway? (Click No to choose Vencord or Equicord)';

      if MsgBox(Msg, mbConfirmation, MB_YESNO) <> IDYES then
        Result := False;
    end;
  end;
end;
