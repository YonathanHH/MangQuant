# MangQuant

**Local roots. Global markets.**

MangQuant 1.0 is a local-first desktop terminal for quantitative research. Explore daily prices, test strategies and review risk with Rust, Tauri 2, React and TypeScript. The offline demo includes six IDX and four NASDAQ symbols with synthetic prices.

## Windows x64

1. Check the [release notes](CHANGELOG.md) and verify the setup file with PowerShell. Compare the digest to a trusted copy of SHA256SUMS.txt.
   ```powershell
   Get-FileHash .\MangQuant_1.0.0_x64-setup.exe -Algorithm SHA256
   ```
2. Run setup for your Windows account. The installer is unsigned. WebView2 may require an internet connection during setup.
3. Open **Markets**, press **Ctrl K** and search for a ticker. Click **+** beside **Watchlist** to connect a provider or import a CSV. The same controls are available in **Data sources**. Start with **Strategy Lab** to run a simulated backtest.

See [Contributing](CONTRIBUTING.md) for the development workflow and [Windows releases](docs/windows-release.md) for packaging and verification.

## Chart tools

Choose **Trendline** and click two different candles to place its anchors. Choose **Horizontal level** and click a price. Move the pointer for a live preview. Drag a trendline endpoint to shorten, extend or rotate it. Drag the middle to move the line, or drag a horizontal level to change its price. Press **Esc** to cancel. Select a drawing and press **Delete** to remove it. **Undo last drawing** reverses edits during the current instrument session. The left chevron collapses the tools and **Draw** restores them. Drawings are saved locally per instrument and source.

- **Fib** draws a Fibonacci retracement. Click the start of a move, then its end on a different candle. The first anchor is 100% and the second is 0%. The intermediate levels are 23.6%, 38.2%, 50%, 61.8% and 78.6%. Labels show the corresponding price and thin out when space is limited. Drag an endpoint to change the range or a level to move it.
- **Rectangle** marks a time and price range. Click opposite corners, then drag any corner to resize or the interior to move.
- **Text** places a note of up to 100 characters. Click a candle, enter the note and press Enter. Drag the label to move it or select it and choose **Edit text**.

The most recent 100 drawings per instrument and source are saved on this device. Annotations use candle dates and prices, so changing the time range may put them outside the visible chart.

**Pine editor** runs a small Pine Script syntax subset for price overlays. Start with `indicator("Name", overlay=true)`. Use one statement per line, standalone comments, OHLC inputs, variable assignments, `ta.sma`, `ta.ema`, `ta.highest`, `ta.lowest`, and `plot` with optional `title=` and `color=` arguments. Supported named colors include aqua, orange, blue, red, green, yellow, purple, and white. Hex RGB colors also work. **Load example** provides a working script. The last applied script stays on this device. TradingView strategies, external data requests, and arbitrary Pine code are outside this subset. [Pine overlay behavior](https://www.tradingview.com/pine-script-docs/faq/visuals/)

## Community ecosystem

- Import a reviewed provider manifest under **Data sources → Extensions**. The [Bitstamp example](examples/providers/bitstamp-daily.provider.json) adds a public daily crypto feed.
- Import or export entry and exit rules under **Strategy Lab → Build strategy**. The [breakout example](examples/strategies/daily-breakout.strategy.json) is a starting point.
- Find local setup, project structure and verification steps in [Contributing](CONTRIBUTING.md). See the [provider format](docs/provider-extensions.md) and [strategy format](docs/strategy-format.md) before publishing a file.

## Connect data

Open **Data sources** in the desktop app, select a provider and market, then choose a ticker and click **Fetch & open**. With Twelve Data or Alpha Vantage, save your own key first. Keys go into the operating system’s credential store. Linux requires a running Secret Service and the D-Bus development libraries at build time.

| Provider | Coverage in MangQuant |
| --- | --- |
| Yahoo Finance (unofficial) | IDX (`BBCA`), FX (`EUR/USD`), commodity futures (`GC=F`), crypto (`BTC/USD`) and US stocks (`AAPL`) |
| [Twelve Data](https://twelvedata.com/exchanges/xidx?group=reference) | Daily time series for the five market categories, subject to ticker and plan entitlements |
| [Alpha Vantage](https://www.alphavantage.co/documentation/) | US stocks and FX |

**Library** opens, refreshes or removes snapshots. Refresh is manual and replaces the matching snapshot after a successful fetch. A failed fetch leaves the saved data available offline. The chart shows its provider, latest bar date and save time. Daily bars may be delayed or incomplete. Futures symbols can represent rolling contracts. Each source retains its own price history and conventions. Check your provider’s terms before caching data.

Under **Import CSV**, set the market, ticker and currency, select a UTF-8 file, and click **Preview CSV** before saving. Use comma-separated `date,open,high,low,close` headers with optional `volume`. Dates use `YYYY-MM-DD`. Supply 2–25,000 unique daily rows and keep the file below 5 MB. Imports are sorted by date.

## Decision Engine

Run a strategy against a saved provider or CSV instrument in **Strategy Lab**. Completed runs are archived automatically in SQLite with their source snapshot, strategy rules, fees, slippage, and performance metrics. **Decision report** opens that run in **Decisions**. The board reads the 200 most recent archived runs. Demo and legacy replays stay in Strategy Lab.

Runs are ranked against others with the same actual test dates, quote currency, fee and slippage rates. Tied scores favor higher net return, lower drawdown, then more closed trades. The default screens require 10 closed trades, at least 0% net return and at most 25% drawdown. Edit those thresholds and select **Apply limits** to review them. Every qualified run also needs the original market snapshot version and a latest cached bar no more than seven days old. Rerun a strategy after refreshing its source.

| Score component | Maximum points | Calculation |
| --- | --- | --- |
| Net return | 30 | 0 points at 0% return, rising linearly to 30 at +20% |
| Backtest drawdown | 25 | 25 points at 0% drawdown, falling linearly to 0 at 25% |
| Closed trades | 10 | Rises linearly to 10 points at 30 trades |
| Current technical alpha | 15 | Maps the latest −100 to +100 alpha score onto 0 to 15 |
| Current macro regime | 10 | Starts at 5 and adds or subtracts 2.5 each for the growth and inflation directions. IDX uses Indonesia and US stocks use the US regime. |
| Current portfolio risk | 10 | Uses the larger of the instrument’s portfolio weight divided by 35% and one-year fixed-holdings drawdown divided by 30% as a penalty, capped at 10 points |

The technical, macro and portfolio components use their neutral midpoint when evidence is missing, stale or unavailable. The report marks partial evidence and explains each input. Qualification uses historical simulation results. Current context describes the cached market and portfolio, and stays separate from the simulated results. Scores are research heuristics for comparing runs.

## Portfolio & Risk

Fetch or import daily market snapshots under **Data sources**. Open **Portfolio** → **Edit holdings** to name the portfolio, set a base currency and cash balance, and add positive quantities of saved instruments. An optional average cost shows the price return in the instrument’s quote currency. The app stores the current holdings and FX choices in local SQLite.

For foreign positions, save the matching FX pair and select it under **Currency conversions**. For example, an IDR portfolio holding AAPL can use a saved USD/IDR snapshot. The inverse pair also works. Holdings show the dates of the latest available price and FX closes. Marks older than seven days are flagged. Missing prices or FX marks leave the position unvalued and suppress portfolio weights, concentration and stress results until coverage is complete.

- **Exposure** shows market and quote-currency weights, including cash. Concentration shows the largest and top-three positions as shares of invested value, and the Herfindahl–Hirschman index on a 0–10,000 scale.
- **Drawdown** replays the current quantities and cash across dates with common price and FX coverage. It uses closes known on or before each date and carries marks forward for up to seven days. Longer gaps restart the replay from the most recent continuous segment. This is a current-allocation analysis. It does not track past trades, deposits, withdrawals, dividends, or realized returns.
- **Stress test** applies configurable market price and foreign-currency shocks simultaneously. Price and FX effects multiply and base-currency cash stays fixed. The illustrative Risk-off preset can be edited. The report shows both portfolio and position-level changes.

## Macro Intelligence

Open **Macro**, choose Indonesia or the United States, and use **Refresh macro**. Successful series and calendar feeds are cached independently in SQLite and remain available when a refresh fails or the network is unavailable.

| Economy | Indicators | Calendar |
| --- | --- | --- |
| Indonesia | [BPS CPI inflation via Bank Indonesia](https://www.bi.go.id/id/statistik/indikator/data-inflasi.aspx), [BI-Rate](https://www.bi.go.id/en/statistik/indikator/BI-Rate.aspx), OECD real GDP growth and BIS real effective exchange rate through FRED | [Bank Indonesia policy meetings and statistical releases](https://www.bi.go.id/en/publikasi/Kalender/Default.aspx) |
| United States | CPI inflation, real GDP growth, monthly effective federal funds rate, unemployment and core PCE inflation through FRED | CPI, Employment Situation, GDP, and Personal Income and Outlays scheduled release dates through FRED |

Use **Set FRED key** to save your personal key in the operating system’s credential store. Indonesia’s Bank Indonesia feeds are keyless. FRED coverage requires a user key. This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis. [FRED API keys](https://fred.stlouisfed.org/docs/api/api_key.html) · [FRED API Terms of Use](https://fred.stlouisfed.org/docs/api/terms_of_use.html)

The regime label combines real GDP growth and the change in year-over-year CPI inflation. Growth of at least +0.25% quarter over quarter is expanding and growth of −0.25% or lower is contracting. Changes of at least ±0.20 percentage points versus the preceding month classify inflation as rising or easing. Policy rates compare with the most recent available observation on or before three months earlier, provided it is within 45 days of that reference date. A move of at least ±0.25 percentage points is labeled higher or lower. Policy rates are reported separately.

The view shows each input and comparison period, with incomplete or stale inputs called out. It uses current available observations, which may be revised. Calendar dates can change and are shown in the source economy’s local time. The calendar covers the listed feeds and does not include forecasts or release outcomes.

## Strategy Lab

Select a saved instrument in **Markets**, then open **Strategy Lab** → **Build strategy**. Combine up to six entry conditions and six exit conditions using **All** or **Any**. Compare the close with SMA, EMA or prior price extremes, or compare an RSI or a lookback return with a threshold. Use **Above**, **Below**, or a crossing comparison. The builder includes a daily breakout preset.

Choose a date range, starting capital in the instrument’s quote currency, and a fee and slippage in basis points per side. One hundred basis points equal one percent. Historical bars before the start date warm up indicators. Signals use the close and fill at the next available open in the selected range. The simulation uses one long position at a time and invests available cash in fractional units. Fees reduce cash by their share of executed notional. Slippage raises entry prices and lowers exit prices. Open positions are valued at the final close, without hypothetical exit costs. Orders awaiting a fill at the end are marked pending.

The report shows net return, maximum drawdown measured on daily marked equity, fees, modeled slippage, and closed-trade win rate. Select a trade to locate its fills on the chart. Switch to **Equity curve** to see the account value over time. The legacy breakout replay remains available.

**Draft with AI** sends the strategy description to your selected inference profile. MangQuant validates the returned rule schema and opens an editable draft. Review the conditions and choose **Run backtest** to simulate it. Drafting uses the description alone. Asking Mang AI about a completed backtest includes the active report summary and selected trade in its context preview. Unsaved drafts stay in the session. Backtests on saved market snapshots are archived in Decisions.

## Quantitative research

Open **Research** to screen the instruments in **Saved markets**. The **Demo** universe is synthetic and separate. Filter by symbol, market, source or signal bias. Sort by alpha score, 20-session return, RSI or relative volume. Each row shows the date of its latest cached bar. Use **Open chart** to view the instrument with EMA overlays, or select Bollinger Bands from the chart toolbar.

The Rust engine calculates EMA 20/50, RSI 14, MACD 12/26/9, ATR 14, Bollinger Bands (20 sessions, two population standard deviations), 20-session close return, and latest volume divided by the prior 20-session mean. EMAs start from a simple average. RSI and ATR use Wilder smoothing. Missing volume leaves relative volume blank. Periods count observed daily bars.

The alpha score sums four rule votes worth 25 points each. Each rule contributes +1, 0 or −1 for EMA trend, RSI momentum, MACD direction or a close outside the prior 20-bar range. The detail panel shows each comparison and its actual inputs. Scores require 50 bars, range from −100 to +100, and use ±50 as their bullish and bearish thresholds. The score measures technical agreement on the snapshot. The newest provider bar can still be forming.

## Mang AI

Mang AI renders Markdown headings, lists, emphasis, code and scrollable tables. Embedded HTML and remote images are disabled.

- **Auto-draft strategy** asks for testable daily entry and exit rules. A second request sends the recommendation back to the same model to create a structured draft. The builder opens for review when validation succeeds. Both requests may count toward your provider quota.
- **Draft from reply** sends one existing reply to its model for conversion. Use a recommendation with explicit, supported entry and exit rules. Check the assumptions before running a simulation.
- **Write Pine** converts a reply into a price overlay. **Pine editor → Write with Mang AI** generates a script from a prompt, or revises your current code. Clear **Include current script** to send the prompt alone. Check the selected endpoint before generating. Review the preview and select **Use in editor**, then **Apply to chart**. Only the supported Pine subset is accepted.

Open **Mang AI** and add an inference profile. The Ollama preset uses `http://localhost:11434/v1`. Start Ollama and enter the exact ID of a model installed there. For hosted or self-hosted OpenAI-compatible services, enter the API base URL, model ID and any required key. MangQuant appends `/chat/completions`. Remote endpoints use HTTPS. [Ollama chat completions](https://docs.ollama.com/api/openai-chat-completions)

Open the context disclosure above the question box to review what is sent. Markets sends a summary of the visible chart range. Strategy Lab also sends the simulation rules, recorded results, recent trades and the selected trade. **Send** normally makes one request to the displayed endpoint. Follow-up questions are independent and use the current selection. Replies are shown for the current panel session. Profile settings are stored locally and keys are saved in the OS credential store.

## Explore

- Press Ctrl+K to find an instrument. Use the star to save favorites on this device.
- Drag to pan, scroll to zoom and hover to inspect price and volume. Use SMA 20 to overlay a trailing average.
- In Strategy Lab, click a row to see the corresponding entry and exit. The ledger always covers the complete sample. Changing the chart range only changes the viewport.
- The long-only rule enters after a close above the prior 20 highs and exits after a close below the prior 10 lows. Fills use the next open. Per-trade returns exclude fees and slippage. Any open trade is marked at the last close.

## Develop

Install Node.js 24, stable Rust and the platform build dependencies for Tauri 2. Run the following from the repository root.

```sh
npm ci
npm run desktop
```

On this Windows workstation, use the included PowerShell helper for the MSYS2 MinGW toolchain. It sets process-local environment variables for the installed GNU Rust toolchain and bundled linker.

```powershell
. ./scripts/windows-gnu.ps1
npm run desktop
```

For a browser preview use `npm run dev` and open http://localhost:1420. The browser uses a checked-in snapshot from the same Rust generator called by the desktop app. Regenerate it after research changes with `cargo run --manifest-path src-tauri/Cargo.toml --example preview` from the root.

## Verify

- `npm run build` type-checks and bundles the UI.
- `npm test` runs Rust tests.
- `npm run test:ui` runs the Edge suite with a local preview.
- `npm run tauri build -- --no-bundle` builds a release binary. On Windows GNU keep WebView2Loader.dll with the executable.

## License

Original MangQuant code is available under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and the [dependency inventory](THIRD-PARTY-NOTICES.txt). The supplied brand assets and external data retain their separate rights. The OneAlpha legacy folder is excluded from the source archive and is unnecessary to run or build the app.

## Credits

The supplied brand kit contains the mark and theme tokens. TradingView Lightweight Charts™ © TradingView, Inc. [TradingView](https://www.tradingview.com/) · [Lightweight Charts](https://github.com/tradingview/lightweight-charts). Space Grotesk and JetBrains Mono are bundled locally via Fontsource.
