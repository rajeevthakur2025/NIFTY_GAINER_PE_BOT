# Nifty Top Gainer PE Strategy - User Guide

## Overview
The **Nifty Top Gainer PE Bot** is an algorithmic trading system that implements the momentum breakdown strategy:
> **Buy a Put Option (PE) on a selected Nifty 50 opening gainer when its first spot candle drops at least the configured threshold (default 0.20%) below its open, during one configurable IST entry window.**

Market-data panels label whether values are current-session MStock data, historical candles, or locally stored/imported records. These labels include dates/times where available but do not independently certify provider timestamps against the exchange; current-session values are cleared when their latest validated candle exceeds the 120-second freshness limit.

---

## 🎯 Top Gainer Opening Selection Logic

### Formula
At market open (09:15:00 AM IST), the bot ranks Nifty constituents with valid, date-matched previous-session close and current-session opening data using:

$$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$

Only symbols with valid daily ranking inputs for the requested market date are ranked. Live Monitor ranks from MStock date-stamped previous-session daily closes and current-session minute candles; symbols missing either input are omitted. The timestamp is provider-supplied, not independently exchange-certified.
- *Zero-Mock Archive Notice*: The January 2024 option archive lacks underlying 09:15 candle OHLC, so those legacy rows cannot verify the configured opening-drop threshold (default 0.20%) and are withheld. Connect MStock for date-matched spot and PE candles.

### Ranking Coverage

Rank is calculated as `((Open - PrevClose) / PrevClose) × 100` from date-stamped inputs. Results can include fewer than 50 symbols when MStock candles are missing or fail validation; omitted symbols are not filled with cached, offline, or estimated prices.

---

## ⏱️ PE Entry Window and Exit Rules

In **PE Backtest** and **Live Monitor**, configure one `Start` / `End` window in IST (default `09:15–09:30`). The Start is inclusive; End is an exclusive entry cutoff and a hard exit. For example, with `09:15–09:30`, new entries are allowed from `09:15` until just before `09:30`, and any open position is hard-exited at `09:30`.

Set the shared opening-drop threshold in **Configuration** (default `0.20%`; allowed range `0.01–5.00%`). The first spot candle must have a low at least that configured percentage below its open: `((Open - Low) / Open) × 100 ≥ threshold`. PE Backtest then selects the first valid PE candle within the window; Live Monitor only submits new automatic entries while the window is open.

Open PE positions exit at the first applicable condition: the profit target (`+10%` in Live Monitor), the selected `5–45` minute maximum hold measured from entry/fill, or the window-end hard exit. The backtest's `15m`, `30m`, and `45m` comparisons are also measured from the actual entry and capped by End. There is no stop-loss.

---

## ⏱️ Replay Data Availability

Replay displays date-specific minute candles only when a selected trade contains them. The old hard-coded reference candles are disabled. The app does not currently store exchange tick streams or order-book depth; it never infers ticks, bid/ask, spreads, volumes, or aggressor labels from OHLC candles. Tick CSVs contain rows only if actual exchange ticks were recorded.

---

## 🛡️ Zero Mock Policy & CSV Data Verification

1. **Current-session scanner gate**: Breakout Scanner candidates require current-date MStock Type B minute candles, at least 21 valid bars, and a latest bar no more than 120 seconds old. Missing symbols are omitted; no offline fallback prices are displayed.
2. **Source timestamp limitation**: Each market-data panel identifies its source and date/time where available. MStock REST timestamps are provider supplied and cannot be independently certified here; labels are not absolute proof that a feed reflects the exchange at that exact instant. CSV source tags are user supplied and are not authenticated.
3. **Gate Verification**: PE Backtest requires a date-matched 09:15 underlying spot candle that meets the configured opening-drop threshold and the first valid PE candle inside the configured entry window. January 2024 archive rows missing the spot candle are withheld.
4. **Explicit Missing Data Handling**: Missing dates, candles, or exact exit bars are reported or omitted; the app does not repeat a prior price as a substitute.
5. **CSV Export Availability**:
   - **Download Trades CSV (PE + Stock)** *(Backtest Results)*: Includes Gainer Rank, actual opening-drop percentage, configured threshold, entry window, entry/exit times, underlying and PE prices, hold duration, benchmark exits, data provenance, and rationales; missing values are left blank rather than represented as zero.
   - **Download 1-Min Candle CSV (Stock & PE)** *(when the trade has source candles)*: Exports only recorded OHLC bars; the Replay tab does not fill missing candles with reference values.
   - **Download Ticks CSV (Stock & PE)** *(when recorded ticks exist)*: Exports raw stored exchange ticks only; no tick simulation is generated.
6. **Deep Trade Explainer Modal**: Clicking "Explain Trade 🔍" on a trade with verified source candles displays its source date and trade details:
   - *Why the stock was selected*: Explains the 09:15 AM opening gap calculation vs all 49 other stocks.
   - *Why the Put trade entered at that price*: Explains the 0.20% opening-drop gate and first valid PE candle within the selected entry window.
   - *Why the trade exited at that price*: Explains the profit target, entry-relative hold limit, or window-end hard exit.
   - *Timing Strategy Comparison*: Shows side-by-side 15m, 30m, and 45m holds from the actual entry, capped at the hard exit.
   - *Complete financial breakdown*: Displays lot quantity, deployed capital, gross P&L, commission, and net realized P&L.
7. **Interactive Position Sizing Scenario**:
   - Uses account/risk settings, a manually entered PE premium, and a current-day MStock lot size when available. It does not fetch or certify the manual premium; lot-based calculations are unavailable without today's Scrip Master lot.
   - No preset VIX value is used because the app has no verified VIX feed. The output is a sizing scenario, not a quote, broker order, or recommendation.
8. **Historic Combination Matrix Tester (`Combination Matrix` tab)**:
   - Uses date-specific source candles only. The legacy January 2024 modeled curve is withheld when underlying or option candles cannot be verified; missing exit bars are omitted.
9. **Live Market Monitor (`Live Monitor` tab)**:
   - Uses a backend Express proxy to fetch current-date Type B minute candles; the screen labels its source, each rank row includes the date and latest candle time, and previous close includes its source date. Old rows are cleared if a refresh fails validation or the newest candle becomes older than 120 seconds.
   - **Historical Nifty 50 Opening-Gain Verification**: choose a market date and load the 50 symbols in the app’s configured Nifty list. The table shows each available previous close/date, exact 09:15 candle open and opening-gap percentage, session daily close, full-day change, ranks for both percentages, verification status, and a CSV export. Missing candles remain unavailable; today’s full-day percentage is withheld until 15:30 IST. This uses MStock Type B historical candles and does not independently reconstruct historical Nifty membership or certify provider timestamps against the exchange.
   - Uses **MStock Type B API** only, supporting `.env` auto-login, 2-step **6-digit TOTP / SMS OTP verification**, or pasting a daily access token.
   - Polls only current-date spot/PE candles that pass source-date and freshness checks. A persistent source note explains that MStock timestamps are provider supplied. Configure one IST Start/End window; automatic entries use the shared opening-drop threshold from **Configuration** (default `0.20%`). Manual paper entry and mark/exit updates require a fresh PE candle.
   - **Real orders are disabled by default**. New entries require both `MSTOCK_LIVE_TRADING_ENABLED=true` on the server and the separate Live Monitor auto-order opt-in, plus an authenticated Type B session. Before each buy, the server subscribes to MStock's WebSocket Snap Quote for the exact PE token and requires a current-IST-date exchange timestamp no more than 5 seconds old, valid two-sided depth, and a midpoint spread ≤`0.50%`; unavailable or invalid data fails closed. The timestamp is MStock supplied, not independently exchange-certified, and a market order can slip after the snapshot.
   - Existing positions are reconciled using fresh date-checked PE candles; time-based and window exits remain managed by the server while it and the authenticated MStock session are active. If price candles are stale, target checks are not made using the old mark. There is no stop-loss.
   - **Closing or disconnecting:** Closing the browser shows a warning when unresolved positions exist. Server-side exits continue only while the server is running and the MStock session remains authenticated. Disconnecting from Live Monitor or Configuration requires confirmation when live orders are unresolved; confirm that the position is closed or that you are taking over monitoring in MStock.
9. **Configurable Application Action Logger (`Configuration` tab & `.env`)**:
   - Every server endpoint call, outbound MStock response, backtest, combination matrix run, paper/live trade event, and CSV export is logged in structured JSON lines (with API keys, passwords, TOTP secrets, and tokens automatically `[REDACTED]`).
   - Configure `APP_LOG_PATH` (e.g. `D:\MStockLogs\mstock-app.log` on Windows to save space on `C:` drive) and `APP_LOG_MAX_MB` (auto-rotation cap, default `10` MB) in `.env` or in **Configuration → Application logs**.

## MStock Data Downloader (`Data Downloader` tab)

- Connect an authenticated **Type B** MStock session, choose NSE or NFO, search for a symbol/contract in the MStock ScripMaster, and select the returned token before requesting data. The page never accepts an arbitrary URL or token that is not revalidated against ScripMaster.
- Supported read-only endpoints are **Intraday Candles** (current market date; 1-minute or 5-minute), **Historical Candles** (1-minute, 5-minute, or daily; choose a date range), and **Market Quote** (LTP or OHLC). Historical requests are limited to 31 calendar days for minute candles or 366 days for daily candles and request the 09:15–15:30 IST session.
- The page shows the exact upstream method, path, safe request parameters, MStock HTTP status, response-received time, provider error message, and raw response. Candle rows also show the latest earlier date-stamped MStock daily close for each candle session; historical daily rows are matched to their preceding trading-session candle, so weekends and holidays are skipped. The close and its source date are included in candle CSV exports; when no valid prior daily candle is returned, the value remains unavailable. The additional read-only daily-history lookup and its status/parameters are shown separately, while the original provider response remains unchanged in JSON.
- Market values shown here are returned by MStock for that request; the page does not substitute cached or synthetic prices. REST timestamps are provider supplied and cannot be independently certified by the exchange. Quotes may not include a timestamp, so a response-received time is not proof of quote freshness. This page cannot place, modify, or cancel orders.

---

## ⚡ Using the NSE Intraday Breakout Scanner (`Breakout Scanner` Tab)

1. **Live Scanner & Top 20 Focus**:
   - Open **Breakout Scanner** and click **Scan Market** (or wait for the 1-minute auto-scan). Candidates require current-date MStock Type B candles, at least 21 valid bars, and a latest bar no more than 120 seconds old.
   - Use the **Top 20** toggle and category filters to inspect prices and scores. Each candidate shows its market date and last candle time; symbols without validated candles are omitted.
   - Relative strength and order-book depth are unavailable and excluded from live scoring until verified benchmark/depth feeds are implemented.
   - Click a row to expand the score breakdown. The manual paper action uses the server-side candidate price, not a browser-supplied or default price.
2. **Historical Backtest**:
   - Temporarily unavailable (`503`); it remains disabled until its synthetic-candle implementation is replaced by date-verified historical MStock candles.
3. **Read-Only Paper Trading Blotter**:
   - Manual/automatic paper entries require a fresh server-side candidate. Paper marks show their last candle date/time; stale mark prices and P&L are hidden.
   - Use **Square Off** to close an active trade or double-click **Reset Blotter** to clear paper trades. Real broker orders remain permanently blocked (`HTTP 403`).

---

## 📊 Two Backtesting Modes: Unexpired PE Contracts vs. Expired Contracts (Stock 1-Min Proxy)

Because MStock's historical API only serves **1-minute option candles for active (unexpired) NFO contracts**, the dashboard provides two distinct backtesting workflows. The configurable PE entry window and shared opening-drop threshold (default `0.20%`) apply to **PE Backtest** and Live Monitor; **Stock Short (PE Proxy)** retains its own entry settings.

### Step 0: Connect MStock Once (Shared Across All Tabs)
1. Click **Configuration** in the left sidebar (or click the **Offline · Connect MStock** / **Env Ready · Connect MStock** pill in the top navbar).
2. Click **Connect Using .env** (or enter API Key + Password/TOTP, or paste a Daily Access Token).
3. Once connected, the top navbar turns green (**MStock Live API**) and all tabs share that session.

---

### Test Case 1: Unexpired PE Contracts (`PE Backtest` Tab)
Use this when testing **recent / current-expiry dates** where the ATM Put (`PE`) contract is still active in MStock `OpenAPIScripMaster`.

**Example**:
- **Start Date / End Date**: `2026-12-10` to `2026-12-14` (active expiry cycle)
- **Initial Capital**: `500000`
- **Entry Window**: `09:15–09:30 IST` (End is the hard exit)
- **Maximum Hold After Entry**: `15m`
- **PE Profit Target**: `+10%`
- **Gainer Ranks**: `#1 Top`

**What Happens When You Click Each Button**:
- **`Run Backtest`**:
  - Sends the date range, capital, rank selection, one entry window, hold duration, and profit target to the backend.
  - Fetches Nifty 50 daily + 1-minute equity candles for each trading day, ranks stocks by opening gap `((Open - PrevClose) / PrevClose) * 100`, requires the 09:15 spot candle to meet the configured opening-drop threshold, resolves the active ATM `PE` contract, and selects the first valid PE candle inside the window.
  - Exits at the profit target, maximum hold after entry, or window-end hard exit—whichever happens first. *(If an archived date lacks underlying 09:15 OHLC, the app cannot verify the gate and excludes those legacy rows; expired option contracts may also be unavailable from MStock.)*
- **`Explain Trade 🔍`** *(on any row)*: Shows the gainer rank, opening-drop percentage, selected entry window, entry/exit times and prices, timing comparisons measured from entry, and net P&L after charges.
- **`Download Trades CSV (PE + Stock)`**: Downloads underlying opening-drop data, window boundaries, PE entry/exit timestamps, hold duration, and results.
- **`45-Min Replay`**: Opens Replay. It shows date-specific minute candles only when available; this app does not currently store exchange ticks or order-book depth.

---

### Test Case 2: Expired Contracts — Stock Price 1-Min Candle Proxy (`Stock Short (PE Proxy)` Tab)
Use this for **older / expired contract dates** (e.g., last month or last year) where NFO `PE` option candles are no longer available from MStock, so you validate the exact same opening-gainer breakdown signal on **underlying equity 1-minute candles** (shorting the stock as a proxy for buying `PE`).

**Example**:
- **Universe**: `Nifty 50` (or `Nifty 500`)
- **Start Date / End Date**: `2026-11-01` to `2026-11-30` (expired contracts)
- **Gainer Ranks**: `#1`, `#2`
- **Entry Mode**: `Breakdown (< Open)`
- **Wait Duration**: `15m` (Exit at `09:30 AM IST`)

**What Happens When You Click Each Button**:
- **`Run Historical Equity Short Backtest`**:
  - Calls `POST /api/mstock/stock-short-backtest` using your active MStock session.
  - Fetches daily + 1-minute NSE equity candles for the selected universe & date range and **automatically saves them to local SQLite (`data/market_history.db`)** so repeat runs are near-instant.
  - Ranks only from date-stamped daily candles, cross-checks the daily open against the 09:15 minute candle, and uses exact source candles for entry, exit, and checkpoints. If any required bar is missing, that result is omitted instead of carrying forward a prior price.
- **`Connect MStock Session in Configuration First`** *(shown if not connected)*: Takes you straight to the **Configuration** tab to authenticate your single shared MStock session.

---

## 🚀 Running the Web Application

```bash
# 1. Install dependencies
npm install

# 2. Configure .env (MStock creds + optional APP_LOG_PATH / APP_LOG_MAX_MB)
cp .env.example .env

# 3. Start the dev server (Express + Vite on port 3000)
npm run dev

# 4. Build for production
npm run build
```
The dashboard is accessible on port `3000`.