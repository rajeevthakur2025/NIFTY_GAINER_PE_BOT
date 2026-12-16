# Database Implementation Guide — Oracle Cloud Lakehouse (1-Minute Candle History)

**Project**: `NIFTY_GAINER_PE_BOT`  
**Last Updated**: 2026-12-14  
**Target Database**: Oracle Cloud Autonomous Database / Lakehouse (`ap-mumbai-1`)  
**Handoff Purpose**: Enables any subsequent model or developer to continue the migration from local SQLite + JSON file cache to Oracle Cloud Lakehouse without rediscovering the codebase.

---

## 1. Current Architecture & Why We Are Migrating

| Layer | Current Implementation | Limitation at Scale (Nifty 500 × Multi-Year 1m) |
|---|---|---|
| **Disk Cache** | `serverCache.ts` (`cache/candles/<EXCH>/<TOKEN>/<DATE>.json`) | Duplicate storage alongside SQLite; thousands of small JSON files. |
| **Embedded DB** | `marketDb.ts` (`node:sqlite` `DatabaseSync` → `data/market_history.db`) | Synchronous calls block the Express event loop; string PK `(instrument_id, timeframe, candle_ts_ist)` bloats B-tree indexes at 50M–150M+ rows. |
| **Oracle Target** | Oracle Cloud Lakehouse (`oracledb` Thin mode, pooled) | Handles multi-year 1m history, partitioning, and analytical scans; `marketDb.ts` already defines `getSchemaDDL('oracle')`. |

**Scale Reference**:
- 1 NSE equity × 1 trading day (09:15–15:30 IST) = **375** 1m candles.
- 1 symbol × 1 year (~250 days) ≈ **93,750** rows.
- Nifty 500 × 1 year ≈ **46.9M** rows (plus F&O option strikes if stored).

---

## 2. Progress Tracker

| Phase | Scope | Status | Notes / Artifacts |
|---|---|---|---|
| **DB-0** | Architecture review & DB selection | **Completed** | Reviewed `server.ts`, `marketDb.ts`, `serverCache.ts`. User selected Oracle Cloud Lakehouse. |
| **DB-1** | Reusable Oracle client classes & `.env` template | **Completed** | Created `src/db/oracleLakehouseDb.ts`, `scripts/oracle_lakehouse_db.py`, updated `.env.example`, `DECISIONS.md`, `PROJECT_STATUS.md`. |
| **DB-2** | Driver install, `.env` secrets & connectivity test | **Pending** | Install `oracledb` (`npm` / `pip`), populate `.env`, verify `SELECT 1 FROM DUAL`. |
| **DB-3** | Provision Oracle schema & partitioning | **Pending** | Apply `getSchemaDDL('oracle')` (and optional range partitioning / surrogate keys). |
| **DB-4** | Wire `marketDb.ts` & `server.ts` to Oracle | **Pending** | Add async DB adapter (`MARKET_DB_DIALECT=sqlite\|oracle`) for `/api/db/*`, ingestion, and backtester. |
| **DB-5** | Backfill SQLite/JSON cache & verify | **Pending** | Migrate `cache/candles` & `data/market_history.db` to Oracle; verify `INGESTION_RUNS` & row counts. |

---

## 3. Files Created in Phase DB-1

1. **`src/db/oracleLakehouseDb.ts`** (TypeScript / Node.js):
   - Exports `OracleLakehouseDb`, `getOracleLakehouseDb()`, `loadOracleConfigFromEnv()`, `OracleLakehouseConfig`, `OracleCandleRow`.
   - Uses dynamic `import('oracledb')` in Thin mode (so `tsc --noEmit` passes even before `npm install oracledb`).
   - Methods: `initPool()`, `withConnection()`, `healthCheck()`, `query()`, `execute()`, `upsertCandles()` (batched `MERGE INTO MARKET_CANDLES`), `close()`.
2. **`scripts/oracle_lakehouse_db.py`** (Python):
   - Exports `OracleLakehouseDB` with built-in `.env` loader, `get_pool()`, `connection()` context manager, `health_check()`, `query()`, `upsert_candles()`, `close()`.
3. **`.env.example`**:
   - Added `ORACLE_DB_USER`, `ORACLE_DB_PASSWORD`, `ORACLE_DB_DSN`, `ORACLE_WALLET_DIR`, `ORACLE_WALLET_PASSWORD`, `ORACLE_POOL_MIN`, `ORACLE_POOL_MAX`.

### Verification Done in Phase DB-1
- `python -m py_compile scripts/oracle_lakehouse_db.py` → passed (exit code `0`).
- `npm run lint` (`tsc --noEmit`) → **0 errors** in `src/db/oracleLakehouseDb.ts` (pre-existing errors remain in `src/App.tsx`, `HistoricMatrixTab.tsx`, `LivePaperMonitorTab.tsx` due to missing `./data/candleData`).

---

## 4. Next Steps for the Continuing Model

### Phase DB-2: Driver Install & Connectivity Smoke Test
1. Install Node and/or Python driver:
   ```powershell
   npm install oracledb
   # and/or for Python scripts:
   pip install oracledb
   ```
2. Ensure `.env` (never commit `.env`) has `ORACLE_DB_USER`, `ORACLE_DB_PASSWORD`, and `ORACLE_DB_DSN`. To test wallet mTLS from **Market Candle Database**, choose **mTLS wallet** and set `ORACLE_WALLET_DIR` to the extracted wallet directory containing `ewallet.pem` (and `tnsnames.ora` if using a TNS alias) and `ORACLE_WALLET_PASSWORD` to the password used when downloading that wallet. The wallet password is distinct from the database user password and is read only by the server; it is never sent to the browser. The existing **TLS** choice omits wallet options.
3. Keep the wallet directory and ZIP out of source control. The project `.gitignore` excludes the supplied `Wallet_PROD1TRADEBOT` folder/ZIP and common wallet credential files.
4. Run a smoke test:
   - Python: `python scripts/oracle_lakehouse_db.py` (expects `Oracle Lakehouse connected: True`).
   - Node/TS UI: in **Market Candle Database**, select **TLS** or **mTLS wallet** and click **Test Oracle**; the server runs `SELECT 1 FROM DUAL`.

### Phase DB-3: Schema Provisioning & Optimization
1. Generate Oracle DDL from `marketDb.ts` (`getSchemaDDL('oracle')`, lines 130–226) covering:
   - `INSTRUMENTS`
   - `SCRIP_MASTER_SNAPSHOT`
   - `MARKET_CANDLES`
   - `CORPORATE_ACTIONS`
   - `INGESTION_RUNS`
2. **Recommended Lakehouse Tuning before bulk backfill**:
   - Store **only `1m`** candles as the canonical timeframe in `MARKET_CANDLES`; compute `5m`/`15m`/`1h`/`1D` via SQL aggregation or materialized views.
   - Consider partitioning `MARKET_CANDLES` by `RANGE (trade_date)` (monthly/yearly) or `INTERVAL` partitioning if using `DATE`/`TIMESTAMP`.
   - Ensure `INSTRUMENTS` is populated before `MARKET_CANDLES` (foreign key `fk_cand_inst`).

### Phase DB-4: Integrate into `marketDb.ts` & `server.ts`
1. `marketDb.ts` currently exports synchronous SQLite functions (`ingestCandlesBatch`, `queryStoredCandles`, `queryStoredInstruments`, `getDbStats`, `recordIngestionRun`, `ingestScripMasterRecords`).
2. Add an async adapter layer (e.g., `MARKET_DB_DIALECT=sqlite|oracle` in `.env`) so `server.ts` routes (`/api/db/*`, `/api/breakout/backtest`, live ingestion) can call `OracleLakehouseDb` asynchronously without blocking the Express event loop.
3. Keep `assertReadOnlyMStockUrl` and `LIVE_TRADING_BLOCKED = true` in `server.ts` untouched.

### Phase DB-5: Backfill & Cache Retirement
1. Migrate existing rows from `data/market_history.db` and `cache/candles/` into Oracle using `upsertCandles()` in batches (e.g., 1,000–5,000 rows per batch).
2. Log each backfill batch in `INGESTION_RUNS`.
3. Once verified, treat Oracle as the single source of truth and replace `cache/candles/*.json` with an in-memory LRU cache in `server.ts` for today's active breakout candidates only.

---

## 5. Guardrails for Continuing Sessions
- **Never** commit `.env`, wallet files (`ewallet.pem`, `cwallet.sso`), or real DB credentials.
- **Never** modify `assertReadOnlyMStockUrl` / `LIVE_TRADING_BLOCKED` in `server.ts`.
- Always run `npm run lint` (and `npm run build` if modifying frontend/server code) after changes and record results in `PROJECT_STATUS.md`.
