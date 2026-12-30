$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
if ($env:OS -ne 'Windows_NT') { throw 'Run this on Windows x64.' }
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$dir = "release/v$version"
if ($version -eq "1.0.0") { $dir += "-r4" }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$setup = "MangQuant_${version}_x64-setup.exe"
Copy-Item -LiteralPath "src-tauri/target/release/bundle/nsis/$setup" -Destination $dir
$files = @('CHANGELOG.md','CONTRIBUTING.md','README.md','LICENSE','NOTICE','THIRD-PARTY-NOTICES.txt')
Copy-Item -LiteralPath $files -Destination $dir
$archive = "MangQuant-$version-source.zip"
# Keep local state, credentials, legacy material and build outputs outside the source release.
$source = @('.gitignore','package.json','package-lock.json','index.html','tsconfig.json','playwright.config.ts',
    'src','public','scripts','tests','docs','examples','brand-identity-kit/developer/brand-tokens.json',
    'src-tauri/build.rs','src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/tauri.conf.json',
    'src-tauri/src','src-tauri/examples','src-tauri/icons') + $files
tar.exe -a -cf "$dir/$archive" --exclude='.env*' --exclude='*.sqlite*' --exclude='*.pem' --exclude='*.key' @source
if ($LASTEXITCODE) { throw 'Source archive failed.' }
@($setup,$archive) + $files | ForEach-Object {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path "$dir/$_").Path)
        $hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
    "$hash  $_"
} | Set-Content -Encoding ascii "$dir/SHA256SUMS.txt"
Write-Output "Prepared $dir"

