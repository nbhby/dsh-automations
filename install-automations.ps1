# ============================================================
#  install-automations.ps1 - install/remove the DIY dsh-automations
#  plugin (Codex-style automations: GitHub events + cron, agent
#  dispatch, report-back, settings-page UI, durable state).
#
#  Usage:
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1          # install
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -Remove  # remove
#
#  What it does:
#    1. Copies .\dsh-automations\ into every DSH node_modules/@deepseek-ai
#       store (npx cache + ~/.dsh/profiles shared store, both).
#    2. Inserts the `automations` row into ~/.dsh/profiles/web/cordis.patch.yml.
#  Afterwards: restart dsh web (close the launcher window, rerun the launcher bat).
# ============================================================
[CmdletBinding()]
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'dsh-automations'
$patchFile = Join-Path $env:USERPROFILE '.dsh\profiles\web\cordis.patch.yml'
$rowId = 'automations'

# The exact patch block this installer owns (matched verbatim on remove).
$block = @"

# ============================================================
# DIY: Codex-style automations (dsh-automations)
# GitHub events (webhook + polling) and cron triggers dispatch a
# subagent per matching rule; results can be posted back to GitHub.
# Source and installer: $PSScriptRoot (install-automations.ps1)
# Remove this row to disable the feature (no other files change).
# ============================================================
- insert:
    - id: automations
      name: '@deepseek-ai/dsh-automations'
"@

function Write-Step($m) { Write-Host "[diy] $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "[diy] $m" -ForegroundColor Green }
function Write-Err($m)  { Write-Host "[diy] $m" -ForegroundColor Red }

# Locate every installed dsh CLI node_modules/@deepseek-ai directory.
$stores = @()
Get-ChildItem (Join-Path $env:LOCALAPPDATA 'npm-cache\_npx\*\node_modules\@deepseek-ai') -Directory -ErrorAction SilentlyContinue |
    Where-Object {
        $hasDsh = Test-Path (Join-Path $_.FullName 'dsh')
        $hasBase = Test-Path (Join-Path $_.FullName 'dsh-base')
        $hasDsh -or $hasBase
    } |
    ForEach-Object { $stores += $_.FullName }
$profileStore = Join-Path $env:USERPROFILE '.dsh\profiles\node_modules\@deepseek-ai'
if (Test-Path $profileStore) { $stores += $profileStore }
$stores = $stores | Select-Object -Unique

if ($Remove) {
    # ---- remove ----
    foreach ($store in $stores) {
        $target = Join-Path $store 'dsh-automations'
        if (Test-Path $target) {
            Remove-Item $target -Recurse -Force
            Write-Ok "removed $target"
        }
    }
    if (Test-Path $patchFile) {
        $patch = Get-Content $patchFile -Raw
        if ($patch -match [regex]::Escape($block)) {
            $patch = $patch.Replace($block, '')
            $patch = $patch -replace '(?m)^[ \t]*\r?\n{2,}$', "`r`n"
            Set-Content -Path $patchFile -Value $patch -Encoding UTF8 -NoNewline
            Write-Ok "removed row from $patchFile"
        } else {
            Write-Step "no automations row found in $patchFile (skipped)"
        }
    }
    Write-Ok 'Done. Restart dsh web to apply.'
    exit 0
}

# ---- install ----
if (-not (Test-Path (Join-Path $src 'package.json'))) { Write-Err "package source not found: $src"; exit 1 }
if (-not (Test-Path $patchFile)) { Write-Err "profile patch not found: $patchFile"; exit 1 }

foreach ($store in $stores) {
    $target = Join-Path $store 'dsh-automations'
    if (Test-Path $target) { Remove-Item $target -Recurse -Force }
    Copy-Item $src $target -Recurse -Force
    Write-Ok "deployed -> $target"
}
if ($stores.Count -eq 0) { Write-Err 'no DSH node_modules store found; deploy manually'; exit 1 }

$patch = Get-Content $patchFile -Raw -ErrorAction SilentlyContinue
if ($patch -match 'id: automations') {
    Write-Ok 'cordis.patch.yml already contains the automations row, skipping'
} else {
    Add-Content -Path $patchFile -Value $block -Encoding UTF8
    Write-Ok "mounted automations row -> $patchFile"
}

Write-Ok ''
Write-Ok 'Install done. Restart dsh web (close the launcher window, rerun the launcher bat) to activate.'
