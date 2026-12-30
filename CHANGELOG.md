# MangQuant 1.0.0

Windows x64 • Revision 4 • Apache-2.0

## Mang AI

- Read formatted replies with bold text, tables, lists, headings and code.
- Turn recommendations into editable Strategy Lab rules with **Draft from reply**. Optional **Auto-draft strategy** requests the rules automatically after a recommendation. This uses two inference requests.
- Use **Write Pine** on a reply, or open **Write with Mang AI** in the Pine editor to generate or revise a supported price overlay. You choose when to apply it.

Review generated rules and scripts before use. The model can make mistakes. Unsupported strategies and Pine features may be rejected.

## Chart tools from revision 3

- **Fib** draws seven price levels between two anchors, in either direction.
- **Rectangle** highlights chart regions with a translucent fill and four resize handles.
- **Text** adds editable notes at a candle and price.

Move, undo or delete these drawings from the existing chart workspace. The toolbar stays on one row during placement so the chart does not shift. Drawings from earlier revisions are preserved. Older builds do not understand these new tools and may discard new shapes when saving changes.

## Watchlist and drawing updates from revision 2

- Open providers and CSV import with **+** next to Watchlist.
- Preview drawings as you place them. Drag either end of a trendline to resize it or drag the line itself to reposition it. Horizontal levels can be dragged vertically.
- Select a drawing to delete it, press Escape to cancel a drag, or undo an edit from the toolbar. Collapse the toolbar with the left chevron and reopen it with **Draw**.

The app version stays at 1.0.0. Download the installer and checksums together from **v1.0.0-r4**. If Windows setup detects the same version, choose the reinstall option. Existing chart drawings use the same storage format.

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
