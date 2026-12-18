<#
.SYNOPSIS
    CinemaCord Non-Destructive Add-on & Client Installer / Uninstaller for Windows (Vencord & Equicord)
    IMPORTANT: Always writes UTF-8 WITHOUT BOM so Electron/Vencord/Equicord JSON.parse() never breaks!
#>
param(
    [string]$BundleDir = "$env:LOCALAPPDATA\CinemaCord\addon-dist",
    [string]$ClientsDir = "$env:LOCALAPPDATA\CinemaCord\clients",
    [ValidateSet("auto", "vencord", "equicord", "existing")]
    [string]$Mode = "auto",
    [switch]$SkipClientDownload,
    [switch]$Uninstall,
    [switch]$RestartDiscord
)

$ErrorActionPreference = "Stop"
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$DataDir = Join-Path $env:LOCALAPPDATA "CinemaCord"
$InstalledBundleDir = Join-Path $DataDir "addon-dist"
$TargetJson = Join-Path $DataDir "addon-target.json"
$ChainLoader = Join-Path $InstalledBundleDir "chain-loader.js"
$DiscordFlavors = @("Discord", "DiscordPTB", "DiscordCanary")

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    [System.IO.File]::WriteAllText($Path, $Text, $Utf8NoBom)
}

function Read-TargetConfig {
    if (-not (Test-Path $TargetJson)) { return $null }
    try {
        $raw = [System.IO.File]::ReadAllText($TargetJson, $Utf8NoBom).TrimStart([char]0xFEFF)
        return ($raw | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Find-DiscordResources {
    $found = @()
    foreach ($variant in $DiscordFlavors) {
        $base = Join-Path $env:LOCALAPPDATA $variant
        if (-not (Test-Path $base)) { continue }
        $appDirs = Get-ChildItem -Path $base -Directory -Filter "app-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending
        foreach ($d in $appDirs) {
            $res = Join-Path $d.FullName "resources"
            if (Test-Path $res) {
                $found += [pscustomobject]@{
                    Flavor = $variant
                    RootDir = $base
                    ResourcesDir = $res
                    UpdateExe = (Join-Path $base "Update.exe")
                    ExeName = "$variant.exe"
                }
                break
            }
        }
    }
    return $found
}

function Extract-RequireFromFile([string]$Path) {
    if (-not (Test-Path $Path)) { return $null }
    try {
        $bytes = [System.IO.File]::ReadAllBytes($Path)
        # Only inspect small injector shims (< 512 KB) to avoid scanning original Discord app.asar
        if ($bytes.Length -gt 524288) { return $null }
        $text = [System.Text.Encoding]::UTF8.GetString($bytes)
        if ($text -match 'require\(\s*["'']([^"'']+)["'']\s*\)') {
            $p = $Matches[1] -replace '\\\\', '\'
            if ($p -and ($p -notmatch "CinemaCord") -and (Test-Path $p)) {
                return $p
            }
        }
    } catch {}
    return $null
}

function Test-UsablePatcher([string]$Path) {
    if (-not $Path -or ($Path -match "CinemaCord") -or -not (Test-Path $Path)) { return $false }
    if ($Path -like "*\Vencord\dist\patcher.js") {
        try {
            $raw = [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
            if ($raw.Contains("migrateLegacyToAsar")) { return $false }
        } catch {}
    }
    return $true
}

function Detect-ExistingPatcher([object[]]$DiscordInstalls) {
    foreach ($inst in $DiscordInstalls) {
        $res = $inst.ResourcesDir
        foreach ($shim in @((Join-Path $res "app\index.js"), (Join-Path $res "app.asar"))) {
            $p = Extract-RequireFromFile $shim
            if (Test-UsablePatcher $p) { return $p }
        }
    }

    $saved = Read-TargetConfig
    if ($saved -and $saved.targetPatcher) {
        $tp = [string]$saved.targetPatcher
        if (Test-UsablePatcher $tp) { return $tp }
    }

    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "DiscordP2P\bundles\addon-dist\chain-loader.js"),
        (Join-Path $env:APPDATA "Equicord\equicord.asar"),
        (Join-Path $env:APPDATA "Equicord\desktop.asar"),
        (Join-Path $env:APPDATA "Equicord\dist\desktop\patcher.js"),
        (Join-Path $env:APPDATA "Equicord\dist\patcher.js"),
        (Join-Path $env:APPDATA "Vencord\dist\patcher.js"),
        (Join-Path $env:APPDATA "Vencord\dist\desktop\patcher.js"),
        (Join-Path $env:APPDATA "Vencord\vencord.asar"),
        (Join-Path $env:APPDATA "Vencord\desktop.asar")
    )
    foreach ($c in $candidates) {
        if (Test-UsablePatcher $c) { return $c }
    }
    return $null
}

function Test-ValidAsarFile([string]$Path) {
    if (-not (Test-Path $Path)) { return $false }
    try {
        $info = Get-Item -Path $Path -ErrorAction Stop
        if ($info.Length -lt 65536) { return $false }
        $fs = [System.IO.File]::OpenRead($Path)
        try {
            $br = New-Object System.IO.BinaryReader($fs)
            $null = $br.ReadUInt32()
            $null = $br.ReadUInt32()
            $null = $br.ReadUInt32()
            $jsonSize = $br.ReadUInt32()
            if ($jsonSize -lt 16 -or $jsonSize -gt 10485760) { return $false }
            $hdrBytes = $br.ReadBytes([int]$jsonSize)
            $hdrText = [System.Text.Encoding]::UTF8.GetString($hdrBytes)
            return ($hdrText.Contains('"patcher.js"') -and $hdrText.Contains('"preload.js"') -and $hdrText.Contains('"renderer.js"'))
        } finally {
            $fs.Dispose()
        }
    } catch {
        return $false
    }
}

function Download-LatestVencord([string]$DestDist) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("cinemacord-vencord-" + [Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Headers.Add("User-Agent", "CinemaCord-Installer/2.0")
        foreach ($f in @("patcher.js", "preload.js", "renderer.js", "renderer.css")) {
            $dstFile = Join-Path $tmpDir $f
            $wc.DownloadFile("https://github.com/Vendicated/Vencord/releases/latest/download/$f", $dstFile)
            if (-not (Test-Path $dstFile) -or (Get-Item $dstFile).Length -lt 1024) {
                throw "Archivo descargado inválido para Vencord: $f"
            }
        }
        if (-not (Test-UsablePatcher (Join-Path $tmpDir "patcher.js"))) {
            throw "patcher.js descargado de Vencord no es válido."
        }
        Write-Utf8NoBom (Join-Path $tmpDir "package.json") "{}"
        New-Item -ItemType Directory -Force -Path $DestDist | Out-Null
        Copy-Item -Path (Join-Path $tmpDir "*") -Destination $DestDist -Recurse -Force
        return $true
    } finally {
        Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
    }
}

function Get-VencordInstallSnapshot([object[]]$DiscordInstalls) {
    $vencordRoot = Join-Path $env:APPDATA "Vencord"
    $patcherCandidates = @(
        (Join-Path $vencordRoot "dist\patcher.js"),
        (Join-Path $vencordRoot "dist\desktop\patcher.js"),
        (Join-Path $vencordRoot "vencord.asar"),
        (Join-Path $vencordRoot "desktop.asar")
    )
    $latestPatcherTick = [int64]0
    $patcherPath = $null
    foreach ($p in $patcherCandidates) {
        if (Test-UsablePatcher $p) {
            $tick = (Get-Item $p -ErrorAction SilentlyContinue).LastWriteTimeUtc.Ticks
            if ($tick -gt $latestPatcherTick) {
                $latestPatcherTick = $tick
                $patcherPath = $p
            }
        }
    }

    $patchedCount = 0
    $latestDiscordTick = [int64]0
    foreach ($inst in $DiscordInstalls) {
        $res = $inst.ResourcesDir
        $appAsar = Join-Path $res "app.asar"
        $origAsar = Join-Path $res "_app.asar"
        $appIdx = Join-Path $res "app\index.js"

        $shimTarget = $null
        $shimTick = [int64]0
        if (Test-Path $appIdx) {
            $t = Extract-RequireFromFile $appIdx
            if ($t -and ($t -match "Vencord")) {
                $shimTarget = $t
                $shimTick = (Get-Item $appIdx -ErrorAction SilentlyContinue).LastWriteTimeUtc.Ticks
            }
        }
        if (-not $shimTarget -and (Test-Path $origAsar) -and (Test-Path $appAsar)) {
            $t = Extract-RequireFromFile $appAsar
            if ($t -and ($t -match "Vencord")) {
                $shimTarget = $t
                $shimTick = (Get-Item $appAsar -ErrorAction SilentlyContinue).LastWriteTimeUtc.Ticks
            }
        }
        if ($shimTarget) {
            $patchedCount++
            if ($shimTick -gt $latestDiscordTick) { $latestDiscordTick = $shimTick }
        }
    }

    return [pscustomobject]@{
        PatcherPath = $patcherPath
        LatestPatcherTick = $latestPatcherTick
        PatchedCount = $patchedCount
        LatestDiscordTick = $latestDiscordTick
    }
}

function Stop-DiscordProcesses {
    $stopped = @()
    foreach ($flavor in $DiscordFlavors) {
        $procs = Get-Process -Name $flavor -ErrorAction SilentlyContinue
        if ($procs) {
            $stopped += $flavor
            $procs | Stop-Process -Force -ErrorAction SilentlyContinue
        }
    }
    if ($stopped.Count -gt 0) {
        Start-Sleep -Milliseconds 1200
    }
    return $stopped
}

function Show-GraphicalError([string]$Message, [string]$Title = "CinemaCord") {
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        [System.Windows.Forms.MessageBox]::Show(
            $Message,
            $Title,
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Error
        ) | Out-Null
    } catch {}
}

function Resolve-DiscordP2PChain([string]$BasePatcher) {
    $p2pDir = Join-Path $env:LOCALAPPDATA "DiscordP2P"
    $p2pChain = Join-Path $p2pDir "bundles\addon-dist\chain-loader.js"
    if (-not (Test-Path $p2pChain)) {
        return $BasePatcher
    }

    $p2pTargetJson = Join-Path $p2pDir "addon-target.json"
    $p2pTarget = $null
    if (Test-Path $p2pTargetJson) {
        try {
            $raw = [System.IO.File]::ReadAllText($p2pTargetJson, $Utf8NoBom).TrimStart([char]0xFEFF)
            $obj = $raw | ConvertFrom-Json
            if ($obj -and $obj.targetPatcher) { $p2pTarget = [string]$obj.targetPatcher }
        } catch {}
    }

    # Prevent cycle: DiscordP2P must never point back to CinemaCord; point it to the real base patcher if needed
    $safeBase = if ($BasePatcher -and ($BasePatcher -notmatch "CinemaCord") -and ($BasePatcher -notmatch "DiscordP2P") -and (Test-Path $BasePatcher)) {
        $BasePatcher
    } else {
        $null
    }

    if ($safeBase -and ((-not $p2pTarget) -or ($p2pTarget -match "CinemaCord") -or -not (Test-Path $p2pTarget))) {
        $p2pObj = @{ targetPatcher = $safeBase }
        if (Test-Path $p2pTargetJson) {
            try {
                $existingObj = ([System.IO.File]::ReadAllText($p2pTargetJson, $Utf8NoBom).TrimStart([char]0xFEFF)) | ConvertFrom-Json
                if ($existingObj) {
                    $existingObj | Add-Member -NotePropertyName targetPatcher -NotePropertyValue $safeBase -Force
                    $p2pObj = $existingObj
                }
            } catch {}
        }
        Write-Utf8NoBom $p2pTargetJson ($p2pObj | ConvertTo-Json -Depth 10)
    }

    return $p2pChain
}

function Invoke-OfficialVencordInstaller([object[]]$DiscordInstalls) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $tmpExe = Join-Path ([System.IO.Path]::GetTempPath()) ("VencordInstaller-" + [Guid]::NewGuid().ToString("N") + ".exe")
    $url = "https://github.com/Vencord/Installer/releases/latest/download/VencordInstaller.exe"

    Write-Host "[CinemaCord] Descargando VencordInstaller oficial..."
    $wc = New-Object System.Net.WebClient
    $wc.Headers.Add("User-Agent", "CinemaCord-Installer/3.0")
    $wc.DownloadFile($url, $tmpExe)
    if (-not (Test-Path $tmpExe) -or (Get-Item $tmpExe).Length -lt 100000) {
        Show-GraphicalError "No se pudo descargar VencordInstaller.exe oficial desde GitHub." "CinemaCord - Error"
        throw "No se pudo descargar VencordInstaller.exe oficial."
    }

    # 1. Stop Discord/PTB/Canary before restoring app.asar and launching VencordInstaller
    $null = Stop-DiscordProcesses

    # 2. Restore clean vanilla app.asar from _app.asar so VencordInstaller never fails with "Failed to unpatch already patched install"
    foreach ($inst in $DiscordInstalls) {
        $res = $inst.ResourcesDir
        $appAsar = Join-Path $res "app.asar"
        $origAsar = Join-Path $res "_app.asar"
        $appDir = Join-Path $res "app"
        if (Test-Path $origAsar) {
            Remove-Item -Force $appAsar -ErrorAction SilentlyContinue
            Move-Item -Force $origAsar $appAsar
        }
        if (Test-Path $appDir) {
            $appIdx = Join-Path $appDir "index.js"
            $req = Extract-RequireFromFile $appIdx
            if ($req -or -not (Test-Path $appIdx)) {
                Remove-Item -Recurse -Force $appDir -ErrorAction SilentlyContinue
            }
        }
    }

    $baseline = Get-VencordInstallSnapshot $DiscordInstalls
    $proc = $null
    $detectedInstallOrRepair = $false
    $finalPatcher = $null

    try {
        Write-Host "[CinemaCord] Ejecutando VencordInstaller oficial. Pulsa 'Install' o 'Reinstall/Repair'..."
        $proc = Start-Process -FilePath $tmpExe -PassThru

        while (-not $proc.HasExited) {
            Start-Sleep -Milliseconds 400
            $now = Get-VencordInstallSnapshot $DiscordInstalls
            $isFreshInstall = ($baseline.PatchedCount -eq 0) -and ($now.PatchedCount -gt 0) -and ($null -ne $now.PatcherPath)
            $isRepairOrReinstall = ($now.PatchedCount -gt 0) -and ($null -ne $now.PatcherPath) -and (
                ($now.LatestDiscordTick -gt $baseline.LatestDiscordTick) -or
                ($now.LatestPatcherTick -gt $baseline.LatestPatcherTick)
            )

            if ($isFreshInstall -or $isRepairOrReinstall) {
                # Wait 2000 ms so VencordInstaller finishes writing all files cleanly
                Start-Sleep -Milliseconds 2000
                $confirm = Get-VencordInstallSnapshot $DiscordInstalls
                if ($confirm.PatchedCount -gt 0 -and $confirm.PatcherPath) {
                    $detectedInstallOrRepair = $true
                    $finalPatcher = $confirm.PatcherPath
                    break
                }
            }
        }

        if (-not $detectedInstallOrRepair) {
            $after = Get-VencordInstallSnapshot $DiscordInstalls
            $wasInstalled = ($baseline.PatchedCount -eq 0 -and $after.PatchedCount -gt 0 -and $null -ne $after.PatcherPath)
            $wasRepaired = ($after.PatchedCount -gt 0 -and $null -ne $after.PatcherPath -and (
                $after.LatestDiscordTick -gt $baseline.LatestDiscordTick -or
                $after.LatestPatcherTick -gt $baseline.LatestPatcherTick
            ))
            if ($wasInstalled -or $wasRepaired) {
                $detectedInstallOrRepair = $true
                $finalPatcher = $after.PatcherPath
            }
        }
    } finally {
        if ($proc -and -not $proc.HasExited) {
            try { $null = $proc.CloseMainWindow() } catch {}
            Start-Sleep -Milliseconds 500
            if (-not $proc.HasExited) {
                try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch {}
            }
        }
        Start-Sleep -Milliseconds 300
        Remove-Item -Force $tmpExe -ErrorAction SilentlyContinue
    }

    if (-not $detectedInstallOrRepair -or -not $finalPatcher) {
        $errMsg = "No se completó 'Install' ni 'Reinstall/Repair' en VencordInstaller. CinemaCord no modificará Discord."
        Show-GraphicalError $errMsg "CinemaCord - Instalación cancelada"
        throw $errMsg
    }

    Write-Host "[CinemaCord] Vencord instalado/reparado correctamente -> $finalPatcher"
    return $finalPatcher
}

function Download-LatestEquicord([string]$DestAsar) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $tmpFile = Join-Path ([System.IO.Path]::GetTempPath()) ("cinemacord-equicord-" + [Guid]::NewGuid().ToString("N") + ".asar")
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Headers.Add("User-Agent", "CinemaCord-Installer/2.0")
        $wc.DownloadFile("https://github.com/Equicord/Equicord/releases/latest/download/desktop.asar", $tmpFile)
        if (-not (Test-ValidAsarFile $tmpFile)) {
            throw "desktop.asar descargado de Equicord no es válido."
        }
        $parent = Split-Path -Parent $DestAsar
        if ($parent -and -not (Test-Path $parent)) {
            New-Item -ItemType Directory -Force -Path $parent | Out-Null
        }
        Move-Item -Path $tmpFile -Destination $DestAsar -Force
        return $true
    } finally {
        Remove-Item -Force $tmpFile -ErrorAction SilentlyContinue
    }
}

function Install-Client([ValidateSet("Vencord", "Equicord")][string]$ClientName) {
    $clientBase = Join-Path $env:APPDATA $ClientName
    if ($ClientName -eq "Vencord") {
        $srcDist = Join-Path $ClientsDir "vencord-dist"
        $destDist = Join-Path $clientBase "dist"
        $patcherPath = Join-Path $destDist "patcher.js"
        New-Item -ItemType Directory -Force -Path $destDist | Out-Null

        # Clean up stale 2024-07-18 vencord.asar left by older builds so it cannot shadow dist\patcher.js
        Remove-Item -Force (Join-Path $clientBase "vencord.asar") -ErrorAction SilentlyContinue

        $downloaded = $false
        if (-not $SkipClientDownload -or -not (Test-UsablePatcher $patcherPath)) {
            try {
                Write-Host "[CinemaCord] Descargando la última versión oficial de Vencord desde GitHub..."
                $downloaded = Download-LatestVencord $destDist
                if ($downloaded) {
                    Write-Host "[CinemaCord] Última versión de Vencord instalada en $destDist."
                }
            } catch {
                Write-Warning "[CinemaCord] No se pudo descargar la última versión de Vencord desde GitHub ($_). Usando copia offline..."
            }
        }

        if (-not $downloaded) {
            if (Test-Path (Join-Path $srcDist "patcher.js")) {
                Copy-Item -Path (Join-Path $srcDist "*") -Destination $destDist -Recurse -Force
                Write-Host "[CinemaCord] Vencord instalado en $destDist desde paquete offline de respaldo."
            } elseif (Test-UsablePatcher $patcherPath) {
                Write-Host "[CinemaCord] Manteniendo instalación existente de Vencord en $patcherPath."
            }
        }

        if (-not (Test-UsablePatcher $patcherPath)) {
            throw "No se pudo preparar $patcherPath para Vencord."
        }
        return $patcherPath
    }

    $asarName = "equicord.asar"
    $srcAsar = Join-Path $ClientsDir $asarName
    $destAsar = Join-Path $clientBase $asarName
    New-Item -ItemType Directory -Force -Path $clientBase | Out-Null

    $downloadedEq = $false
    if (-not $SkipClientDownload -or -not (Test-ValidAsarFile $destAsar)) {
        try {
            Write-Host "[CinemaCord] Descargando la última versión oficial de Equicord desde GitHub..."
            $downloadedEq = Download-LatestEquicord $destAsar
            if ($downloadedEq) {
                Write-Host "[CinemaCord] Última versión de Equicord instalada en $destAsar."
            }
        } catch {
            Write-Warning "[CinemaCord] No se pudo descargar la última versión de Equicord desde GitHub ($_). Usando copia offline..."
        }
    }

    if (-not $downloadedEq) {
        if (Test-Path $srcAsar) {
            Copy-Item -Path $srcAsar -Destination $destAsar -Force
            Write-Host "[CinemaCord] Equicord instalado en $destAsar desde paquete offline de respaldo."
        } elseif (Test-ValidAsarFile $destAsar) {
            Write-Host "[CinemaCord] Manteniendo instalación existente de Equicord en $destAsar."
        }
    }

    if (-not (Test-Path $destAsar)) {
        throw "No se pudo preparar $destAsar para $ClientName."
    }
    return $destAsar
}

function Write-InjectorAsar([string]$AsarPath, [string]$TargetJsPath) {
    $pkgBytes = $Utf8NoBom.GetBytes('{"name":"discord","main":"index.js"}')
    $escaped = $TargetJsPath.Replace("\", "\\")
    $idxBytes = $Utf8NoBom.GetBytes("require(`"$escaped`");`n")

    $headerJson = "{`"files`":{`"package.json`":{`"size`":$($pkgBytes.Length),`"offset`":`"0`"},`"index.js`":{`"size`":$($idxBytes.Length),`"offset`":`"$($pkgBytes.Length)`"}}}"
    $jsonBytes = $Utf8NoBom.GetBytes($headerJson)
    $pad = (4 - ($jsonBytes.Length % 4)) % 4
    $headerDataSize = $jsonBytes.Length + $pad
    $headerObjSize = $headerDataSize + 4
    $headerTotalSize = $headerObjSize + 4

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    $bw.Write([uint32]4)
    $bw.Write([uint32]$headerTotalSize)
    $bw.Write([uint32]$headerObjSize)
    $bw.Write([uint32]$jsonBytes.Length)
    $bw.Write($jsonBytes)
    for ($i = 0; $i -lt $pad; $i++) { $bw.Write([byte]0) }
    $bw.Write($pkgBytes)
    $bw.Write($idxBytes)
    $bw.Flush()
    [System.IO.File]::WriteAllBytes($AsarPath, $ms.ToArray())
    $bw.Dispose()
    $ms.Dispose()
}

function Enable-PluginInSettings([string]$CfgPath, [bool]$CreateIfMissing) {
    if (-not (Test-Path $CfgPath)) {
        if (-not $CreateIfMissing) { return }
        $minimal = @{
            plugins = @{
                CinemaCord = @{ enabled = $true }
            }
        } | ConvertTo-Json -Depth 10
        Write-Utf8NoBom $CfgPath $minimal
        return
    }
    try {
        $raw = [System.IO.File]::ReadAllText($CfgPath, $Utf8NoBom).TrimStart([char]0xFEFF)
        $json = $raw | ConvertFrom-Json
        if (-not $json.plugins) {
            $json | Add-Member -NotePropertyName plugins -NotePropertyValue ([pscustomobject]@{}) -Force
        }
        if (-not $json.plugins.CinemaCord) {
            $json.plugins | Add-Member -NotePropertyName CinemaCord -NotePropertyValue ([pscustomobject]@{ enabled = $true }) -Force
        } else {
            $json.plugins.CinemaCord.enabled = $true
        }
        Write-Utf8NoBom $CfgPath ($json | ConvertTo-Json -Depth 20)
    } catch {
        Write-Warning "[CinemaCord] No se pudo actualizar $CfgPath (se dejó intacto): $_"
    }
}

$discordInstalls = Find-DiscordResources

if ($Uninstall) {
    # 1. Stop any running CinemaCord background processes (daemon + optional VPN sidecar)
    foreach ($procName in @("cinemacord-daemon", "cinemacord-vpn", "cloudflared")) {
        Get-Process -Name $procName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500

    # 2. Restore Discord cleanly to its previous patcher (Vencord/Equicord/DiscordP2P) or vanilla app.asar
    $savedCfg = Read-TargetConfig
    $origPatcher = if ($savedCfg -and $savedCfg.targetPatcher) { [string]$savedCfg.targetPatcher } else { $null }
    foreach ($inst in $discordInstalls) {
        $res = $inst.ResourcesDir
        $appAsar = Join-Path $res "app.asar"
        $origAsar = Join-Path $res "_app.asar"
        if (Test-Path $origAsar) {
            if ($origPatcher -and ($origPatcher -notmatch "CinemaCord") -and (Test-Path $origPatcher)) {
                Write-InjectorAsar $appAsar $origPatcher
            } else {
                Remove-Item -Force $appAsar -ErrorAction SilentlyContinue
                Move-Item -Force $origAsar $appAsar
            }
        }
    }

    # 3. Remove ALL CinemaCord files, binaries, caches, profile data, and any legacy uninstall registry keys
    Remove-Item -Recurse -Force $DataDir -ErrorAction SilentlyContinue
    try {
        Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" -ErrorAction SilentlyContinue | ForEach-Object {
            $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
            if ($props -and $props.DisplayName -like "*CinemaCord*") {
                Remove-Item -Recurse -Force $_.PSPath -ErrorAction SilentlyContinue
            }
        }
    } catch {}
    Write-Host "[CinemaCord] Desinstalado por completo sin dejar rastro."
    exit 0
}

$srcChain = Join-Path $BundleDir "chain-loader.js"
if (-not (Test-Path $srcChain)) {
    throw "No se encontró chain-loader.js en $BundleDir"
}

New-Item -ItemType Directory -Force -Path $InstalledBundleDir | Out-Null
if ((Resolve-Path $BundleDir).Path.TrimEnd("\") -ne (Resolve-Path $InstalledBundleDir).Path.TrimEnd("\")) {
    Copy-Item -Path (Join-Path $BundleDir "*") -Destination $InstalledBundleDir -Recurse -Force
}

$resolvedMode = $Mode
if ($resolvedMode -eq "auto") {
    $savedCfg = Read-TargetConfig
    if ($savedCfg -and $savedCfg.mode -and @("vencord", "equicord", "existing") -contains $savedCfg.mode) {
        $resolvedMode = [string]$savedCfg.mode
    } elseif (Detect-ExistingPatcher $discordInstalls) {
        $resolvedMode = "existing"
    } else {
        $resolvedMode = "vencord"
    }
}

$patcher = $null
switch ($resolvedMode) {
    "vencord" {
        if ($SkipClientDownload) {
            $patcher = Detect-ExistingPatcher $discordInstalls
        } else {
            $patcher = Invoke-OfficialVencordInstaller $discordInstalls
        }
    }
    "equicord" {
        $patcher = Install-Client "Equicord"
    }
    "existing" {
        $patcher = Detect-ExistingPatcher $discordInstalls
        if (-not $patcher) {
            throw "No se detectó Vencord, Equicord ni DiscordP2P instalado. Elige el modo Vencord o Equicord."
        }
    }
}

if ($patcher) {
    $patcher = Resolve-DiscordP2PChain $patcher
    $targetObj = @{
        targetPatcher = $patcher
        mode = $resolvedMode
    } | ConvertTo-Json
    Write-Utf8NoBom $TargetJson $targetObj
    Write-Host "[CinemaCord] Modo '$resolvedMode' activo -> base: $patcher"
}

foreach ($inst in $discordInstalls) {
    $res = $inst.ResourcesDir
    $appAsar = Join-Path $res "app.asar"
    $origAsar = Join-Path $res "_app.asar"
    $appDir = Join-Path $res "app"
    if ((Test-Path $appAsar) -and -not (Test-Path $origAsar)) {
        Move-Item -Force $appAsar $origAsar
    }
    if (Test-Path $appDir) {
        Remove-Item -Recurse -Force $appDir -ErrorAction SilentlyContinue
    }
    Write-InjectorAsar $appAsar $ChainLoader
    Write-Host "[CinemaCord] Encadenado vía app.asar en $res"
}

# Enable CinemaCord in Vencord & Equicord settings.json WITHOUT corrupting existing settings or writing a BOM
Enable-PluginInSettings (Join-Path $env:APPDATA "Vencord\settings\settings.json") ($resolvedMode -eq "vencord")
Enable-PluginInSettings (Join-Path $env:APPDATA "Equicord\settings\settings.json") ($resolvedMode -eq "equicord")

if ($RestartDiscord) {
    $runningFlavors = Stop-DiscordProcesses
    $launched = $false
    foreach ($inst in $discordInstalls) {
        if (($runningFlavors.Count -eq 0 -and $inst.Flavor -eq "Discord") -or ($runningFlavors -contains $inst.Flavor)) {
            if (Test-Path $inst.UpdateExe) {
                Start-Process -FilePath $inst.UpdateExe -ArgumentList "--processStart", $inst.ExeName
                $launched = $true
            }
        }
    }
    if (-not $launched -and $discordInstalls.Count -gt 0) {
        $first = $discordInstalls[0]
        if (Test-Path $first.UpdateExe) {
            Start-Process -FilePath $first.UpdateExe -ArgumentList "--processStart", $first.ExeName
        }
    }
}

Write-Host "[CinemaCord] Instalación ($resolvedMode) completada sin BOM."
