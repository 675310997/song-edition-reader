# Lumina Folio (寰宇书阁) — one-click Windows launcher.
# Builds the app if the compiled bundles are missing, then starts Electron.
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$mainBundle = Join-Path $repoRoot 'dist-electron\main.cjs'
$rendererIndex = Join-Path $repoRoot 'dist\index.html'

if (-not (Test-Path $mainBundle) -or -not (Test-Path $rendererIndex)) {
    Write-Host '[launch] Compiled bundles missing, running npm.cmd run build ...'
    Push-Location $repoRoot
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "npm.cmd run build failed with exit code $LASTEXITCODE" }
    }
    finally {
        Pop-Location
    }
}

$electronExe = Join-Path $repoRoot 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
    throw "Electron executable not found: $electronExe (run npm.cmd install first)"
}

Write-Host '[launch] Starting Lumina Folio ...'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
& "$repoRoot\node_modules\electron\dist\electron.exe" "$repoRoot"
exit $LASTEXITCODE