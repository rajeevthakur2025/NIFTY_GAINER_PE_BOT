# Nifty Top Gainer PE Strategy - User Guide

## Overview
The **Nifty Top Gainer PE Bot** is an algorithmic trading system that implements the momentum breakdown strategy:
> **Buy Put Option (PE) on the Nifty 50 Top Gainer when opening candles break down, evaluated across an extended 45-minute window from 09:15 to 10:00 AM IST.**

---

## 🎯 Top Gainer Opening Selection Logic

### Formula
At market open (09:15:00 AM IST), the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:

$$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$

All 50 stocks are ranked in descending order. By default, **Rank #1** (highest opening percentage gain) is traded, and you can also configure the engine to trade **Rank #2, #3, or #4** (individually or together) from the **Backtest Runner** or **Configuration → Strategy Rules & Gainer Ranking** card.
- *Zero-Mock Archive Notice*: The offline January 2024 archive contains verified **Rank #1** records only. If you select Ranks #2–#4 without Live MStock API credentials, the dashboard explicitly warns you instead of fabricating offline Rank #2–#4 trades.

### Why You Must Compare All 50 Stocks
A single stock cannot be evaluated in isolation. For example:
- On **2024-01-01**:
  - `TECHM`: $\text{PrevClose} = ₹1,250.00$, $\text{Open} = ₹1,301.50 \rightarrow \mathbf{+4.12\%}$ **(Rank #1 Winner)**
  - `INDUSINDBK`: $\text{PrevClose} = ₹1,550.00$, $\text{Open} = ₹1,600.00 \rightarrow \mathbf{+3.23\%}$ **(Rank #4)**
  - `RELIANCE`: $\text{PrevClose} = ₹2,500.00$, $\text{Open} = ₹2,525.00 \rightarrow \mathbf{+1.00\%}$
- Because **+4.12% > +3.23%**, Tech Mahindra won Rank #1 on January 1, 2024 (`TECHM24JAN3150PE`), while IndusInd Bank ranked #4 (`+3.23%`).
- IndusInd Bank won Rank #1 on **2024-01-19** with a **+4.55%** gap (`INDUSINDBK24JAN2500PE`).

---

## ⏱️ Configurable Wait Duration (5–45 Min) & Timing Benchmarks

In the **Backtest Runner** or **Configuration** tab, adjust the **Wait Duration From Open** slider (`5–45` minutes from `09:15 AM`, or click quick presets `10m`, `15m`, `20m`, `30m`, `45m`):
- **10m Wait** → Exit at `09:25 AM IST`
- **15m Wait (Default)** → Exit at `09:30 AM IST`
- **20m Wait** → Exit at `09:35 AM IST`
- **30m Wait** → Exit at `09:45 AM IST`
- **45m Wait** → Exit at `10:00 AM IST`

Your saved wait duration is highlighted as a quick-jump milestone in the **45-Min Replay** tab and can be compared live against the 3 standard exit windows in **Backtest Results**:

Understanding when to exit is the critical determinant of profitability in intraday options trading:

### 1. Strategy A: 15-Min Quick Scalp (Exit @ 09:30 AM)
- **Holding Period**: 14 minutes (09:16 to 09:30 AM).
- **Core Philosophy**: Anti-Theta Shield. Capture the initial morning panic drop as the opening gap gets filled, then exit before intraday time decay sets in.
- **When to Use**: High implied volatility days or choppy market conditions where stocks quickly form a morning base.

### 2. Strategy B: 30-Min Trend Extension (Exit @ 09:45 AM)
- **Holding Period**: 29 minutes (09:16 to 09:45 AM).
- **Core Philosophy**: Momentum Continuation. If the stock breaks below its opening low around 09:30 AM, heavy institutional stop-loss triggers follow, sending the Put option to its peak intraday valuation.
- **When to Use**: Strong market trend days where the top gainer experiences high volume breakdown below the 09:20 AM low.

### 3. Strategy C: 45-Min Full Session (Exit @ 10:00 AM)
- **Holding Period**: 44 minutes (09:16 to 10:00 AM).
- **Core Philosophy**: Complete Opening Cycle. Holds through secondary pullbacks up to the 10:00 AM institutional settlement period.
- **When to Use**: Deep secular downtrends. On typical days, option values suffer from volatility crush (IV drop) and short-covering bounces by 10:00 AM.

---

## ⚡ Microsecond & Sub-Minute Level-2 Tick Data

The Replay Simulator provides a dedicated **Tick-by-Tick Feed Drawer**:
1. **Synchronized Feeds**: For every single minute between 09:15 and 10:00 AM, inspect both underlying spot prices and Put option premiums.
2. **Order Book Microstructure**: View Best Bid, Best Ask, Spread, and Tick Trade Volume.
3. **Aggressor Flow**: Green tags represent Buyer Aggressor (trades executed at the ask), while red tags represent Seller Aggressor (trades executed at the bid).
4. **CSV Exports (Both Stock & PE)**: In the **Tick-by-Tick Feed** drawer, use **Download 1-Min Candles CSV (Stock & PE)** for minute-by-minute OHLCV data or **Download Ticks CSV (Stock & PE)** for the full 230-tick microstructure stream.

---

## 🛡️ Zero Mock Policy & CSV Data Verification

1. **No Black-Scholes Synthetic Pricing**: All synthetic option pricing models have been completely removed.
2. **Verified Archive Records**: The application uses authentic MStock historical archive records (`backtest_jan_full.json`).
3. **Explicit Missing Data Handling**: If dates outside the January 2024 archive or Ranks #2–#4 are selected without live broker credentials, the system explicitly reports what data is missing rather than generating fake or mocked trades.
4. **3 CSV Export Formats for Traded PE & Underlying Stock**:
   - **Download Trades CSV (PE + Stock)** *(Backtest Results)*: Includes Gainer Rank, Underlying Stock (`PrevClose`, `Open`, `09:16 Spot`, `Exit Spot`), Traded PE Contract, PE Entry/Exit, Configured Wait Time/Exit, 09:30/09:45/10:00 comparisons, and rationales.
   - **Download 1-Min Candle CSV (Stock & PE)** *(Backtest Results, Replay Drawer, and Deep Trade Explainer Modal)*: Synchronized 1-minute Stock OHLCV and PE OHLC bars from `09:15` to `10:00 AM`.
   - **Download Ticks CSV (Stock & PE)** *(Replay Tick Feed)*: Sub-minute Spot LTP/Bid/Ask paired with PE LTP/Bid/Ask, spread, volume, and aggressor flow.
5. **Deep Trade Explainer Modal**: Clicking "Explain Trade 🔍" on any trade row displays a 5-part breakdown (plus a one-click per-trade Stock & PE Candle CSV export):
   - *Why the stock was selected*: Explains the 09:15 AM opening gap calculation vs all 49 other stocks.
   - *Why the Put trade entered at that price*: Explains the 09:16 AM 1-minute breakdown trigger (`Low < Open`) and exchange midpoint execution price.
   - *Why the trade exited at that price*: Explains the 09:30 AM 15-minute square-off rule or target trigger.
   - *Timing Strategy Comparison*: Shows side-by-side performance at 09:30, 09:45, and 10:00 AM with optimal recommendation.
   - *Complete financial breakdown*: Displays lot quantity, deployed capital, gross P&L, commission, and net realized P&L.
6. **Interactive Position Sizing & Maximum Risk Calculator**:
   - Located in the **Configuration tab**, this widget dynamically computes the optimal lot size based on account capital (e.g. ₹5,00,000), risk tolerance per trade (e.g. 2.0%), and market volatility (India VIX).
   - **Volatility Adjustment**: Downscales position sizes during high volatility (VIX > 16) or extreme event volatility (VIX > 22) to protect capital against wide opening swings.
   - **Safety Limits**: Alerts traders if a single contract lot exceeds the allowed risk budget or consumes > 50% of portfolio liquidity.
   - **One-Click Sync**: Click "Save & Sync Risk Parameters to Trading Engine" to apply the calibrated capital and risk levels across the backtesting and live execution suites.
7. **Historic Combination Matrix Tester (`Combination Matrix` tab)**:
   - Test a single date (e.g. `2024-01-01`) or full multi-day range across Gainer Ranks (`#1 Top`, `#2 2nd`, `#3 3rd`, `#4 4th`) and every 5-minute exit interval (`5m` @ `09:20`, `10m` @ `09:25`, `15m` @ `09:30`, `20m` @ `09:35`, `25m` @ `09:40`, `30m` @ `09:45`, `35m` @ `09:50`, `40m` @ `09:55`, `45m` @ `10:00 AM`).
   - Identify the most profitable and highest win-rate combination in the heatmap, click any cell to inspect underlying stock and PE prices, export the matrix CSV, or click **Apply Setup** to adopt the winning parameters.
8. **Read-Only Live Market Paper Trading (`Live Monitor` tab)**:
   - Uses a backend Express proxy (`server.ts`) to talk to `api.mstock.trade` securely without browser CORS issues. **Live broker trading is hard-blocked** (order routes return HTTP `403`, and outbound calls pass a strict read-only market-data allowlist).
   - Defaults to **MStock Type B API** (with Type A option available), supporting `.env` auto-login, 2-step **6-digit TOTP / SMS OTP verification**, or pasting a daily access token.
   - Polls live Nifty 50 OHLC quotes (`((Open - PrevClose) / PrevClose) * 100`), streams live 1-minute Stock & ATM PE candles, evaluates the `Low < Open` first-candle breakdown trigger, and tracks simulated paper P&L with CSV export.
9. **Configurable Application Action Logger (`Configuration` tab & `.env`)**:
   - Every server endpoint call, outbound MStock API quote/candle response, backtest, combination matrix run, paper trade entry/exit, and CSV export is logged in structured JSON lines (with API keys, passwords, TOTP secrets, and tokens automatically `[REDACTED]`).
   - Configure `APP_LOG_PATH` (e.g. `D:\MStockLogs\mstock-app.log` on Windows to save space on `C:` drive) and `APP_LOG_MAX_MB` (auto-rotation cap, default `10` MB) in `.env` or in **Configuration → Application Action Logger & Disk Storage Path**.

---

## ⚡ Using the NSE Intraday Breakout Scanner (`Breakout Scanner` Tab)

1. **Live Scanner & Top 20 Focus**:
   - Open the **Breakout Scanner** tab and click **Scan Market** (or enable **Auto-Poll 1m**) to evaluate Nifty 500 breakout candidates.
   - Use the **Top 20** toggle and category filters (**All**, **Confirmed**, **Pre-Breakout**, **Failed**) to inspect **Price / VWAP**, **Breakout Level**, **RVOL**, **RS vs Nifty**, **Signal Time**, and the **0–100 Breakout Score**.
   - Click any row to expand the **Explainable Score Breakdown** (10 indicator metrics + active weight renormalization) and configure custom weights in the **Scoring Config** drawer.
2. **Historical Backtest & In-Sample / Out-of-Sample Check**:
   - Switch to the **Historical Backtest** sub-view, configure **Days**, **Min Score**, **Stop-Loss Mode** (`Fixed %`, `Trailing Stop`, or `Candle Low`), **Target %**, and **Position Capital**, then click **Run Backtest**.
   - Review net metrics after Indian statutory charges, **Time-of-Day performance** (Morning / Midday / Afternoon), **70/30 In-Sample vs Out-of-Sample** comparison, and click **Export Backtest CSV** to download the full execution blotter.
3. **Read-Only Paper Trading Blotter**:
   - Click **Buy Paper** on any candidate (or allow auto-entry for score ≥ 65 breakouts) to track open positions with live **Unrealized P&L**, **MFE/MAE**, and **SL/Target** triggers.
   - Use **Square Off** to close an active trade or double-click **Reset Blotter** to clear paper trades. Real broker orders remain permanently blocked (`HTTP 403`).

---

## 📊 Two Backtesting Modes: Unexpired PE Contracts vs. Expired Contracts (Stock 1-Min Proxy)

Because MStock's historical API only serves **1-minute option candles for active (unexpired) NFO contracts**, the dashboard provides two distinct backtesting workflows depending on the date range you want to test.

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
- **Wait Duration From Open**: `15m` (Exit at `09:30 AM IST`)
- **Gainer Ranks**: `#1 Top`

**What Happens When You Click Each Button**:
- **`Run Backtest (15m Wait | Ranks #1)`**:
  - Sends the date range, capital, rank selection, and wait duration to the backend.
  - Fetches Nifty 50 daily + 1-minute equity candles for each trading day, ranks stocks by opening gap `((Open - PrevClose) / PrevClose) * 100`, resolves the active ATM `PE` contract from `OpenAPIScripMaster`, and fetches real 1-minute `PE` option candles.
  - Displays the **Summary KPI cards** and **Backtest Trades table** directly below the form. *(If a contract in that range has already expired, MStock will return no option candles—use Test Case 2 for those dates.)*
- **`Explain Trade 🔍`** *(on any row)*: Opens the 5-part trade explainer modal (gap rank vs. Nifty 50, `09:16` breakdown trigger, `PE` entry/exit prices, `09:30 / 09:45 / 10:00` timing comparison, and net P&L after charges).
- **`Download Trades CSV (PE + Stock)`**: Downloads a CSV with both underlying stock metrics (`PrevClose`, `Open`, `09:16 Spot`, `Exit Spot`) and `PE` contract entry/exit/P&L.
- **`45-Min Replay`**: Jumps to the **45-Min Tick & Replay** tab to inspect minute-by-minute candles and ticks.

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
  - Ranks the top opening gap gainers each morning, checks the `09:16` breakdown trigger (`Low < Open`), simulates shorting the equity at the entry candle and covering after `Wait Duration`, and renders **Triggered Signals**, **Win Rate**, **Open-Break Correlation**, and the trade-by-trade equity table.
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