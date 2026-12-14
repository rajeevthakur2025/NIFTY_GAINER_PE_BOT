# Changelog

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
