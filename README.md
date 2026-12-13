# Nifty Top Gainer PE Trading Bot & Web Dashboard

Welcome to the **Nifty Top Gainer PE Bot**, an algorithmic options trading and backtesting suite designed for Nifty 50 intraday momentum breakdown strategies, built on React, TypeScript, and Vite.

---

## 📈 Strategy Overview

The strategy captures aggressive intraday momentum by trading Put Options (PE) on the top-performing Nifty 50 stock at market open:

1. **Market Open Multi-Stock Scan (09:15 AM IST)**: At market open, the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:
   $$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$
   All 50 stocks are ranked descending, and the stock with **Rank #1** (highest positive gain) is selected.
   - *Example*: On 2024-01-01, Tech Mahindra (TECHM) gained **+4.12%**, beating IndusInd Bank (+3.23%) and all other 49 stocks to win Rank #1.
   - *Example*: On 2024-01-19, IndusInd Bank (INDUSINDBK) gained **+4.55%**, outperforming all other 49 stocks to win Rank #1.
2. **Breakdown Trigger (09:15 - 09:30 AM)**: If the opening candle breaks down, the bot triggers an entry.
3. **Execution**: Automatically buys the At-The-Money (ATM) Put Option (PE) contract for that stock using authentic F&O lot sizes (e.g., TECHM = 600, INDUSINDBK = 500, RELIANCE = 250).
4. **Exit Discipline**: Hard exit after 15 minutes (09:30 AM), or upon hitting profit targets or stop-loss limits.

---

## 🛡️ Zero Mock & Data Integrity Policy

- **No Synthetic Models**: The Black-Scholes synthetic option pricing model has been completely removed. Backtests run exclusively on verified historical MStock option archive records (`backtest_jan_full.json`).
- **Explicit Missing Data Handling**: If dates outside the January 2024 archive are selected without live API credentials, the app explicitly states that data is missing rather than generating fake or mocked trades.
- **Verification CSV Export**: Every backtest run allows downloading a raw CSV file containing Trade IDs, dates, top gainer percentages, lot sizes, and actual entry/exit option prices for independent verification.

---

## 📊 Features of the Web Dashboard

- **Deep Trade Explainer Modal**: Explains for every single trade:
  1. *Why the stock was selected* (Rank #1 morning opening gap across all 50 stocks).
  2. *Why the Put trade happened at that entry price* (09:16 AM breakdown trigger & exchange midpoint execution).
  3. *Why the exit occurred at that exit price* (09:30 AM 15-minute square-off rule or target hit).
  4. *Complete financial data breakdown* (Quantity, gross P&L, commission, net P&L).
- **15-Min Candle & Put Premium Replay**: Step-by-step 1-minute replay of underlying spot candles alongside ATM Put option premium movement.
- **Authentic F&O Lot Sizes**: Stock-specific lot size multipliers for accurate P&L calculation.
- **CSV Data Export with Rationale**: Exports full verification CSV with trade reasons included.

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
*(Note: If no credentials are provided, the app automatically runs in offline verified archive mode covering January 2024.)*

### 3. Start the Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

### 4. Build for Production
```bash
npm run build
```