# Nifty Top Gainer PE Strategy - User Guide

## Overview
The **Nifty Top Gainer PE Bot** is an algorithmic trading system that implements the momentum breakdown strategy:
> **Buy Put Option (PE) on the Nifty 50 Top Gainer when opening candles break down within the first 15 minutes of market open (09:15 - 09:30 AM IST).**

---

## 🎯 Top Gainer Opening Selection Logic

### Formula
At market open (09:15:00 AM IST), the bot evaluates **all 50 Nifty constituents simultaneously** using the opening percentage gap formula:

$$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$

All 50 stocks are ranked in descending order. The stock with **Rank #1** (highest opening percentage gain) is selected as the day's trade candidate.

### Why You Must Compare All 50 Stocks
A single stock cannot be evaluated in isolation. For example:
- On **2024-01-01**:
  - `TECHM`: $\text{PrevClose} = ₹1,250.00$, $\text{Open} = ₹1,301.50 \rightarrow \mathbf{+4.12\%}$ **(Rank #1 Winner)**
  - `INDUSINDBK`: $\text{PrevClose} = ₹1,550.00$, $\text{Open} = ₹1,600.00 \rightarrow \mathbf{+3.23\%}$ **(Rank #4)**
  - `RELIANCE`: $\text{PrevClose} = ₹2,500.00$, $\text{Open} = ₹2,525.00 \rightarrow \mathbf{+1.00\%}$
- Because **+4.12% > +3.23%**, Tech Mahindra rightfully won the #1 Top Gainer spot on January 1, 2024, resulting in the trade `TECHM24JAN3150PE`.
- IndusInd Bank was selected on **2024-01-19** because on that day it opened with a **+4.55%** gap, outperforming all other 49 stocks (`INDUSINDBK24JAN2500PE`).

---

## 🛡️ Zero Mock Policy & Data Verification

1. **No Black-Scholes Synthetic Pricing**: All synthetic option pricing models have been completely removed.
2. **Verified Archive Records**: The application uses authentic MStock historical archive records (`backtest_jan_full.json`).
3. **Explicit Missing Data Handling**: If dates outside the January 2024 archive are selected without live broker credentials, the system explicitly reports that data is missing rather than generating fake or mocked trades.
4. **Download Verification CSV**: Every backtest run provides a CSV export containing Trade IDs, dates, top gainer percentages, lot sizes, option entry/exit prices, and full textual selection, entry, and exit rationales.
5. **Deep Trade Explainer Modal**: Clicking "Explain Trade 🔍" on any trade row displays a 4-part breakdown:
   - *Why the stock was selected*: Explains the 09:15 AM opening gap calculation vs all 49 other stocks.
   - *Why the Put trade entered at that price*: Explains the 09:16 AM 1-minute breakdown trigger (`Low < Open`) and exchange midpoint execution price.
   - *Why the trade exited at that price*: Explains the 09:30 AM 15-minute square-off rule or target trigger.
   - *Complete financial breakdown*: Displays lot quantity, deployed capital, gross P&L, commission, and net realized P&L.

---

## 🚀 Running the Web Application

### Prerequisites
- Node.js 18+ installed

### Setup & Launch
```bash
# 1. Install dependencies
npm install

# 2. Start the dev server
npm run dev

# 3. Build for production
npm run build
```
The dashboard is accessible on port `3000`.

---

## ⚙️ Configuration & MStock Authentication

To test dates outside the January 2024 archive or connect to live broker feeds, configure `.env`:
```env
VITE_MSTOCK_API_KEY=your_mstock_api_key
VITE_MSTOCK_CLIENT_CODE=your_client_code
VITE_MSTOCK_PASSWORD=your_password
VITE_MSTOCK_TOTP_SECRET=your_totp_2fa_secret
```
These parameters can also be configured interactively via the **Configuration** tab in the web dashboard.

---

## 📋 Stock-Specific F&O Lot Sizes
Option quantities and P&L calculations automatically use authentic NSE F&O lot sizes:
- `TECHM`: 600
- `INDUSINDBK`: 500
- `RELIANCE`: 250
- `TCS`: 175
- `INFY`: 400
- `HDFCBANK`: 550
- `ICICIBANK`: 700
- `TATAMOTORS`: 700
- `ASIANPAINT`: 200
- `ADANIPORTS`: 800
- `WIPRO`: 1500