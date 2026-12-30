# Contributing to MangQuant

MangQuant is a Tauri desktop application. Rust handles market adapters, SQLite, simulations, research, and inference requests. React and TypeScript render the desktop workspace. The browser preview supports demo charts and is useful for UI changes. File dialogs, local persistence, credential storage, and Rust simulations require the desktop build.

## Set up your workspace

Install Node.js 24, stable Rust, and the platform build dependencies for Tauri 2. Run the following from the project root.

```sh
npm ci
npm run desktop
```

For the Windows GNU setup used in this workspace, run `. ./scripts/windows-gnu.ps1` in PowerShell before building. For a UI-only browser preview, use `npm run dev`. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

| Area | Entry points |
| --- | --- |
| Desktop commands | `src-tauri/src/main.rs` |
| Market snapshots and provider extensions | `src-tauri/src/market.rs`, `src-tauri/src/market/extensions.rs` |
| Strategy evaluation and sharing | `src-tauri/src/strategy.rs`, `src-tauri/src/strategy/share.rs` |
| Workspaces and connection screens | `src/` |
| Theme and assets | `brand-identity-kit/` |

## Share a provider or strategy

- Add a provider manifest with a stable ID, documented endpoint, and sample response or synthetic fixture. Use the [provider manifest guide](docs/provider-extensions.md).
- Export a strategy from Strategy Lab and share its JSON. Include the intended market, timeframe, and backtest assumptions in your notes. Use the [strategy file guide](docs/strategy-format.md).
- For an existing provider or rule change, describe any behavior that can change a cached value or backtest result. Keep credentials, private portfolios, and restricted datasets out of changes and examples.

## Verify a change

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
npm test
npm run build
```

Run `npm run test:ui` with Microsoft Edge installed. Playwright starts or reuses the preview on localhost port 1420. Use a clean preview of this checkout. For native changes also run the [Windows smoke test](docs/windows-release.md). Check charts at 940 × 660 and at a normal desktop size.

## Before opening a pull request

1. Start from a short-lived branch. Describe the problem, reproduction steps, and how the change affects saved data, signal calculations or simulated fills.
2. Include a regression test. Prefer deterministic Rust fixtures for calculations and Playwright for interactions. Keep both lockfiles current and refresh dependency notices with `node scripts/notices.mjs` after changing dependencies.
3. For adapters, verify that a failed refresh preserves the last saved snapshot. For strategy files, verify import, review and simulation. Include redacted screenshots for visual changes.
4. Include test commands and results, limitations and any migration steps. Update the user guide and changelog for visible changes.

Original contributions are accepted under Apache-2.0. Submit only work you have permission to share. Never include personal credentials, private portfolios, vendor datasets, local databases, OneAlpha legacy files or unrelated brand materials.

## Reporting issues

Include the app version, Windows version, workspace, expected behavior and a minimal synthetic example. Remove API keys, headers, personal paths and account information from logs and screenshots. For sensitive vulnerabilities, use the hosting platform’s private vulnerability reporting feature if available or contact the maintainers privately. Keep secrets and exploit details out of public issues.
