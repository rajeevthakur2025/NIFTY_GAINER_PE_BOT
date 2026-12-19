# Nifty Top Gainer PE Trading Bot & Web Dashboard

Welcome to the **Nifty Top Gainer PE Bot**, an algorithmic options trading and backtesting suite designed for Nifty 50 intraday momentum breakdown strategies, built on React, TypeScript, and Vite.

---

## 📈 Strategy Overview & Configurable Session Window

The strategy ranks Nifty 50 stocks by opening gap, then trades a Put Option (PE) on a selected gainer when its first spot candle meets the opening-drop trigger. Configure the shared trigger in **Configuration** (default `0.20%`, allowed range `0.01–5.00%`). PE Backtest and Live Monitor each use one configurable IST entry window; the window end is also a hard exit.

1. **Market Open Multi-Stock Scan & Configurable Gainer Rank (09:15 AM IST)**: At market open, the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:
   $$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$
   Eligible stocks are ranked descending. By default, **Rank #1** (highest opening gap among symbols with verified inputs) is selected, or you can toggle **Ranks #1, #2, #3, and #4** (single or multi-select) in **PE Backtest** or **Configuration**.
   - Historical rank examples are not used as live defaults. The scanner shows a rank only when date-stamped daily and same-session minute candles are available for the requested market date.
   - In **Live Monitor → Historical Nifty 50 Opening-Gain Verification**, select a date to review all 50 configured symbols, their previous close, 09:15 open/gap, daily close/full-day change, and separate opening/day ranks. The CSV includes all 50 rows and explicit partial/unavailable reasons; no missing price is estimated. Today’s full-day return stays unavailable until 15:30 IST. Historical index membership and MStock provider timestamps are not independently certified.
   - *Zero-Mock Archive Note*: The January 2024 option archive has no underlying 09:15 candle OHLC, so its legacy option rows cannot verify the configured opening-drop gate (default `0.20%`) and are excluded from gated PE Backtest results. Connect MStock to fetch the required historical candles.
2. **PE Entry Trigger and Window**: Both Live Monitor and PE Backtest use the shared threshold set in **Configuration** (default `0.20%`): `((Open - Low) / Open) × 100 ≥ configured threshold`. Backtest uses the first valid PE candle in its configured window; Live Monitor submits new entries only during its configured window.
3. **Real-order safety gate**: New real entries are disabled by default (`MSTOCK_LIVE_TRADING_ENABLED=false`). If deliberately enabled, each entry requires an authenticated Type B session and a matching NFO WebSocket Snap Quote whose MStock exchange timestamp is on the current IST date and no more than 5 seconds old; both sides of depth must be valid and the midpoint spread must be ≤`0.50%`. This timestamp is provider supplied, not independently exchange-certified. The check cannot guarantee a market order's fill price or prevent slippage.
4. **One Configurable Session Window**: Set an IST start and end (`09:15` to `15:30`) independently in PE Backtest and Live Monitor. Entries are allowed at Start and stop at End; End is a hard exit for open positions. The `5–45` minute hold duration is measured from entry and can exit sooner, as can the profit target. Only one window is active per run/session.

---

## ⏱️ Configurable PE Entry Window and Exits

Choose one `Start` / `End` window in IST for each PE Backtest or Live Monitor session (default `09:15–09:30`). Start is inclusive; End is an exclusive entry cutoff and a hard exit. For example, with `09:15–09:30`, the first qualifying PE entry can occur after the opening candle and no new entry is allowed at or after `09:30`.

Open positions exit at the first applicable condition: the configured PE profit target (Live Monitor uses `+10%`), the selected `5–45` minute hold duration measured from entry/fill, or the window-end hard exit. The backtest's `15m`, `30m`, and `45m` comparisons are also measured from the actual entry and capped by End. There is no stop-loss.

---

## ⏱️ Replay Data Availability

- Replay shows date-specific minute candles only when a selected trade contains them. The old hard-coded reference candles are no longer exposed.
- This project does not currently store exchange tick streams or order-book depth. No tick, bid/ask, spread, aggressor, or volume samples are reconstructed from OHLC candles; tick export contains only recorded exchange ticks, when available.

---

## 🛡️ Zero Mock & Data Integrity Policy

- **Fail-closed sources**: Breakout Scanner candidates require current-date MStock Type B one-minute candles, at least 21 valid bars, and a latest candle no more than 120 seconds old. Symbols without qualifying candles are omitted; no offline price or synthetic candidate is substituted.
- **Source labels and limits**: Live and historical analysis screens identify the source type and market date/time; the local database identifies stored rows and user-entered CSV source tags. MStock REST candle timestamps are provider supplied and cannot be independently certified by this app, so labels are not proof of exchange truth. Current-session panels clear market values after 120 seconds without a fresh validated candle.
- **Explicit Missing Data Handling**: The January 2024 option archive does not include 09:15 underlying candle OHLC, so those legacy rows cannot verify the configured opening-drop gate (default `0.20%`). Without MStock historical candles the app reports that limitation instead of counting unverified archive trades.
- **Disabled fabricated paths**: Offline fixture/curve results are withheld; Breakout Historical Backtest returns unavailable until it can use date-verified historical candles. Missing exact exit candles are omitted, not replaced with entry or prior prices.
- **Exports**: Candle exports include source candles only. Tick exports contain no rows unless actual exchange ticks were recorded. Stale open-position marks and their P&L are omitted from paper-trade exports; user-imported CSV source tags are recorded as supplied, not authenticated.

---

## 📊 Features of the Web Dashboard

- **MStock Data Downloader (`Data Downloader` tab)**: Query authenticated Type B intraday candles (1/5-minute), historical candles (1/5-minute/daily), or LTP/OHLC quotes for NSE/NFO instruments found in MStock ScripMaster. Candle views and CSV exports include the date-matched previous trading-session close from MStock daily history when available; missing closes stay blank. Inspect both request details and provider responses, then export candle CSV or the complete response as JSON; no order endpoints or synthetic values are exposed.
- **Deep Trade Explainer Modal**: Explains for every single trade:
  1. *Why the stock was selected* (Rank #1 morning opening gap across all 50 stocks).
  2. *Why the Put trade happened at that entry price* (the configured opening-drop gate and first PE candle in the selected window).
  3. *Why the exit occurred at that exit price* (profit target, entry-relative hold limit, or window-end hard exit).
  4. *Timing Strategy Comparison* (15m, 30m, and 45m holds from the actual entry, capped by the hard exit).
  5. *Complete financial data breakdown* (Quantity, gross P&L, commission, net P&L).
- **Synchronized 45-Min Dual Candlestick Charts**: Spot price and ATM Put option premium OHLC candles side-by-side.
- **Tick Inspector**: Shows a clear unavailable state when no recorded exchange ticks/depth exist; it does not invent them from candles.
- **Interactive Position Sizing & Maximum Risk Calculator**:
  - Uses a manually entered PE premium and a current-day MStock lot size when available; the calculator does not fetch or certify the manual premium.
  - The former preset VIX multiplier is removed because no verified VIX feed is connected.
  - Calculates scenario risk and target values from the entered premium; it does not fetch live premiums or estimate broker margin.
  - Automated safety alerts for single-lot risk limit violations and capital over-concentration (>50%).
  - Labels its output as a sizing scenario, not a quote, broker order, or trading recommendation.
- **F&O Lot Sizes**: Uses the MStock Scrip Master when available; the sizing calculator withholds lot-based results when current-day lot metadata is unavailable.
- **Historic Combination Matrix Tester (`Combination Matrix` tab)**:
  - Runs only when date-specific MStock candles are available; the legacy archive curve is withheld. It evaluates selected dates/ranks and 5-minute exits only from source candles.
  - Displays a clickable **Profitability Heatmap**, **5-Minute Time Decay Curve**, **Most Profitable / Highest Win-Rate** insights, one-click `"Apply Setup"`, and **Export Matrix CSV**.

---

## 🚀 How to Run the Project Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Required for MStock market data; live orders are optional)
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Add your server-side MStock credentials (kept on the Express server proxy only — never bundled into client code):
```env
MSTOCK_API_KEY=your_api_key
MSTOCK_CLIENT_CODE=your_client_code
MSTOCK_PASSWORD=your_password
MSTOCK_TOTP_SECRET=your_totp_secret
MSTOCK_API_TYPE=typeb
# Real Live Monitor orders are disabled by default; enable only after strategy testing.
MSTOCK_LIVE_TRADING_ENABLED=false
# Application logger settings are server-side .env only; restart the server after changes.
APP_LOG_PATH=logs/mstock-app.log
APP_LOG_MAX_MB=10
```
For Oracle Database, fill `ORACLE_DB_USER`, `ORACLE_DB_PASSWORD`, and `ORACLE_DB_DSN` in the same server-side `.env`. To use wallet-based mTLS, set `ORACLE_WALLET_DIR` to the extracted wallet folder and `ORACLE_WALLET_PASSWORD` to the wallet download password, then choose **mTLS wallet** in **Market Candle Database → Test Oracle**. The wallet password is not the database password and is never sent to the browser; wallet files and ZIPs must not be committed. See [DB_IMPLEMENTATION_GUIDE.md](DB_IMPLEMENTATION_GUIDE.md).
After starting the app, click **Connect MStock** in the header to authenticate using server `.env` values only. Type B automatic login requires `MSTOCK_TOTP_SECRET`; interactive credentials, OTPs, and pasted access tokens are not accepted. Live orders remain disabled unless `MSTOCK_LIVE_TRADING_ENABLED=true` is set on the server and **Auto LIVE MStock Orders** is explicitly armed in Live Monitor. When enabled, new buys require a fresh current-date Type B WebSocket Snap Quote for the exact PE token and a midpoint spread no greater than `0.50%`; unavailable, malformed, wrong-token, stale, future-dated, or wide depth fails closed. MStock's exchange timestamp is provider supplied and cannot be independently certified by this app; the market-order fill may differ from the observed book. Existing positions continue to be reconciled using fresh date-checked PE candles while the server and authenticated MStock session remain active. Closing the browser warns about unresolved positions; disconnecting requires confirmation. Every server API call and MStock response is logged with secrets redacted and automatic size rotation.

### Import the local NSE/BSE bhavcopy ZIP archives

The legacy generic `nifty_gainer_pe.bhavcopy` path has been retired. NSE cash, NSE derivatives, and BSE cash ZIP members now have a separate destination, `RAW_NSE_BSE_BHAVCOPY`; MStock candle/OHLC tables are unchanged. The importer streams directly from ZIP files under `data/NSE_BSE_BHAVCOPY` and does not extract them.

1. In **Market Database**, create the current OCI raw tables, including `RAW_NSE_BSE_BHAVCOPY` and `RAW_INGESTION_RUNS`. The importer checks required column names and Oracle data types before writing; an older or partially compatible table is rejected.
2. Install the Python Oracle driver if it is not already available: `python -m pip install oracledb`.
3. Run a read-only dry run first; dry run is the default and validates every selected member without contacting or writing to OCI:

   ```powershell
   python scripts/import_nse_bse_bhavcopy.py
   python scripts/import_nse_bse_bhavcopy.py --from-date 2026-04-01 --to-date 2026-04-30
   ```

4. Review member row counts/errors, then explicitly enable writes only after the dry run and a controlled single-date-per-format check:

   ```powershell
   python scripts/import_nse_bse_bhavcopy.py --from-date 2026-04-01 --to-date 2026-04-01 --apply
   ```

The Oracle credentials are read from the repository `.env` using `ORACLE_DB_USER`, `ORACLE_DB_PASSWORD`, and `ORACLE_DB_DSN` (and wallet settings when configured). `--archive <zip-basename>` can limit the run to a particular archive; `--from-date` and `--to-date` filter daily members. Before any `--apply` writes, the importer validates every selected member and refuses the run if any member is malformed. Each member is committed in bounded batches, merged by a required deterministic 64-character source key for replay safety, and logged to `RAW_INGESTION_RUNS` with the source ZIP/member and verified row count. The table keeps NSE cash/BSE turnover as `INR` and NSEFO `VAL_INLAKH` as `INR_LAKH`; these source units are not normalized or conflated. Empty BSE placeholder rows (no security code, no other values, zero OHLC) are reported as skipped, not persisted as securities. The importer does not delete or migrate any previously deployed legacy table, and no OCI import is performed by a dry run.

### 3. Start Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

---

## ⚡ NSE Intraday Breakout Detection Strategy (`Breakout Scanner` Tab)

In addition to the Nifty Top Gainer PE strategy, the dashboard includes a complete causal 1-minute **NSE Intraday Breakout Detection Engine** (`src/breakout/`) spanning the **Nifty 500 Universe**:

- **Date-checked Live Scanner (`/api/breakout/live-scan`)**:
  - Uses current-session MStock Type B minute candles and shows each candidate's date and last candle time. No synthetic price, quote, tick, or book depth fallback is shown; missing symbols are omitted.
  - Nifty-relative strength and order-book imbalance are unavailable and excluded from live scoring until verified benchmark/depth feeds exist.
  - Supports **Top 20 Only** toggle, status filters, configurable score weights, and explainable indicator score breakdowns.
- **Breakout Indicators (`src/breakout/indicators.ts`)**:
  - Indicators include Opening Range Breakout, rolling highs, VWAP, RVOL, volume spike, ATR compression, consolidation tightness, EMA alignment, relative strength, and optional depth. Live scoring excludes relative-strength/depth inputs until their source data is verified.
- **Historical Breakout Backtest**:
  - Temporarily unavailable (`503`); it previously generated synthetic candles and must be rewired to verified historical MStock candles before returning results.
- **Read-Only Live Paper Trading Blotter (`/api/breakout/paper-trades*`)**:
  - Auto/manual paper entries require a fresh current-date scanner candidate, use its server-side price and indicators, and show the candle date/time. Current paper marks are labeled with their source time; stale marks are not treated as current values.

### Baseline Restoration Point
If you ever need to roll back strictly to the baseline Nifty Top Gainer PE Bot prior to the breakout scanner integration:
```bash
git checkout v1.0-nifty-gainer-pe-baseline
```

---

## 🛠️ Recent Updates & Progress (2026-12-14 / 15)

- **MStock Authentication**: The header button signs in using server `.env` credentials only; interactive credentials, OTP entry, and direct access-token login are unavailable.
- **Merged PE Backtest Tab + Profit Target % Exit**: Combined **Date Range Fetcher** and **Backtest Trades** into a single **PE Backtest** tab (`src/App.tsx`), and added an optional **Profit Target % Exit Trigger** (`targetProfitPct`) that scans 1-minute `PE` candles and exits early when the target is hit before the time cutoff (`server.ts`).
- **Two Backtesting Modes Documented**: Added step-by-step examples and button-by-button explanations in [USER_GUIDE.md](USER_GUIDE.md) for **Unexpired PE Contracts** (`PE Backtest`) vs. **Expired Contracts** (`Stock Short (PE Proxy)`).
- **Multi-Day Ranking & Session Fixes**: Fixed multi-day vs. single-day `ONE_DAY` ranking drift in `/api/mstock/backtest` (`server.ts`), fixed `StockShortBacktestTab.tsx` session header auth, and restored `src/data/candleData.ts`.
- **Oracle Cloud Lakehouse DB Prep**: Added pooled Oracle clients (`src/db/oracleLakehouseDb.ts`, `scripts/oracle_lakehouse_db.py`), `.env.example` template, a **Test Oracle Connection** button in `MarketDatabaseTab.tsx` (`POST /api/db/oracle/test`), and [DB_IMPLEMENTATION_GUIDE.md](DB_IMPLEMENTATION_GUIDE.md) (see [PROJECT_STATUS.md](PROJECT_STATUS.md) & [CHANGELOG.md](CHANGELOG.md)).