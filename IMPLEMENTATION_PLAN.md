# Implementation Plan & Roadmap

## Restoration Guarantee
- **Tag**: `v1.0-nifty-gainer-pe-baseline`
- **Branch**: `restore/v1.0-baseline`
- **Restore Command**: `git checkout v1.0-nifty-gainer-pe-baseline` (returns codebase to exact pre-breakout working state).

---

## Target Architecture (Extending Existing TypeScript Stack)

```text
shared/breakout/
  ├── types.ts                # Shared indicator, signal, score, backtest, and paper-trade schemas
  ├── nifty500Universe.ts     # Curated Nifty 500 symbols + constituent metadata
  ├── indicators.ts           # Pure 1-min & live quote indicators (10 breakout indicators)
  ├── detector.ts             # Causal state machine (PRE-BREAKOUT, BREAKOUT, CONFIRMATION, FAILED)
  └── scorer.ts               # Configurable 0–100 explainable scorer + calibration support

server.ts (extensions)        # Reuses MStock auth, session map, read-only allowlist, 403 order block, appLogger
  ├── historicalCache.ts      # Duplicate-free disk cache for 1-min NSE EQ & Nifty 50 candles
  └── breakoutBacktester.ts   # Causal bar-by-bar simulator (SL/Target/Trailing, charges, slippage, OOS)

src/components/
  └── BreakoutScannerTab.tsx  # Reuses dark Tailwind UI: Top 20, categories, score trace, paper blotter & backtest
```

---

## Phase-by-Phase Roadmap & Completion Criteria

### Phase 2: Data Availability & Quality Verification
- **Scope**:
  - Add `shared/breakout/nifty500Universe.ts` with Nifty 500 constituents + index benchmark metadata.
  - Extend `getOrFetchScripMaster()` usage in `server.ts` to map all Nifty 500 NSE `EQ` tokens + `NIFTY 50` spot token.
  - Implement `historicalCache.ts` (configurable storage path `BREAKOUT_CACHE_DIR`, default `cache/candles`, zero duplicate API downloads for already-cached `(symbol, date)` 1-min files).
  - Verify MStock Type B `quote` `mode: "FULL"` batch size (25–50 tokens/call) returns LTP, OHLC, volume, `averagePrice`, and 5-level `depth` (`totBuyQuan`, `totSellQuan`) cleanly.
- **Completion Criteria**:
  - Mapping test shows matched token coverage across Nifty 500 + Nifty 50 benchmark.
  - Cache read/write deduplication test passes (second fetch uses local disk cache with 0 outbound historical API calls).
  - `/api/breakout/data-status` returns coverage summary & missing-data diagnostics.

### Phase 3: Indicator Integration
- **Scope**: Implement `shared/breakout/indicators.ts` with all 10 required indicators:
  1. Relative Volume (RVOL vs trailing intraday/baseline bar volume)
  2. VWAP (cumulative `(TP * Vol) / Vol` per session + quote `averagePrice` fallback)
  3. Volume Acceleration (short-window volume slope / surge ratio)
  4. RSI (14) & Price Momentum (rate-of-change / EMA slope)
  5. Relative Strength vs Nifty 50 (`stockReturn - niftyReturn` over rolling & intraday windows)
  6. Bid/Ask Imbalance (`(totBuyQuan - totSellQuan) / (totBuyQuan + totSellQuan)` when live depth exists; explicit `null` in historical bars)
  7. Candle Range Expansion (`(high - low) / ATR` or rolling median range)
  8. Resistance Proximity (distance % to session/swing resistance)
  9. Previous Day High (PDH) Breakout check
  10. Intraday High Breakout check
- **Completion Criteria**: Unit verification on deterministic synthetic + real MStock candle slices confirming zero look-ahead and exact boundary handling.

### Phase 4: Breakout Detection Engine
- **Scope**: Implement `shared/breakout/detector.ts` classifying:
  - `PRE-BREAKOUT`
  - `BREAKOUT`
  - `BREAKOUT_CONFIRMATION`
  - `FAILED_BREAKOUT`
  - Plus `UNUSUAL_BUYING_PRESSURE` / `ACCUMULATION_PROXY` flags (strictly volume/VWAP/depth derived; zero FII identity claims).
- **Completion Criteria**: State-transition tests confirming causal bar-by-bar evaluation (`bar[t]` depends only on `bars[0..t]`).

### Phase 5: Scoring & Ranking Engine
- **Scope**: Implement `shared/breakout/scorer.ts`:
  - Configurable weights (default: RelVol 20, VWAP 15, VolAccel 15, RS vs Nifty 15, Resistance Breakout 15, Order Book Imbalance 10, Momentum 10; auto-renormalized when live depth is unavailable in backtests).
  - Full per-indicator contribution trace (`raw`, `normalized`, `weight`, `points`, `reason`).
  - Historical weight calibration helper (grid/sensitivity analysis on cached historical data).
- **Completion Criteria**: Explainability & normalization tests pass (`sum(points) === totalScore` within rounding).

### Phase 6: Historical Backtesting
- **Scope**: Implement `breakoutBacktester.ts` + `POST /api/breakout/backtest`:
  - Causal entry at next bar open (`bar[t+1].open`) + configurable slippage (`bps`/`%`).
  - Stop-loss (candle low / ATR / %), Fixed target (R:R or %), and Trailing stop.
  - Realistic Indian equity intraday brokerage + STT + exchange/SEBI/GST/stamp charges.
  - Metrics: Win Rate, Profit Factor, Expectancy, Avg P&L, Max Drawdown, Trade Count, False Breakout Rate, Time-of-Day performance, and In-Sample / Out-of-Sample split.
- **Completion Criteria**: Anti-lookahead test passes (truncating future bars produces identical signals up to cutoff bar `t`).

### Phase 7: Live Paper Trading
- **Scope**: Extend `server.ts` (`/api/mstock/breakout-scan`) and paper blotter:
  - Two-stage Nifty 500 scan (`FULL` batched quote funnel -> 1-min candle evaluation for top candidates).
  - Paper blotter records: signal timestamp, symbol, category, signal price, breakout level, indicator values, score, subsequent price path, MFE, MAE, and SL/Target exit outcomes.
  - Zero real broker orders (protected by existing `LIVE_TRADING_BLOCKED` + HTTP `403` guard).
- **Completion Criteria**: End-to-end paper-trade tracking test verifies MFE/MAE/SL/Target updates and `appLogger` output.

### Phase 8: Dashboard Enhancements & Deployment
- **Scope**: Add `BreakoutScannerTab.tsx` integrated into `src/App.tsx`:
  - Top 20 breakout candidates, category filters (`Pre-Breakout`, `Confirmed Breakout`, `Failed Breakout`), Score + trace drawer, LTP vs VWAP, RVOL, RS vs Nifty, Breakout Level, Signal Time, and Historical Backtest summary.
  - Update `README.md`, `USER_GUIDE.md`, and in-app Guide tab.
- **Completion Criteria**: Production build (`compile_applet`), server `tsc`, regression checks on existing Nifty Gainer PE tabs, and live endpoint tests pass.
