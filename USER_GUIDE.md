# Nifty Top Gainer PE Strategy - User Guide

## Overview
The **Nifty Top Gainer PE Bot** is an algorithmic trading system that implements the momentum breakdown strategy:
> **Buy Put Option (PE) on the Nifty 50 Top Gainer when opening candles break down, evaluated across an extended 45-minute window from 09:15 to 10:00 AM IST.**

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

## ⏱️ Extended 45-Min Timing Strategies: 09:30 vs 09:45 vs 10:00 AM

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
4. **CSV Export**: Click "Download Ticks CSV" in the Tick Feed drawer to download the complete 230-tick archive.

---

## 🛡️ Zero Mock Policy & Data Verification

1. **No Black-Scholes Synthetic Pricing**: All synthetic option pricing models have been completely removed.
2. **Verified Archive Records**: The application uses authentic MStock historical archive records (`backtest_jan_full.json`).
3. **Explicit Missing Data Handling**: If dates outside the January 2024 archive are selected without live broker credentials, the system explicitly reports that data is missing rather than generating fake or mocked trades.
4. **Download Verification CSV**: Every backtest run provides a CSV export containing Trade IDs, dates, top gainer percentages, lot sizes, 09:30/09:45/10:00 AM exit prices, and full textual selection, entry, and exit rationales.
5. **Deep Trade Explainer Modal**: Clicking "Explain Trade 🔍" on any trade row displays a 5-part breakdown:
   - *Why the stock was selected*: Explains the 09:15 AM opening gap calculation vs all 49 other stocks.
   - *Why the Put trade entered at that price*: Explains the 09:16 AM 1-minute breakdown trigger (`Low < Open`) and exchange midpoint execution price.
   - *Why the trade exited at that price*: Explains the 09:30 AM 15-minute square-off rule or target trigger.
   - *Timing Strategy Comparison*: Shows side-by-side performance at 09:30, 09:45, and 10:00 AM with optimal recommendation.
   - *Complete financial breakdown*: Displays lot quantity, deployed capital, gross P&L, commission, and net realized P&L.

---

## 🚀 Running the Web Application

```bash
# 1. Install dependencies
npm install

# 2. Start the dev server
npm run dev

# 3. Build for production
npm run build
```
The dashboard is accessible on port `3000`.