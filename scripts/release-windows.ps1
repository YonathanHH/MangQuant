$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($env:OS -ne 'Windows_NT') { throw 'Run this on Windows x64.' }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ((Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version -ne $version -or
    !(Select-String -Path src-tauri/Cargo.toml -SimpleMatch ('version = "' + $version + '"') -Quiet)) {
    throw 'Synchronize the package, Cargo and Tauri versions.'
}
node scripts/notices.mjs
if ($LASTEXITCODE) { throw 'Dependency inventory failed.' }
npm.cmd run tauri -- build --bundles nsis -- --locked
if ($LASTEXITCODE) { throw 'Windows build failed.' }

& "$PSScriptRoot/stage-windows.ps1"
