# Nifty Top Gainer PE Trading Bot & Web Dashboard

Welcome to the **Nifty Top Gainer PE Bot**, an algorithmic options trading and backtesting suite designed for Nifty 50 intraday momentum breakdown strategies.

---

## 📈 Strategy Overview

The strategy captures aggressive intraday momentum by trading Put Options (PE) on the top-performing Nifty 50 stock at market open:

1. **Market Open Scan (09:15 AM IST)**: At market open, the bot ranks all Nifty 50 constituents by percentage gain/gap.
2. **Breakdown Trigger (09:15 - 09:30 AM)**: If the first 1-minute candle's low breaks below its open price, a breakdown is confirmed.
3. **Execution**: Automatically buys the At-The-Money (ATM) Put Option (PE) of that top gainer stock.
4. **Exit Discipline**: Hard exit after 15 minutes, or upon hitting profit targets (₹2,000) or stop-loss limits.

---

## 📊 Features of the Web Dashboard

- **Backtest Results & Analytics**: Switch between multiple backtest datasets (`Jan Full`, `MStock Historical`, `Quick Test`).
- **Performance Metrics**: Total P&L, Win Rate, Profit Factor, Max Drawdown, Sharpe Ratio, and Total Trades.
- **Visualizations**: Cumulative equity curve, P&L distribution, and trade duration vs. return scatter analysis.
- **Trade Execution Log**: Filter by wins/losses, search by symbol, and export trade logs to CSV.
- **Live Strategy Monitor**: Real-time simulation console and WebSocket feed logs for paper trading.
- **Configuration & Data Fetcher**: Strategy risk limits, universe symbols, and MStock historical data retrieval tool.

---

## 🚀 How to Run & Backtest with Live Data

### 1. Installation & Setup
Ensure dependencies are installed:
```bash
npm install
```

### 2. Run the Web Dashboard
Start the development server on port 3000:
```bash
npm run dev
```
Open your browser to access the interactive web dashboard.

### 3. Backtesting with MStock Historical Data
To run backtests using real historical 1-minute equity candles from MStock:
1. Configure your MStock API credentials in `.env`:
   ```env
   MSTOCK_API_KEY=your_api_key
   MSTOCK_USER_ID=your_user_id
   MSTOCK_PASSWORD=your_password
   MSTOCK_TOTP_SECRET=your_totp_secret
   ```
2. Fetch historical data or load CSV candle files into the data loader.
3. View and analyze results instantly in the **Backtest Results** tab of the web dashboard.