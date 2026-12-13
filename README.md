# Nifty Top Gainer PE Trading Bot & Web Dashboard

Welcome to the **Nifty Top Gainer PE Bot**, an algorithmic options trading and backtesting suite designed for Nifty 50 intraday momentum breakdown strategies, built on React, TypeScript, and Vite.

---

## 📈 Strategy Overview & Extended 45-Min Session

The strategy captures aggressive intraday momentum by trading Put Options (PE) on the top-performing Nifty 50 stock at market open, with analysis extending across a full **45-minute window (09:15 to 10:00 AM IST)**:

1. **Market Open Multi-Stock Scan (09:15 AM IST)**: At market open, the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:
   $$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$
   All 50 stocks are ranked descending, and the stock with **Rank #1** (highest positive gain) is selected.
   - *Example*: On 2024-01-01, Tech Mahindra (TECHM) gained **+4.12%**, beating IndusInd Bank (+3.23%) and all other 49 stocks to win Rank #1.
   - *Example*: On 2024-01-19, IndusInd Bank (INDUSINDBK) gained **+4.55%**, outperforming all other 49 stocks to win Rank #1.
2. **Breakdown Trigger (09:16 AM)**: The bot waits for the close of the first 1-minute candle (09:16:00 AM). If `Low < Open` (morning exhaustion), an order is filled for the At-The-Money (ATM) Put Option (PE) contract.
3. **Execution**: Automatically trades using authentic NSE F&O lot sizes (e.g., TECHM = 600, INDUSINDBK = 500, RELIANCE = 250).
4. **Extended 45-Min Horizon (09:15 - 10:00 AM)**: The session is extended by +30 minutes to evaluate three distinct timing exit strategies.

---

## ⏱️ Interactive Timing Strategies (09:30 vs 09:45 vs 10:00 AM)

Traders holding Put options past market open face the classic options trade-off: **Directional Delta vs. Theta Time Decay**. The dashboard provides interactive comparison across 3 timing exit rules:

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
- **Export Tick CSV**: Download all 230 granular session ticks for independent Excel/Python quant verification.

---

## 🛡️ Zero Mock & Data Integrity Policy

- **No Synthetic Models**: The Black-Scholes synthetic option pricing model has been completely removed. Backtests run exclusively on verified historical MStock option archive records (`backtest_jan_full.json`).
- **Explicit Missing Data Handling**: If dates outside the January 2024 archive are selected without live API credentials, the app explicitly states that data is missing rather than generating fake or mocked trades.
- **Verification CSV Export**: Every backtest run allows downloading a raw CSV file containing Trade IDs, dates, top gainer percentages, lot sizes, 09:30 / 09:45 / 10:00 AM exit prices, and actual entry/exit option prices for independent verification.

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
- **Authentic F&O Lot Sizes**: Stock-specific lot size multipliers for accurate P&L calculation.

---

## 🚀 How to Run the Project Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional for Live API)
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Add your MStock credentials:
```env
VITE_MSTOCK_API_KEY=your_api_key
VITE_MSTOCK_CLIENT_CODE=your_client_code
VITE_MSTOCK_PASSWORD=your_password
VITE_MSTOCK_TOTP_SECRET=your_totp_secret
```

### 3. Start Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.