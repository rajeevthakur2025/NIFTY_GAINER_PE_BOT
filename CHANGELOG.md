# Changelog

## [2026-12-17] - Environment-Only MStock Login
### Changed
- Removed the MStock credential, access-token, and OTP entry UI and stopped the header button from opening a dialog; it now starts login using server `.env` values.
- Removed direct-token and manual OTP verification routes. Automatic login uses `MSTOCK_TOTP_SECRET` and does not create an unauthenticated pending session when OTP is unavailable.
- Cleared old browser-stored MStock credentials and updated the setup guide for the header-based login flow.

## [2026-12-15] - Oracle TLS and mTLS Connection Test
### Added
- Added TLS and wallet-based mTLS choices to the Oracle connection smoke test. The server reads wallet location/password only from `.env`, validates required mTLS configuration, and never receives the wallet password from the browser.
- Added configuration tests for TLS options, mTLS wallet options, and missing or unsupported connection settings; no Oracle connection was attempted during validation.

## [2026-12-15] - MStock Market Data Downloader
### Added
- Added a dedicated Data Downloader tab for authenticated Type B intraday candles, historical candles, and LTP/OHLC quotes for NSE/NFO instruments selected from MStock ScripMaster.
- Added server-side allowlisting, instrument-token verification, interval/date/range validation, request/response inspection, and CSV/JSON exports. Order endpoints and arbitrary URLs are not available.
- Added a date-verified previous trading-session close beside each candle date and in candle CSV exports, sourced from an additional read-only MStock daily-history request; unavailable closes are left blank and the lookup request is exposed separately.
- Added focused tests for safe request construction and invalid parameters; no live MStock session or broker order was used for validation.

## [2026-12-15] - Historical Nifty 50 Opening-Gain Verification
### Added
- Added a date-selectable Live Monitor audit that fetches MStock Type B historical daily and one-minute candles for the configured 50-symbol universe and displays the 09:15 opening gap and full-day change as separate rankings.
- Included partial/unavailable statuses and CSV export for all 50 symbols; invalid, missing, wrong-date, future, or incomplete current-session values are not substituted. Historical constituent membership and provider timestamp certification remain limitations.
- Added focused coverage for gain calculations, candle validation, missing opening bars, and incomplete current-day sessions.

## [2026-12-15] - Type B-Only MStock Connection UI
### Changed
- Removed the unused Type A API selector from Configuration; MStock login and access-token flows now explicitly use Type B, which is also the only API type shown in Live Monitor.
- Updated the User Guide to reflect the Type B-only connection flow.

## [2026-12-15] - Configurable PE Opening-Drop Threshold
### Added
- Added a saved opening-drop threshold in Configuration, defaulting to `0.20%` and limited to `0.01–5.00%`.
- Applied the selected value consistently to PE Backtest, Live Monitor automatic paper entries, and server-side live-entry validation; each backtest result and CSV records the threshold used.
- Added custom-threshold boundary tests. No real broker orders were submitted.

## [2026-12-15] - PE Opening-Drop Trigger Adjustment
### Changed
- Lowered the shared underlying first-candle PE entry trigger from `0.50%` to `0.20%` for PE Backtest, Live Monitor paper entries, and server-side live-entry verification.
- Updated Live Monitor labels and user guidance; the separate option bid–ask spread limit remains `0.50%`.

## [2026-12-15] - Timestamped Live PE Depth Validation
### Changed
- Replaced the REST spread lookup in Live Monitor's live-entry path with a one-shot authenticated MStock Type B WebSocket Snap Quote subscription for the exact NFO PE token.
- Parse the documented binary Snap Quote packet and require a matching token, NFO exchange type, positive two-sided depth, a current-IST-date exchange timestamp no more than 5 seconds old, and a midpoint spread no greater than `0.50%`; the quote must still be fresh immediately before order submission.
- Keep `MSTOCK_LIVE_TRADING_ENABLED` disabled by default and fail closed on connection errors, timeouts, malformed packets, stale data, or missing depth. Existing position reconciliation and exit management are unchanged.
### Safety / Validation
- Updated Live Monitor status and setup guidance to explain the server gate, provider-supplied timestamp limitation, and possible market-order slippage.
- Added six focused Snap Quote packet and freshness tests. No authenticated MStock WebSocket session or broker order was used for validation.

## [2026-12-15] - Market Data Provenance Display and Stale-Value Hiding
### Changed
- Added persistent source/freshness notes to Live Monitor, Breakout Scanner, historical PE Backtest, Stock Short, Combination Matrix, and Market Database views; imported CSV source tags are explicitly identified as user supplied.
- Clear live candidate and rank displays when their latest validated candle is missing, from another IST date, future dated, or older than 120 seconds. Stale open-position marks and paper P&L are hidden and excluded from exports; stale paper square-off is rejected server-side.
- Corrected Live Monitor freshness validation to apply the age limit only to the latest candle, while still requiring every included candle to match the requested market date.
- PE Backtest now stops before archive calculations without an authenticated MStock session; missing provenance and price inputs are shown as unavailable instead of guessed zeroes/default symbols.
- Removed the prefilled example market-candle row from CSV import; failed queries and backtests clear old results rather than leaving them on screen.
### Validation
- Added freshness boundary tests for valid, expired, missing, future, and wrong-date timestamps; no broker order or destructive database operation was used.
- MStock provider timestamps cannot be independently certified by this app; source labels do not imply exchange certification.

## [2026-12-15] - Fail-Closed Market Data Validation
### Changed
- Breakout Scanner now uses current-date MStock Type B one-minute candles only, requires the 09:15 opening bar and at least 21 valid bars, rejects bars older than 120 seconds, and omits symbols without valid source data.
- Live Monitor ranks from dated daily/minute candles, labels market dates and candle times, validates selected spot/PE candle dates and freshness, and clears old rows on failed refreshes.
- PE Backtest and Stock Short use date-filtered candles and exact source exit/checkpoint bars; missing data is omitted rather than replaced with entry/previous prices. Offline archive and hard-coded Replay fixture data are no longer displayed.
- Breakout Historical Backtest is temporarily unavailable (`503`) until it can run on verified historical candles; older saved PE results are invalidated.
### Safety
- New real Live Monitor entries are blocked (`503`) until timestamped MStock WebSocket Snap Quote depth can be validated. `MSTOCK_LIVE_TRADING_ENABLED=true` does not bypass this gate.
- Live-order position marks use fresh current-date PE candles. Stale paper marks are labeled unavailable and cannot be manually closed using an old price.
- MStock REST timestamps remain provider supplied and cannot be independently certified by this app; absolute exchange-time certainty is not claimed.

## [2026-12-15] - Configurable PE Entry Windows
### Added
- Added one configurable IST start/end window to PE Backtest and Live Monitor, defaulting to `09:15–09:30`; End stops new entries and is a hard exit.
- PE Backtest now enforces the same first-opening-candle `0.50%` drop gate as Live Monitor and enters at the first valid PE candle inside the selected window.
- PE exits can occur at the profit target, maximum hold duration measured from entry/fill, or window-end hard exit—whichever happens first; Live Monitor retains the `+10%` target.
- Added browser-close warnings and server-side confirmation before disconnecting MStock with unresolved live positions; added IST window, boundary, trigger, and exit-deadline tests.
- The January 2024 option archive lacks underlying 09:15 OHLC, so those legacy rows are excluded from gated PE Backtest results.

## [2026-12-15] - Opt-in Live Monitor PE Strategy Orders
> Historical implementation note: this feature is currently superseded by the fail-closed data-integrity gate above. New real entries return HTTP 503 until timestamped WebSocket depth is available; setting the environment flag does not enable them.
### Added
- Added optional real MStock Type B execution for Live Monitor, disabled unless `MSTOCK_LIVE_TRADING_ENABLED=true` is set on the server and **Auto LIVE MStock Orders** is explicitly enabled in the UI.
- Live orders use the existing `0.5%` opening-drop signal and buy one verified NFO lot per symbol per day; entry fill and order status are reconciled against the broker order book.
- Before a live PE market buy, checks the MStock option quote's best bid/ask spread against a `0.5%` midpoint limit; missing depth or a wider spread blocks that attempt and is retried while the signal remains active.
- Added automatic market exits when the PE premium reaches `+10%` from the average fill, the configured wait after fill expires, or the selected entry-window hard exit is reached; pending entries are cancelled at the window cutoff.
- Generic order routes and Breakout Scanner trading remain blocked. No stop-loss is configured, and live broker execution was not tested as part of this enhancement.

## [2026-12-14] - Oracle Lakehouse Prep, Single MStock Auth & UI Consolidation
### Added
- Created reusable Oracle Cloud Autonomous Lakehouse clients reading credentials from `.env`:
  - `src/db/oracleLakehouseDb.ts` (`OracleLakehouseDb`, `getOracleLakehouseDb()`, `upsertCandles()` via `MERGE INTO MARKET_CANDLES`).
  - `scripts/oracle_lakehouse_db.py` (`OracleLakehouseDB` Python client with `.env` loader and `upsert_candles()`).
  - Updated `.env.example` with `ORACLE_DB_USER`, `ORACLE_DB_PASSWORD`, `ORACLE_DB_DSN`, and optional wallet/pool settings.
- Added **Test Oracle Connection** button in `src/components/MarketDatabaseTab.tsx` backed by `POST /api/db/oracle/test` in `server.ts`.
- Created `DB_IMPLEMENTATION_GUIDE.md` and updated `PROJECT_STATUS.md` and `DECISIONS.md` (`DEC-005`) to track the Oracle Cloud Lakehouse migration (Phases DB-0 through DB-5).
- Created `src/components/MStockConnectPanel.tsx` as the single unified MStock authentication UI.
- Added optional **Profit Target % Exit Trigger** (`targetProfitPct`) to **PE Backtest** (`src/App.tsx` + `/api/mstock/pe-backtest` in `server.ts`), scanning 1-minute `PE` candles from `09:17` up to the configured time cutoff and exiting early if the target is hit.

### Changed
- Consolidated MStock authentication into the **Configuration** tab (`src/App.tsx`) with a clickable top-navbar connection status pill; removed the duplicate inline login form from `src/components/LivePaperMonitorTab.tsx` (replaced with a redirect banner) and fixed `isLiveConfigured` to require an active `liveSessionToken`.
- Merged **Date Range Fetcher** (`runner`) and **Backtest Trades** (`backtest`) into a single **PE Backtest** tab in `src/App.tsx` (parameters on top, results & trade blotter directly below).

### Fixed
- Restored `src/data/candleData.ts` from commit `746f2e6` after accidental deletion in `1b07a29`, resolving Vite import and TypeScript errors in `src/App.tsx`, `HistoricMatrixTab.tsx`, and `LivePaperMonitorTab.tsx`.
- Fixed Stock Short (PE Proxy) session authentication mismatch by sending `Authorization: Bearer <token>` from `src/components/StockShortBacktestTab.tsx` and supporting `x-mstock-session` fallback in `extractSession` (`server.ts`).
- Fixed multi-day vs. single-day ranking discrepancy in `/api/mstock/backtest` (`server.ts`) by pre-fetching `ONE_DAY` candles once per Nifty 50 symbol across the full date range (with smaller batches and retry on rate limits) instead of re-fetching 50 symbols per day.
- Updated `USER_GUIDE.md` with step-by-step examples and button-by-button behavior for Unexpired PE Contracts (`PE Backtest`) and Expired Contracts (`Stock Short (PE Proxy)`).

## [Phase 8: Dashboard Enhancements, Documentation & Verification] - 2026-12-14
### Added
- Enhanced `BreakoutScannerTab.tsx` with Top 20 Candidates toggle, 6-card Category & Universe KPI strip, full Section 8 columns (`Price / VWAP`, `Breakout Level`, `RVOL`, `RS vs Nifty`, `Category`, `Signal Time`, `Score`), Backtest Execution Blotter CSV export, and non-blocking two-click Paper Blotter reset confirmation.
- Added Section 8 (NSE Intraday Breakout Detection Strategy) to the in-app **Strategy Guide** tab in `src/App.tsx`.
- Updated `README.md` and `USER_GUIDE.md` with full documentation for the Breakout Scanner, 10 indicators, causal backtesting engine, live paper trading blotter, and baseline restoration command (`v1.0-nifty-gainer-pe-baseline`).
- Added `"lint": "tsc --noEmit"` to `package.json` and verified production build, TypeScript lint, baseline regression, and `HTTP 403` live trading block.

## [Phase 6: Historical Backtesting Engine Refinement] - 2026-12-14
### Added
- Implemented causal bar-by-bar historical backtester in `src/breakout/backtester.ts` with next-bar open entry and configurable slippage.
- Integrated Indian intraday statutory taxes & brokerage calculations (STT 0.025% on sell, NSE exchange turnover 0.00325%, SEBI turnover charge, Stamp duty 0.003%, GST 18%, and brokerage).
- Added flexible stop-loss modes: Fixed %, Trailing Stop, and Previous Candle Low.
- Added comprehensive quantitative metrics: Win Rate, Profit Factor, Mathematical Expectancy, Average P&L / Win / Loss, Max Drawdown, and False Breakout Rate.
- Added Time-of-Day performance analysis (Morning 09:15-10:30, Midday 10:30-13:30, Afternoon 13:30-15:30).
- Added 70/30 In-Sample vs Out-of-Sample validation split with generalization ratio.
- Implemented multi-day historical simulation route in `server.ts` (`POST /api/breakout/backtest`).
- Built interactive Backtest Runner and Blotter Table in `BreakoutScannerTab.tsx`.

## [Phase 7: Live Paper Trading & Real-Time Blotter] - 2026-12-14
### Added
- Integrated live paper trading simulation pipeline with existing live data funnel in `server.ts`.
- Implemented real-time signal recording with timestamp, symbol, category, breakout level, indicator snapshot, score, subsequent price path, MFE, MAE, and SL/Target tracking.
- Added endpoints: `GET /api/breakout/live-scan`, `GET /api/breakout/paper-trades`, `POST /api/breakout/paper-trades/buy`, `POST /api/breakout/paper-trades/square-off`, `POST /api/breakout/paper-trades/reset`.
- Embedded live blotter table into `BreakoutScannerTab.tsx` with auto-scanning timer (7s interval), real-time MFE/MAE progress, and manual square-off controls.
- Strictly maintained zero real broker order placements guarded by `LIVE_TRADING_BLOCKED` (HTTP 403).


## [Phases 4 & 5] - 2026-12-13
### Added
- Implemented causal state-machine breakout detector (`src/breakout/detector.ts`) classifying `PRE_BREAKOUT`, `BREAKOUT`, `BREAKOUT_CONFIRMATION`, and `FAILED_BREAKOUT`.
- Implemented configurable 0–100 explainable scoring engine (`src/breakout/scorer.ts`) with per-indicator contribution trace and automatic weight renormalization when order book depth is unavailable.

## [Phase 3] - 2026-12-13
### Added
- Implemented all 10 breakout indicators in `src/breakout/indicators.ts` (RVOL, VWAP, Volume Acceleration, RSI-14, Momentum, Relative Strength vs Nifty 50, Bid/Ask Imbalance, Range Expansion, Resistance Proximity, PDH Breakout, and Intraday High Breakout) with zero look-ahead bias.

## [Phase 2] - 2026-12-13
### Added
- Created Nifty 500 constituent universe (`src/breakout/nifty500Universe.ts`) and shared types (`src/breakout/types.ts`).
- Created incremental disk-cached 1-minute historical candle store (`serverCache.ts`) under `cache/candles/` to eliminate duplicate downloads.
- Added `/api/breakout/data-status` endpoint in `server.ts` to map Nifty 500 constituents against MStock Type B `OpenAPIScripMaster`.

## [Phase 1] - 2026-12-13
### Added
- Initialized Git restoration point: commit `83dfc5e`, branch `restore/v1.0-baseline`, tag `v1.0-nifty-gainer-pe-baseline`.
- Created progress-tracking documentation: `PROJECT_STATUS.md`, `IMPLEMENTATION_PLAN.md`, `DECISIONS.md`, `CHANGELOG.md`, `ISSUES.md`.

### Changed
- Updated `.gitignore` to ignore `node_modules/` and `.vite/` prior to baseline snapshot.

## [Baseline v1.0] - Pre-Enhancement Working System
- Nifty Top Gainer PE Bot (Ranks `#1–#4`, `5–45m` configurable exit, 45-min replay & ticks, Stock + PE CSVs, Combination Matrix, Risk Calculator).
- Express 5 backend proxy (`server.ts`) for MStock Type B (default) and Type A with 2-step TOTP/OTP verification and hard-blocked live trading (`HTTP 403`).
- Configurable rotating NDJSON logger (`logger.ts`) supporting `APP_LOG_PATH` and `APP_LOG_MAX_MB` with automatic secret redaction.
