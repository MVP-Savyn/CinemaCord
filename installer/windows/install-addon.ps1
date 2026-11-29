<#
.SYNOPSIS
    CinemaCord Non-Destructive Add-on Injector / Uninstaller for Windows (Vencord & Equicord)
    IMPORTANT: Always writes UTF-8 WITHOUT BOM so Electron/Vencord JSON.parse() never breaks!
#>
param(
    [string]$BundleDir = "$env:LOCALAPPDATA\CinemaCord\addon-dist",
    [switch]$Uninstall,
    [switch]$RestartDiscord
)

$ErrorActionPreference = "Stop"
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$DataDir = Join-Path $env:LOCALAPPDATA "CinemaCord"
$InstalledBundleDir = Join-Path $DataDir "addon-dist"
$TargetJson = Join-Path $DataDir "addon-target.json"
$ChainLoader = Join-Path $InstalledBundleDir "chain-loader.js"

function Write-Utf8NoBom([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    [System.IO.File]::WriteAllText($Path, $Text, $Utf8NoBom)
}

function Find-DiscordResources {
    $found = @()
    foreach ($variant in @("Discord", "DiscordPTB", "DiscordCanary")) {
        $base = Join-Path $env:LOCALAPPDATA $variant
        if (-not (Test-Path $base)) { continue }
        $appDirs = Get-ChildItem -Path $base -Directory -Filter "app-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending
        foreach ($d in $appDirs) {
            $res = Join-Path $d.FullName "resources"
            if (Test-Path $res) {
                $found += $res
                break
            }
        }
    }
    return $found
}

function Detect-ExistingPatcher([string[]]$ResourcesDirs) {
    foreach ($res in $ResourcesDirs) {
        $idx = Join-Path $res "app\index.js"
        if (Test-Path $idx) {
            $content = Get-Content -Raw $idx -ErrorAction SilentlyContinue
            if ($content -match 'require\("([^"]+)"\)') {
                $p = $Matches[1] -replace '\\\\', '\'
                if ($p -and ($p -notmatch "CinemaCord") -and (Test-Path $p)) {
                    return $p
                }
            }
        }
    }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "DiscordP2P\bundles\addon-dist\chain-loader.js"),
        (Join-Path $env:APPDATA "Equicord\dist\desktop\patcher.js"),
        (Join-Path $env:APPDATA "Equicord\dist\patcher.js"),
        (Join-Path $env:APPDATA "Vencord\dist\patcher.js"),
        (Join-Path $env:APPDATA "Vencord\dist\desktop\patcher.js")
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

$resources = Find-DiscordResources

if ($Uninstall) {
    $origPatcher = $null
    if (Test-Path $TargetJson) {
        try { $origPatcher = (Get-Content -Raw $TargetJson | ConvertFrom-Json).targetPatcher } catch {}
    }
    foreach ($res in $resources) {
        $appAsar = Join-Path $res "app.asar"
        $origAsar = Join-Path $res "_app.asar"
        if (Test-Path $origAsar) {
            if ($origPatcher -and (Test-Path $origPatcher)) {
                $pkgBytes = $Utf8NoBom.GetBytes('{"name":"discord","main":"index.js"}')
                $escaped = $origPatcher.Replace("\", "\\")
                $idxBytes = $Utf8NoBom.GetBytes("require(`"$escaped`");`n")
                $headerJson = "{`"files`":{`"package.json`":{`"size`":$($pkgBytes.Length),`"offset`":`"0`"},`"index.js`":{`"size`":$($idxBytes.Length),`"offset`":`"$($pkgBytes.Length)`"}}}"
                $jsonBytes = $Utf8NoBom.GetBytes($headerJson)
                $pad = (4 - ($jsonBytes.Length % 4)) % 4
                $headerDataSize = $jsonBytes.Length + $pad
                $headerObjSize = $headerDataSize + 4
                $headerTotalSize = $headerObjSize + 4
                $ms = New-Object System.IO.MemoryStream
                $bw = New-Object System.IO.BinaryWriter($ms)
                $bw.Write([uint32]4); $bw.Write([uint32]$headerTotalSize); $bw.Write([uint32]$headerObjSize); $bw.Write([uint32]$jsonBytes.Length)
                $bw.Write($jsonBytes); for ($i = 0; $i -lt $pad; $i++) { $bw.Write([byte]0) }
                $bw.Write($pkgBytes); $bw.Write($idxBytes); $bw.Flush()
                [System.IO.File]::WriteAllBytes($appAsar, $ms.ToArray())
                $bw.Dispose(); $ms.Dispose()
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
$patcher = Detect-ExistingPatcher $resources
if ($patcher) {
    $targetObj = @{ targetPatcher = $patcher } | ConvertTo-Json
    Write-Utf8NoBom $TargetJson $targetObj
    Write-Host "[CinemaCord] Cliente anterior detectado y conservado: $patcher"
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

foreach ($res in $resources) {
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
foreach ($cfgPath in @(
    (Join-Path $env:APPDATA "Vencord\settings\settings.json"),
    (Join-Path $env:APPDATA "Equicord\settings\settings.json")
)) {
    if (-not (Test-Path $cfgPath)) { continue }
    try {
        $raw = [System.IO.File]::ReadAllText($cfgPath, $Utf8NoBom).TrimStart([char]0xFEFF)
        $json = $raw | ConvertFrom-Json
        if (-not $json.plugins) { $json | Add-Member -NotePropertyName plugins -NotePropertyValue ([pscustomobject]@{}) -Force }
        if (-not $json.plugins.CinemaCord) {
            $json.plugins | Add-Member -NotePropertyName CinemaCord -NotePropertyValue ([pscustomobject]@{ enabled = $true }) -Force
        } else {
            $json.plugins.CinemaCord.enabled = $true
        }
        Write-Utf8NoBom $cfgPath ($json | ConvertTo-Json -Depth 20)
    } catch {
        Write-Warning "[CinemaCord] No se pudo actualizar $cfgPath (se dejó intacto): $_"
    }
}

if ($RestartDiscord) {
    $running = Get-Process -Name "Discord" -ErrorAction SilentlyContinue
    if ($running) {
        $running | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 1200
    }
    $updateExe = Join-Path $env:LOCALAPPDATA "Discord\Update.exe"
    if (Test-Path $updateExe) {
        Start-Process -FilePath $updateExe -ArgumentList "--processStart", "Discord.exe"
    }
}

Write-Host "[CinemaCord] Instalación completada sin BOM."
