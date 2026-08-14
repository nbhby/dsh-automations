# ============================================================
#  install-automations.ps1 - one-shot install/remove for the
#  @dsh-external/dsh-automations bundle on any Windows user.
#
#  Usage:
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1            # install
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -Remove    # remove
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -Profile tui
#    powershell -NoProfile -ExecutionPolicy Bypass -File install-automations.ps1 -UseFallback
#
#  Strategy (official first):
#    1. Locate the `dsh` CLI (PATH, then the npx cache), and `pnpm`
#       (PATH, then corepack). Run:
#           dsh plugin --profile <name> add <this-package>
#       pnpm installs the package into the profile, and `dsh plugin`
#       reconciles `dsh.profile.bundles` so the bundle layer mounts
#       automatically (its cordis.patch.yml inserts the plugin row).
#    2. Fallback (no pnpm / explicit -UseFallback): copy the package
#       into the profile's node_modules/@dsh-external and append the
#       insert row to the profile's cordis.patch.yml.
#  Afterwards: restart dsh web.
# ============================================================
[CmdletBinding()]
param(
    [string]$Profile = 'web',
    [switch]$Remove,
    [switch]$UseFallback,
    [string]$DshBin = ''
)

# Keep going across native-command stderr noise (npm notices etc.); every
# critical step checks $LASTEXITCODE explicitly.
$ErrorActionPreference = 'Continue'
$PackageName = '@dsh-external/dsh-automations'
# Locate the package itself: the script may live inside the package (cloned
# repo) or beside it (workspace layout).
$src = $PSScriptRoot
if (-not (Test-Path (Join-Path $src 'package.json'))) {
    $candidate = Join-Path $PSScriptRoot 'dsh-automations'
    if (Test-Path (Join-Path $candidate 'package.json')) { $src = $candidate }
}

function Write-Step($m) { Write-Host "[diy] $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "[diy] $m" -ForegroundColor Green }
function Write-Err($m)  { Write-Host "[diy] $m" -ForegroundColor Red }

# --- locate dsh home (works for any Windows user name) ---
function Get-DshHome {
    if ($env:DSH_HOME -and (Test-Path $env:DSH_HOME)) { return $env:DSH_HOME }
    $dshDefault = Join-Path $env:USERPROFILE '.dsh'
    if (Test-Path $dshDefault) { return $dshDefault }
    return $dshDefault
}

# --- locate the dsh CLI as an invocation array, e.g. @('node', $binJs) or
#     @('pnpm', 'dsh') for a git-clone (source checkout) deployment ---
function Find-DshInvoke {
    if ($DshBin) {
        if ($DshBin -eq 'pnpm-dsh' -or $DshBin -eq 'pnpm dsh') { return @('pnpm', 'dsh') }
        if ($DshBin -like '*.js' -and (Test-Path $DshBin)) { return @('node', $DshBin) }
        return @($DshBin)
    }
    $cmd = Get-Command dsh -ErrorAction SilentlyContinue
    if ($cmd) { return @('dsh') }
    $candidates = @()
    Get-ChildItem (Join-Path $env:LOCALAPPDATA 'npm-cache\_npx\*\node_modules\@deepseek-ai\dsh\lib\bin.js') -ErrorAction SilentlyContinue |
        ForEach-Object { $candidates += $_.FullName }
    foreach ($c in $candidates) { if (Test-Path $c) { return @('node', $c) } }
    # git-clone deployment: running from inside a deepseek-harness checkout
    $dir = Get-Location
    for ($i = 0; $i -lt 4; $i++) {
        $hasWorkspace = Test-Path (Join-Path $dir 'pnpm-workspace.yaml')
        $hasStore = Test-Path (Join-Path $dir 'node_modules\.pnpm')
        $pnpmOnPath = [bool](Get-Command pnpm -ErrorAction SilentlyContinue)
        if ($hasWorkspace -and $hasStore -and $pnpmOnPath) { return @('pnpm', 'dsh') }
        $dir = Split-Path $dir -Parent
        if (-not $dir) { break }
    }
    return $null
}

# --- ensure pnpm is reachable on PATH (corepack, then npm -g, both user-writable) ---
function Ensure-Pnpm {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) { return $true }
    $corepack = Get-Command corepack -ErrorAction SilentlyContinue
    if ($corepack) {
        Write-Step 'pnpm missing; trying corepack shims'
        try {
            & $corepack.Source enable pnpm 2>&1 | Out-Null
        } catch {
            Write-Step "corepack enable failed: $($_.Exception.Message)"
        }
        if (Get-Command pnpm -ErrorAction SilentlyContinue) { return $true }
    }
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if ($npm) {
        Write-Step 'pnpm still missing; installing pnpm globally via npm (user dir, no admin needed)'
        & $npm.Source install -g pnpm 2>&1 | Out-Null
        # npm -g writes into %APPDATA%\npm; refresh PATH for the current process.
        $npmBin = Join-Path $env:APPDATA 'npm'
        $hasPnpmCmd = Test-Path (Join-Path $npmBin 'pnpm.cmd')
        if ($hasPnpmCmd -and $env:PATH -notlike "*$npmBin*") {
            $env:PATH = "$npmBin;$env:PATH"
        }
        $installOk = ($LASTEXITCODE -eq 0)
        $pnpmNow = Get-Command pnpm -ErrorAction SilentlyContinue
        if ($installOk -and $pnpmNow) { return $true }
        Write-Step 'npm install -g pnpm failed'
    }
    return $false
}

$dshHome = Get-DshHome
$profileDir = Join-Path $dshHome "profiles\$Profile"
$patchFile = Join-Path $profileDir 'cordis.patch.yml'

# The exact fallback patch block this installer owns (matched verbatim on remove).
$block = @"

# ============================================================
# DIY fallback row for dsh-automations ($PackageName)
# Prefer the official path: dsh plugin --profile $Profile add .
# Remove this row to disable the feature (no other files change).
# ============================================================
- insert:
    - id: automations
      name: '$PackageName'
"@

if ($Remove) {
    $dshInvoke = Find-DshInvoke
    if ($dshInvoke -and (Ensure-Pnpm)) {
        Write-Step "removing via dsh plugin (profile $Profile)"
        & $dshInvoke[0] @($dshInvoke[1..($dshInvoke.Count - 1)]) plugin --profile $Profile remove $PackageName 2>&1 | Out-Host
        if ($LASTEXITCODE -eq 0) { Write-Ok "removed via dsh plugin" }
        else { Write-Step "dsh plugin remove failed ($LASTEXITCODE); cleaning fallback artifacts" }
    }
    $fallbackDir = Join-Path $profileDir "node_modules\@dsh-external\dsh-automations"
    if (Test-Path $fallbackDir) {
        Remove-Item $fallbackDir -Recurse -Force
        Write-Ok "removed fallback copy $fallbackDir"
    }
    if (Test-Path $patchFile) {
        $patch = Get-Content $patchFile -Raw
        if ($patch -match [regex]::Escape($block)) {
            $patch = $patch.Replace($block, '')
            Set-Content -Path $patchFile -Value $patch -Encoding UTF8 -NoNewline
            Write-Ok "removed fallback row from $patchFile"
        } else {
            Write-Step "no fallback row found in $patchFile (skipped)"
        }
    }
    Write-Ok "Done. Restart dsh web to apply."
    exit 0
}

# ---- install ----
if (-not (Test-Path (Join-Path $src 'package.json'))) { Write-Err "package source not found: $src"; exit 1 }

$dshInvoke = Find-DshInvoke
if (-not $dshInvoke) { Write-Err 'dsh CLI not found (PATH / npx cache / current checkout); pass -DshBin <node bin.js path|pnpm-dsh>, or fall back with -UseFallback' }

if ($dshInvoke -and -not $UseFallback -and (Ensure-Pnpm)) {
    # pnpm links a LOCAL DIRECTORY dependency (link:) straight to the source,
    # and Node ESM resolves through that link to the source tree, where
    # @deepseek-ai/* cannot be found. Packing a tarball first makes pnpm copy
    # the package into the profile's .pnpm virtual store, so runtime imports
    # resolve against the profile node_modules exactly like a registry/GitHub
    # install. GitHub/registry specs are passed through verbatim.
    $spec = $src
    $packTgz = $null
    $isLocalDir = Test-Path (Join-Path $src 'package.json')
    $isRemoteSpec = ($src -match '^(github:|git\+|https?://|@|file:|link:)')
    if ($isLocalDir -and -not $isRemoteSpec) {
        $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
        if (-not $npmCmd) { Write-Step 'npm not found; falling back to manual copy'; $spec = $null }
        else {
            $packDir = Join-Path $env:TEMP "dsh-automations-pack-$PID"
            New-Item -ItemType Directory -Path $packDir -Force | Out-Null
            Write-Step "packing tarball: npm pack --pack-destination $packDir"
            & $npmCmd.Source pack $src --pack-destination $packDir 2>&1 | Out-Null
            $packTgz = Get-ChildItem $packDir -Filter '*.tgz' | Select-Object -First 1
            if (-not $packTgz) { Write-Step 'npm pack produced no tarball; falling back to manual copy'; $spec = $null }
            else { $spec = $packTgz.FullName; Write-Step "tarball: $spec" }
        }
    }
    if ($spec) {
        Write-Step "installing via dsh plugin (profile $Profile)"
        & $dshInvoke[0] @($dshInvoke[1..($dshInvoke.Count - 1)]) plugin --profile $Profile add $spec 2>&1 | Out-Host
        if ($LASTEXITCODE -eq 0) {
            Write-Ok "installed via dsh plugin (bundle layer auto-mounted)"
            Write-Ok "Done. Restart dsh web to apply."
            exit 0
        }
        Write-Step "dsh plugin add failed ($LASTEXITCODE); falling back to manual copy"
    }
} elseif (-not $dshInvoke) {
    Write-Step 'continuing with manual copy fallback'
} else {
    Write-Step 'pnpm unavailable; continuing with manual copy fallback'
}

# ---- fallback: manual copy + patch row ----
$store = Join-Path $profileDir 'node_modules\@dsh-external'
New-Item -ItemType Directory -Path $store -Force | Out-Null
$target = Join-Path $store 'dsh-automations'
if (Test-Path $target) { Remove-Item $target -Recurse -Force }
Copy-Item $src $target -Recurse -Force -Exclude '.git'
Write-Ok "copied -> $target"

$patch = Get-Content $patchFile -Raw -ErrorAction SilentlyContinue
if ($patch -match 'id: automations') {
    Write-Ok "cordis.patch.yml already contains the automations row, skipping"
} else {
    Add-Content -Path $patchFile -Value $block -Encoding UTF8
    Write-Ok "mounted automations row -> $patchFile"
}

Write-Ok ''
Write-Ok 'Install done (fallback mode). Restart dsh web to apply.'
