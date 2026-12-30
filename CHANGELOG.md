# MangQuant 1.0.0

First stable Windows x64 release • Apache-2.0

## Start here

Run `MangQuant_1.0.0_x64-setup.exe` to install for the current user. Setup may need internet access to install the Microsoft Edge WebView2 Runtime. This build is unsigned. Check the SHA-256 digest against a trusted copy of SHA256SUMS.txt before running setup.

Open **Markets** to explore the ten synthetic instruments offline. Press **Ctrl K** to find a ticker. For your own prices, use **Data sources → Import CSV** or set up a provider. Open **Strategy Lab → Build strategy** to test an idea. Only runs on saved snapshots enter **Decisions**.

## Included in 1.0

- Daily charts, watchlists, price overlays, trendlines and horizontal levels. The Pine editor accepts a limited overlay syntax.
- IDX, FX, commodities, crypto and US market research using connected providers, CSV and a local SQLite cache.
- Technical screening, explainable signals, Indonesian and US macro data, an economic calendar and regime analysis.
- Visual strategy rules, configurable fees and slippage, portfolio exposures, stress tests and ranked decision reports.
- Optional Mang AI with user-selected endpoints, models and credentials, including local Ollama.
- Community provider manifests, shareable strategy JSON and documented examples.

## Changes since 0.9.1

The header adapts to compact windows. Preferences now explains the data sources and keyboard shortcuts, and asks before clearing favorites. Invalid saved favorites recover on startup. Version labels and provider requests follow package metadata. Windows setup includes license and dependency notices.

## Upgrading and limitations

Close the old app before setup. The application identifier is unchanged. Back up the local data directory with the app closed before upgrading. Keep a copy of custom rules and original CSV files. A previous portable executable is separate from the installed copy. Remove the installed app through Windows Settings → Apps.

This is a research terminal with simulated trading. It does not route orders. Daily feeds can be delayed, rate-limited or unavailable. Demo prices are synthetic. Published results depend on data quality and assumptions. Review the context before sending it to an AI endpoint. External service credentials and data rights are separate from the software license.

Yahoo commodity futures now retain the daily candle when an appended live quote shares its exchange date. The instrument name indicates when that quote was excluded.
