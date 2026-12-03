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
    Remove-Item -Force $TargetJson -ErrorAction SilentlyContinue
    Write-Host "[CinemaCord] Desinstalado correctamente."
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
        $patcher = Install-Client "Vencord"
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
    $runningFlavors = @()
    foreach ($flavor in $DiscordFlavors) {
        $procs = Get-Process -Name $flavor -ErrorAction SilentlyContinue
        if ($procs) {
            $runningFlavors += $flavor
            $procs | Stop-Process -Force -ErrorAction SilentlyContinue
        }
    }
    if ($runningFlavors.Count -gt 0) {
        Start-Sleep -Milliseconds 1200
    }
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
