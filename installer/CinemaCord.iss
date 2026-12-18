; CinemaCord Windows Installer (Inno Setup 6)
; Zero-trace Patcher / Uninstaller with Client Auto-Detection (GPL-3.0):
;   1. Con Vencord (descarga y abre VencordInstaller oficial -> instala/repara -> añade CinemaCord)
;   2. Con Equicord (Equicord + CinemaCord)
;   3. Solo añadir el plugin (encadena CinemaCord sobre tu Vencord / Equicord / DiscordP2P actual sin sustituirlo)
;   4. Desinstalar CinemaCord por completo (restaura Discord y elimina todo rastro)

#define MyAppName "CinemaCord"
#ifndef MyAppVersion
  #define MyAppVersion "0.4.0"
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
DisableDirPage=yes
CreateUninstallRegKey=no
Uninstallable=no
PrivilegesRequired=lowest
OutputDir=..\release-out
OutputBaseFilename=CinemaCord-Installer
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile=assets\cinemacord.ico
CloseApplications=no
RestartIfNeededByRun=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#ifdef UseSignTool
SignTool=cinemacord
#endif

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
spanish.WelcomeLabel1=Bienvenido al instalador de CinemaCord {#MyAppVersion}
spanish.WelcomeLabel2=Modo Cine integrado en llamadas de voz de Discord (Stremio, YouTube sin anuncios, archivos locales, HLS/fMP4 y P2P WebRTC).%n%nNo deja rastro en Aplicaciones de Windows. Puedes elegir:%n1. Parchear con Vencord oficial + CinemaCord%n2. Parchear con Equicord + CinemaCord%n3. Solo añadir el plugin CinemaCord (conserva tu Vencord/Equicord intacto)%n%nSi ya tienes CinemaCord instalado, podrás actualizarlo, repararlo o desinstalarlo por completo.
spanish.SelectComponentsLabel2=Elige qué acción realizar con CinemaCord (modo preseleccionado según tu sistema):
english.WelcomeLabel1=Welcome to CinemaCord {#MyAppVersion} Setup
english.WelcomeLabel2=Cinema Mode integrated into Discord voice calls (Stremio, ad-free YouTube, local files, HLS/fMP4, and WebRTC P2P).%n%nLeaves zero trace in Windows Apps & Features. Choose an action:%n1. Patch with official Vencord + CinemaCord%n2. Patch with Equicord + CinemaCord%n3. Add plugin only (keeps your existing Vencord/Equicord intact)%n%nIf CinemaCord is already installed, you can update, repair, or completely uninstall it.
english.SelectComponentsLabel2=Choose an action for CinemaCord (auto-selected based on your system):

[Types]
Name: "vencord"; Description: "1. Con Vencord oficial (abre VencordInstaller + añade CinemaCord)"
Name: "equicord"; Description: "2. Con Equicord (instala/parchea Equicord + CinemaCord)"
Name: "existing"; Description: "3. Solo añadir el plugin (añade CinemaCord a tu Vencord/Equicord sin sustituirlo)"

[Components]
Name: "discordpatch"; Description: "Modo de instalación en Discord (elige 1)"; Types: vencord equicord existing
Name: "discordpatch\vencord"; Description: "Parchear Discord con Vencord oficial + CinemaCord"; Types: vencord; Flags: exclusive
Name: "discordpatch\equicord"; Description: "Parchear Discord con Equicord + CinemaCord"; Types: equicord; Flags: exclusive
Name: "discordpatch\existing"; Description: "Solo añadir el plugin CinemaCord (conserva tu Vencord/Equicord actual intacto)"; Types: existing; Flags: exclusive

[Files]
Source: "..\release-out\addon-dist\*"; DestDir: "{app}\addon-dist"; Components: discordpatch\vencord discordpatch\equicord discordpatch\existing; Check: not IsUninstallSelected; Flags: ignoreversion recursesubdirs
Source: "..\release-out\clients-dist\equicord.asar"; DestDir: "{app}\clients"; Components: discordpatch\equicord; Check: not IsUninstallSelected; Flags: ignoreversion skipifsourcedoesntexist
Source: "windows\install-addon.ps1"; DestDir: "{tmp}"; Flags: ignoreversion deleteafterinstall

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode vencord"; Components: discordpatch\vencord; Check: not IsUninstallSelected; StatusMsg: "Abriendo VencordInstaller oficial y configurando CinemaCord..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode equicord"; Components: discordpatch\equicord; Check: not IsUninstallSelected; StatusMsg: "Instalando Equicord + CinemaCord en Discord..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode existing"; Components: discordpatch\existing; Check: not IsUninstallSelected; StatusMsg: "Añadiendo el plugin CinemaCord sin sustituir tu cliente..."; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\install-addon.ps1"" -Uninstall"; Check: IsUninstallSelected; StatusMsg: "Desinstalando CinemaCord y limpiando todo rastro..."; Flags: runhidden waituntilterminated

Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\install-addon.ps1"" -BundleDir ""{app}\addon-dist"" -ClientsDir ""{app}\clients"" -Mode auto -SkipClientDownload -RestartDiscord"; Check: not IsUninstallSelected; Description: "Reiniciar Discord ahora para activar CinemaCord"; Flags: postinstall runhidden nowait

[Code]
var
  HasVencord: Boolean;
  HasEquicord: Boolean;
  HasDiscordP2P: Boolean;
  CinemaCordInstalled: Boolean;
  MaintenancePage: TInputOptionWizardPage;
  DetectedLabel: TNewStaticText;

function IsUninstallSelected: Boolean;
begin
  Result := CinemaCordInstalled and (MaintenancePage <> nil) and (MaintenancePage.SelectedValueIndex = 1);
end;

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
  MaintTitle, MaintSub, MaintDesc, OptUpdate, OptUninstall: String;
begin
  CinemaCordInstalled := DirExists(ExpandConstant('{localappdata}\CinemaCord'));
  DetectInstalledClients;

  if ActiveLanguage = 'spanish' then
  begin
    MaintTitle := 'CinemaCord ya está instalado';
    MaintSub := 'Elige qué deseas hacer con tu instalación actual de CinemaCord';
    MaintDesc := 'Se detectó una instalación existente en %LOCALAPPDATA%\CinemaCord. Selecciona una opción:';
    OptUpdate := 'Actualizar o reparar CinemaCord';
    OptUninstall := 'Desinstalar CinemaCord por completo (restaura Discord y borra todo)';
  end
  else
  begin
    MaintTitle := 'CinemaCord is already installed';
    MaintSub := 'Choose what you want to do with your current CinemaCord installation';
    MaintDesc := 'An existing installation was detected at %LOCALAPPDATA%\CinemaCord. Select an option:';
    OptUpdate := 'Update or repair CinemaCord';
    OptUninstall := 'Completely uninstall CinemaCord (restores Discord and removes all files)';
  end;

  MaintenancePage := CreateInputOptionPage(wpWelcome, MaintTitle, MaintSub, MaintDesc, True, False);
  MaintenancePage.Add(OptUpdate);
  MaintenancePage.Add(OptUninstall);
  MaintenancePage.SelectedValueIndex := 0;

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

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    Exec('taskkill.exe', '/F /IM cinemacord-daemon.exe /IM cinemacord-vpn.exe /IM cloudflared.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(400);
  end;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if (MaintenancePage <> nil) and (PageID = MaintenancePage.ID) then
  begin
    Result := not CinemaCordInstalled;
    Exit;
  end;
  if IsUninstallSelected and (PageID = wpSelectComponents) then
  begin
    Result := True;
    Exit;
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
