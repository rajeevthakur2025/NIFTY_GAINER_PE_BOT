# Phased UREQ Roadmap & Code Extraction Map

Use this roadmap with `PHASED_REBUILD_PROMPT.md`. Pick **one UREQ at a time**, get user approval, implement + test it against its reference files, then proceed to the next.

---

## UREQ-01: App Shell, Server Foundation, Logger & Configuration
- **Goal**: Bootstrap Express + Vite React SPA (`server.ts`, `src/App.tsx`), rotating redacted API logger, server-side `.env` settings, and core response helpers.
- **Key Features**:
  - Tab navigation shell (`Configuration`, `User Guide`, and placeholder slots for subsequent UREQs) + status bar.
  - Masked server-side file logger (`logger.ts`) + `POST /api/logs/action`; logger path and rotation are configured in the server-side `.env`.
  - Safe JSON/API parsing helpers (`src/utils/apiResponse.ts`, `src/utils/appLogger.ts`).
- **Reference Files**:
  - `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/index.css`, `src/main.tsx`
  - `server.ts` (Express setup, CORS/middleware, logger integration)
  - `logger.ts`, `.env.example`, `src/utils/apiResponse.ts`, `src/utils/appLogger.ts`
- **Tests / Verification**:
  - `tests/apiResponse.test.ts`
  - `npm run lint`, `npm run build`, server starts on port `3000`.

---

## UREQ-02: MStock Authentication (Type A & Type B) & Unified ScripMaster
- **Goal**: Single-place broker authentication and cached daily NSE/NFO ScripMaster with `-EQ` and symbol alias resolution.
- **Key Features**:
  - Header-triggered `.env`-only login, connection status & logout; interactive credentials, OTP entry, and direct-token login are not supported.
  - Backend routes: `GET /api/mstock/status`, `POST /api/mstock/login`, `POST /api/mstock/logout`, `POST /api/mstock/scripmaster/refresh`, `GET /api/mstock/lot-sizes`.
  - Unified `findNseEquityScripRecord` (`SYMBOL_ALIASES`, `-EQ`), `parseMStockExpiryDate`, `selectNearestAtmPeContract`, `resolveNfoLotSize`.
- **Reference Files**:
  - `MSTOCK_API_ENDPOINTS.md`
  - `src/App.tsx` (header-triggered environment login)
  - `src/utils/mstockExchange.ts`, `src/utils/mstockOptionContract.ts`
  - `server.ts` (session store, ScripMaster cache, auth endpoints)
  - `serverCache.ts`
- **Tests / Verification**:
  - `tests/mstockExchange.test.ts`, `tests/mstockTypeBContracts.test.ts`
  - Verify Type B payload rules (numeric exchange for `/intraday`, string for `/historical` & `/quote`).

---

## UREQ-03: Full-Session Candle Cache & MStock Data Downloader
- **Goal**: Reliable full-session Type B candle fetching (`09:15` backfill + `/intraday` merge) and an interactive MStock Data Downloader & inspector.
- **Key Features**:
  - `fetchMStockTypeBFullSessionIntradayCandles` merging cached/`historical` prefix + live `/intraday` (`~22 bars`) so `09:15:00` is never lost after `09:37 IST`.
  - Previous trading-session close enrichment (`enrichPreviousClose`).
  - UI & routes: `MStockDataDownloaderTab.tsx`, `GET /api/mstock/data-downloader/instruments`, `POST /api/mstock/data-downloader/request` with JSON & CSV export.
- **Reference Files**:
  - `src/components/MStockDataDownloaderTab.tsx`
  - `src/utils/mstockDataDownloader.ts`, `src/utils/mstockPreviousClose.ts`
  - `src/breakout/liveQuote.ts` (`mergeMStockSessionCandles`, `needsSessionPrefixBackfill`, `validateMStockIntradayCandles`)
  - `server.ts` (`fetchMStockTypeBFullSessionIntradayCandles` + downloader endpoints)
- **Tests / Verification**:
  - `tests/mstockDataDownloader.test.ts`, `tests/mstockPreviousClose.test.ts`, `tests/breakoutLiveQuote.test.ts`

---

## UREQ-04: Nifty 50 Opening-Gain Scanner & Historical Audit
- **Goal**: Simultaneous scan of Nifty 50 constituents at `09:15 IST` ranked by opening gap % (`(Open - PrevClose) / PrevClose * 100`), plus historical day audit.
- **Key Features**:
  - `GET /api/mstock/nifty50-scan`: batch OHLC quotes + full-session 1-min bars, `niftyScanOpeningCandleCache`, structured scan diagnostics.
  - `GET /api/mstock/nifty50-history-audit`: per-date verification of all 50 symbols with `09:15` gap vs full-day return and explicit missing reasons.
- **Reference Files**:
  - `src/utils/nifty50HistoryAudit.ts`, `src/utils/mstockScanDiagnostics.ts`
  - `server.ts` (`NIFTY_50` universe, `nifty50-scan`, `nifty50-history-audit`)
  - `src/App.tsx` (Historical Nifty 50 Opening-Gain Verification section)
- **Tests / Verification**:
  - `tests/nifty50HistoryAudit.test.ts`, `tests/mstockScanDiagnostics.test.ts`

---

## UREQ-05: PE Backtest Runner, Trade Explainer, Replay & Sizing Calculator
- **Goal**: Date-range backtester for unexpired NFO PE contracts with shared opening-drop gate, configurable IST session window, profit-target / time exits, trade explainer, replay charts, and manual sizing calculator.
- **Key Features**:
  - `POST /api/mstock/pe-backtest` (supporting multi-day ranges, configurable ranks `#1-#4`, opening-drop threshold `0.01–5.00%`, profit target `%`, and same-day full-session backfill).
  - Deep Trade Explainer modal (stock selection, entry price, exit reason, `15m/30m/45m` comparison, brokerage/net P&L).
  - Dual Spot + PE replay candlestick view & fail-closed Tick Inspector.
  - Interactive manual Position Sizing & Risk Calculator (no fake VIX/quotes).
- **Reference Files**:
  - `src/utils/entryTimeWindow.ts`, `src/utils/livePaperEntry.ts`, `src/utils/livePeExit.ts`
  - `src/components/EntryTimeWindowFields.tsx`
  - `server.ts` (`POST /api/mstock/pe-backtest`)
  - `src/App.tsx` (`runner`, `replay`, `verification` tabs)
- **Tests / Verification**:
  - `tests/entryTimeWindow.test.ts`, `tests/livePaperEntry.test.ts`, `tests/livePeExit.test.ts`

---

## UREQ-06: Stock Short (PE Proxy) Backtest & Historic Combination Matrix
- **Goal**: Expired-contract historical backtesting via NSE Spot Short (PE proxy) and 2D rank/exit-minute optimization matrix.
- **Key Features**:
  - `StockShortBacktestTab.tsx` + `POST /api/mstock/stock-short-backtest` (works across older/expired dates using spot 1m + 1D candles, including today full-session backfill).
  - `HistoricMatrixTab.tsx`: clickable profitability heatmap across ranks (`#1-#4`) and 5-minute exit durations (`5m–45m`), time-decay curve, `"Apply Setup"`, CSV export.
- **Reference Files**:
  - `src/components/StockShortBacktestTab.tsx`
  - `src/components/HistoricMatrixTab.tsx`
  - `server.ts` (`POST /api/mstock/stock-short-backtest`)
- **Tests / Verification**:
  - Unit tests covering `entryTimeWindow` & `livePaperEntry` + manual range verification in UI.

---

## UREQ-07: Live Paper Monitor & Optional Real-Order Safety Gate
- **Goal**: Real-time session monitoring for qualifying Nifty 50 gainers + ATM PE tracking, paper trade blotter, and strict WebSocket Snap Quote safety gate for optional live orders.
- **Key Features**:
  - `LivePaperMonitorTab.tsx` (lightweight status indicators, no GPU animations, single-stock candle chart via `GET /api/mstock/live-candles`).
  - `GET /api/mstock/live-pe-trades`, `POST /api/mstock/live-pe-trades/entry`.
  - Fail-closed WebSocket Snap Quote parser (`parseMStockSnapQuotePacket`): requires matching NFO token, timestamp `<= 5s` on current IST date, valid two-sided depth, and spread `<= 0.50%` before real order arming (`MSTOCK_LIVE_TRADING_ENABLED=true`).
- **Reference Files**:
  - `src/components/LivePaperMonitorTab.tsx`
  - `src/utils/mstockSnapQuote.ts`, `src/utils/livePeSpread.ts`, `src/utils/livePeExit.ts`, `src/utils/livePaperEntry.ts`
  - `server.ts` (`live-candles`, `live-pe-trades`, `live-pe-trades/entry`, Type B WebSocket client)
- **Tests / Verification**:
  - `tests/mstockSnapQuote.test.ts`, `tests/livePeSpread.test.ts`, `tests/livePeExit.test.ts`

---

## UREQ-08: NSE Intraday Breakout Scanner Engine & Paper Blotter (Nifty 500)
- **Goal**: Causal 1-minute breakout detection across the Nifty 500 universe with live scan, backtest, and read-only paper blotter.
- **Key Features**:
  - Causal indicators (`src/breakout/indicators.ts`), state detector (`src/breakout/detector.ts`), configurable weights (`src/breakout/scorer.ts`), historical engine (`src/breakout/backtester.ts`).
  - Routes: `GET /api/breakout/data-status`, `GET /api/breakout/live-scan`, `POST /api/breakout/backtest`, `GET/POST /api/breakout/paper-trades*`.
  - `BreakoutScannerTab.tsx`: live candidates (Top 20, status filters), verified historical backtest, paper blotter with square-off/reset.
- **Reference Files**:
  - `src/breakout/types.ts`, `src/breakout/nifty500Universe.ts`, `src/breakout/indicators.ts`, `src/breakout/detector.ts`, `src/breakout/scorer.ts`, `src/breakout/backtester.ts`, `src/breakout/liveQuote.ts`
  - `src/components/BreakoutScannerTab.tsx`
  - `server.ts` (`/api/breakout/*`)
- **Tests / Verification**:
  - `tests/breakoutLiveQuote.test.ts` + backtester / indicator assertions.

---

## UREQ-09: Local Market Candle Database & Oracle Cloud Lakehouse Integration
- **Goal**: Persistent local SQLite/file candle warehouse, CSV import/export, daily EOD capture, and pooled Oracle DB (TLS / mTLS wallet) testing & DDL sync.
- **Key Features**:
  - `marketDb.ts`, `MarketDatabaseTab.tsx`, `src/db/oracleLakehouseDb.ts`, `src/db/*.sql`, `scripts/*.py`.
  - Routes: `GET /api/db/stats`, `POST /api/db/oracle/test`, `GET /api/db/ddl`, `GET /api/db/instruments`, `GET /api/db/candles`, `POST /api/db/sync-cache`, `POST /api/db/import-csv`, `POST /api/db/capture-daily`, `GET /api/db/export`.
- **Reference Files**:
  - `marketDb.ts`, `src/components/MarketDatabaseTab.tsx`
  - `src/db/marketDataTypes.ts`, `src/db/oracleLakehouseDb.ts`, `src/db/marketDataSchema.sql`, `src/db/schemaSetup.sql`
  - `scripts/oracle_lakehouse_db.py`, `scripts/create_db_user.py`, `scripts/run_schema.py`, `scripts/health_check.py`
  - `DATA_PERSISTENCE_DESIGN.md`, `DB_IMPLEMENTATION_GUIDE.md`
- **Tests / Verification**:
  - `tests/oracleLakehouseDb.test.ts`

---

## UREQ-10: In-App Documentation & Final Regression Hardening
- **Goal**: Built-in `User Guide` tab, complete documentation sync, and full-suite regression verification (`tsc --noEmit`, `vite build`, all unit tests).
- **Reference Files**:
  - `README.md`, `USER_GUIDE.md`, `MSTOCK_API_ENDPOINTS.md`, `PROJECT_STATUS.md`, `CHANGELOG.md`
  - `src/App.tsx` (`guide` tab)
