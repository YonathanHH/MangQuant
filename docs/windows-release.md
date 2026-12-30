# Windows release checklist

Target Windows x64 with the per-user NSIS setup. Keep the application identifier stable across upgrades. This repository builds unsigned packages and does not publish them.

## Build and test

Use Node 24, npm, Edge, WebView2, PowerShell, Windows tar, and a Rust x64 toolchain with its Windows build dependencies. The tested GNU setup uses MSYS2 MinGW at C:\msys64\mingw64 and the rustup stable-x86_64-pc-windows-gnu toolchain. The helper configures only the current shell. First-time builds need network access to fetch dependencies and NSIS.

1. Update package.json, package-lock.json, Cargo.toml, Cargo.lock and tauri.conf.json together. Review the changelog and notices.
2. In a clean checkout run the following. Omit the helper for a configured MSVC environment.

```powershell
. ./scripts/windows-gnu.ps1
npm ci
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
npm test
npm run test:ui
npm run release:windows
```

The two optional Rust integration tests use a temporary credential entry and live providers with public demo credentials. Run them with `npm test -- -- --ignored --nocapture`. Record network errors separately from offline failures.

## Verify the candidate

Use a test account with no existing MangQuant installation. Install the setup from `release/v1.0.0-r4`. Check the publisher, version, WebView2 loader on GNU builds, and installed license files. Run the following from the checkout against the installed executable.

```powershell
node scripts/smoke-windows.mjs "$env:LOCALAPPDATA\MangQuant\mangquant.exe"
```

Append `--ai` to test formatted replies, strategy conversion and Pine assistance against a loopback fixture. That optional check adds a temporary keyless profile and removes it afterward.

This launches a temporary debugging session and WebView profile. The desktop app still uses the account's normal local database. The test previews synthetic CSV, exercises charts and a demo simulation, validates both JSON examples and reads local workspaces. It does not refresh providers. Close the app and verify removal through Windows Settings. Preserve existing app data unless deliberately testing deletion with disposable data.

Before publishing, inspect the source ZIP for secrets, legacy material and user data. Build it in a clean directory. Review third-party terms and rights to distribute the supplied brand assets. The dependency inventory includes package metadata and available top-level notice files. It is not a license audit. If signing the Windows binaries, sign before computing the final hashes. Compare the published files with SHA256SUMS.txt. Publish the installer, source ZIP, release notes, notices and checksums together under the matching version tag.
