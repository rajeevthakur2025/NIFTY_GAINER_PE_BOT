# Nifty Top Gainer PE Trading Bot & Web Dashboard

Welcome to the **Nifty Top Gainer PE Bot**, an algorithmic options trading and backtesting suite designed for Nifty 50 intraday momentum breakdown strategies, built on React, TypeScript, and Vite.

---

## 📈 Strategy Overview & Extended 45-Min Session

The strategy captures aggressive intraday momentum by trading Put Options (PE) on the top-performing Nifty 50 stock at market open, with analysis extending across a full **45-minute window (09:15 to 10:00 AM IST)**:

1. **Market Open Multi-Stock Scan & Configurable Gainer Rank (09:15 AM IST)**: At market open, the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:
   $$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$
   All 50 stocks are ranked descending. By default, **Rank #1** (highest positive gain) is selected, or you can toggle **Ranks #1, #2, #3, and #4** (single or multi-select) in the **Backtest Runner** or **Configuration** tab.
   - *Example*: On 2024-01-01, Tech Mahindra (TECHM) gained **+4.12%** (Rank #1), beating IndusInd Bank (+3.23%, Rank #4) and all other 49 stocks.
   - *Example*: On 2024-01-19, IndusInd Bank (INDUSINDBK) gained **+4.55%** (Rank #1), outperforming all other 49 stocks.
   - *Zero-Mock Archive Note*: The verified offline January 2024 archive stores Rank #1 trades only; scanning Ranks #2–#4 activates when Live MStock API credentials are configured.
2. **Breakdown Trigger (09:16 AM)**: The bot waits for the close of the first 1-minute candle (09:16:00 AM). If `Low < Open` (morning exhaustion), an order is filled for the At-The-Money (ATM) Put Option (PE) contract.
3. **Execution**: Automatically trades using authentic NSE F&O lot sizes (e.g., TECHM = 600, INDUSINDBK = 500, RELIANCE = 500).
4. **Configurable Wait Duration (5–45 Min)**: Configure the wait/hold duration anywhere from **5 to 45 minutes** from 09:15 AM open (e.g., 10m → 09:25, 15m → 09:30, 20m → 09:35, 30m → 09:45, 45m → 10:00 AM) via the slider or quick presets, and compare results against the 15m, 30m, and 45m benchmarks.

---

## ⏱️ Configurable Wait Time & Timing Strategies (09:20 to 10:00 AM)

Traders holding Put options past market open face the classic options trade-off: **Directional Delta vs. Theta Time Decay**. Set your custom wait duration (`5–45` minutes from 09:15 AM) or switch live in the Backtest Results tab between your **Custom Wait Exit** and the 3 benchmark exit rules:

| Strategy | Exit Time | Duration | Primary Benefit | Risk / Trade-off |
| :--- | :---: | :---: | :--- | :--- |
| **15-Min Quick Scalp** | 09:30 AM | 14 min | Completely shields position from intraday theta decay; locks rapid opening momentum drops. | Exits before secondary breakdown waves develop past opening lows. |
| **30-Min Trend Extension** | 09:45 AM | 29 min | Captures secondary breakdown waves when morning low breaks; highest average gross P&L on trending days. | Exposes option to 15 extra minutes of theta decay if stock chops. |
| **45-Min Full Session** | 10:00 AM | 44 min | Evaluates full morning trend cycles before midday liquidity drought sets in. | High risk of option premium erosion due to volatility crush and mean-reversion bounces. |

---

## ⚡ Level-2 Tick-by-Tick Feed Drawer

- **Synchronized Spot & Put Ticks**: Sub-minute tick stream showing simultaneous underlying stock prices and Put option premiums.
- **Microstructure Depth**: Best Bids, Best Asks, Bid-Ask Spreads, and Trade Aggressor (`BUY` Ask Hit vs `SELL` Bid Hit).
- **Interactive Scrubber**: Step through each of the 46 1-minute candles from 09:15 to 10:00 AM.
- **Export Dual-Asset CSVs (Stock & PE)**: Download both the **230-tick stream CSV** (`Spot_LTP/Bid/Ask` + `PE_LTP/Bid/Ask`) and the **1-minute OHLCV candle CSV** (`Stock_Open/High/Low/Close` + `PE_Open/High/Low/Close`) for independent Excel/Python verification.

---

## 🛡️ Zero Mock & Data Integrity Policy

- **No Synthetic Models**: The Black-Scholes synthetic option pricing model has been completely removed. Backtests run exclusively on verified historical MStock option archive records (`backtest_jan_full.json`).
- **Explicit Missing Data Handling**: If dates outside the January 2024 archive or Ranks #2–#4 are selected without live API credentials, the app explicitly reports what data is missing rather than generating fake or mocked trades.
- **Verification CSV Exports (Traded PE + Underlying Stock)**:
  - *Trades Summary CSV*: Exports Trade ID, Gainer Rank, Date, Underlying Stock (`PrevClose`, `Open`, `09:16 Spot`, `Exit Spot`), Traded PE Contract, PE Entry/Exit prices, Configured Wait Exit, 09:30/09:45/10:00 benchmarks, and Net P&L.
  - *1-Minute Candle CSV (Stock & PE)*: Available from Backtest Results, Replay Tick Drawer, and per-trade inside the Deep Trade Explainer modal.
  - *Tick-by-Tick CSV (Stock & PE)*: Sub-minute spot and PE quotes with bid/ask spreads and aggressor tags.

---

## 📊 Features of the Web Dashboard

- **Deep Trade Explainer Modal**: Explains for every single trade:
  1. *Why the stock was selected* (Rank #1 morning opening gap across all 50 stocks).
  2. *Why the Put trade happened at that entry price* (09:16 AM breakdown trigger & exchange midpoint execution).
  3. *Why the exit occurred at that exit price* (09:30 AM 15-minute square-off rule or target hit).
  4. *Timing Strategy Comparison* (Side-by-side performance at 09:30 vs 09:45 vs 10:00 AM with optimal recommendation).
  5. *Complete financial data breakdown* (Quantity, gross P&L, commission, net P&L).
- **Synchronized 45-Min Dual Candlestick Charts**: Spot price and ATM Put option premium OHLC candles side-by-side.
- **Tick-by-Tick Price Inspector**: Inspect Level-1 and Level-2 tick execution within any minute of the session.
- **Interactive Position Sizing & Maximum Risk Calculator**:
  - Calibrate option contract quantities, max rupee loss, and capital exposure dynamically based on account equity and market volatility (India VIX).
  - Volatility-adjusted lot sizing with 4 regime presets: Low (<12, 1.2x), Normal (12-16, 1.0x), High (16-22, 0.75x), and Extreme (>22, 0.5x).
  - Real-time calculation of max rupee loss, required margin, target profit (1:1 to 1:3 R:R), and breakeven win rate.
  - Automated safety alerts for single-lot risk limit violations and capital over-concentration (>50%).
  - One-click sync to save and apply calibrated risk settings to the backtest and live trading engine.
- **Authentic F&O Lot Sizes**: Stock-specific lot size multipliers for accurate P&L calculation.
- **Historic Combination Matrix Tester (`Combination Matrix` tab)**:
  - Runs batch evaluations across any Date or Date Range × Gainer Ranks (`#1`, `#2`, `#3`, `#4`) × all nine 5-minute exit windows (`5m` @ `09:20` through `45m` @ `10:00 AM`).
  - Displays a clickable **Profitability Heatmap**, **5-Minute Time Decay Curve**, **Most Profitable / Highest Win-Rate** insights, one-click `"Apply Setup"`, and **Export Matrix CSV**.

---

## 🚀 How to Run the Project Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Required for Live MStock Paper Trading)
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
# Configurable application logger (set a D:\ path on Windows to save C: drive space)
APP_LOG_PATH=logs/mstock-app.log
APP_LOG_MAX_MB=10
```
Then open the **Configuration** tab in the dashboard (or click the status pill in the top navbar) to authenticate once (via `.env`, 2-step TOTP/OTP, or daily access token)—all tabs share that read-only session (real broker orders are hard-blocked with HTTP `403` and an outbound read-only allowlist). Every server API call, outbound MStock response, backtest, matrix run, and paper trade is recorded (with secrets redacted and automatic size rotation) to the log file configured in `.env` (`APP_LOG_PATH`, `APP_LOG_MAX_MB`) or in **Configuration → Application Action Logger & Disk Storage Path**.

### 3. Start Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

---

## ⚡ NSE Intraday Breakout Detection Strategy (`Breakout Scanner` Tab)

In addition to the Nifty Top Gainer PE strategy, the dashboard includes a complete causal 1-minute **NSE Intraday Breakout Detection Engine** (`src/breakout/`) spanning the **Nifty 500 Universe**:

- **Top 20 & Categorized Scanner (`/api/breakout/live-scan`)**:
  - Filters and ranks stocks into **Pre-Breakout**, **Confirmed Breakout**, and **Failed Breakout** states, displaying **Current Price**, **VWAP & % Distance**, **Breakout Level**, **Relative Volume (RVOL)**, **Relative Strength vs Nifty**, **Signal Time**, and **0–100 Score**.
  - Supports **Top 20 Only** toggle, status filters, configurable score weights, and explainable indicator score breakdowns.
- **10 Causal Breakout Indicators (`src/breakout/indicators.ts`)**:
  - Opening Range Breakout (15m/30m ORB), Rolling Highs (20/50m), VWAP + 2σ Band, RVOL, Volume Spike, ATR Compression Ratio, Consolidation Tightness, EMA 20/50 Alignment, Relative Strength vs Nifty, and optional Bid-Ask Imbalance (auto-renormalizes weights when depth is unavailable).
- **Historical Backtesting Engine (`POST /api/breakout/backtest`)**:
  - Zero look-ahead causal evaluation with `FIXED_PERCENT`, `TRAILING_STOP`, and `CANDLE_LOW` stop-loss modes, target profit %, and `09:20–15:10 IST` market window controls.
  - Deducts full Indian intraday equity charges (**Brokerage, STT 0.025%, NSE Exchange Txn, SEBI, GST 18%, Stamp Duty 0.003%**) and reports **Expectancy**, **Profit Factor**, **Max Drawdown**, **False Breakout Rate**, **Morning/Midday/Afternoon session breakdown**, and **70/30 In-Sample vs Out-of-Sample** validation + CSV export.
- **Read-Only Live Paper Trading Blotter (`/api/breakout/paper-trades*`)**:
  - Polls MStock Type B FULL quotes (with deterministic candle fallback when offline), auto-enters confirmed breakouts above threshold, tracks **MFE/MAE** excursions, enforces SL/Target/Failed-Break exits, and preserves the hard `HTTP 403` live order placement block.

### Baseline Restoration Point
If you ever need to roll back strictly to the baseline Nifty Top Gainer PE Bot prior to the breakout scanner integration:
```bash
git checkout v1.0-nifty-gainer-pe-baseline
```

---

## 🛠️ Recent Updates & Progress (2026-12-14 / 15)

- **Single-Place MStock Authentication**: Consolidated MStock login (`.env` 1-click connect, credentials + OTP/TOTP, or daily access token) into the **Configuration** tab (`src/components/MStockConnectPanel.tsx`) with a clickable status badge in the top navbar.
- **Merged PE Backtest Tab + Profit Target % Exit**: Combined **Date Range Fetcher** and **Backtest Trades** into a single **PE Backtest** tab (`src/App.tsx`), and added an optional **Profit Target % Exit Trigger** (`targetProfitPct`) that scans 1-minute `PE` candles and exits early when the target is hit before the time cutoff (`server.ts`).
- **Two Backtesting Modes Documented**: Added step-by-step examples and button-by-button explanations in [USER_GUIDE.md](USER_GUIDE.md) for **Unexpired PE Contracts** (`PE Backtest`) vs. **Expired Contracts** (`Stock Short (PE Proxy)`).
- **Multi-Day Ranking & Session Fixes**: Fixed multi-day vs. single-day `ONE_DAY` ranking drift in `/api/mstock/backtest` (`server.ts`), fixed `StockShortBacktestTab.tsx` session header auth, and restored `src/data/candleData.ts`.
- **Oracle Cloud Lakehouse DB Prep**: Added pooled Oracle clients (`src/db/oracleLakehouseDb.ts`, `scripts/oracle_lakehouse_db.py`), `.env.example` template, a **Test Oracle Connection** button in `MarketDatabaseTab.tsx` (`POST /api/db/oracle/test`), and [DB_IMPLEMENTATION_GUIDE.md](DB_IMPLEMENTATION_GUIDE.md) (see [PROJECT_STATUS.md](PROJECT_STATUS.md) & [CHANGELOG.md](CHANGELOG.md)).