# Architectural Decisions Log

## DEC-001: Keep TypeScript Full-Stack Runtime (Extend Rather Than Rewrite in Python)
- **Date**: 2026-12-13 (Phase 0/1)
- **Context**: Master prompt references Python, while the actual workspace application runs completely on TypeScript (`server.ts` Express 5 + `logger.ts` + React 19 Vite SPA). No `.py` modules exist in the repo.
- **Decision**: Implement the Nifty 500 Intraday Breakout Detection Strategy inside the existing TypeScript/Node.js + React architecture using shared `shared/breakout/` modules and Express extensions.
- **Rationale**: Preserves working MStock Type B authentication, strict read-only allowlist, HTTP `403` live order blocking, rotating NDJSON logger, and React dashboard without duplicating or breaking existing workflows.

## DEC-002: Git Baseline Tag Before Any Code Changes
- **Date**: 2026-12-13 (Phase 1)
- **Context**: Workspace had no `.git` repository initialized (`not a git repository`).
- **Decision**: Initialize Git, exclude `node_modules/`, `.env`, `logs/`, `dist/`, `.logger-config.json`, commit the verified working state (`83dfc5e`), and create both branch `restore/v1.0-baseline` and tag `v1.0-nifty-gainer-pe-baseline`.
- **Rationale**: Provides an instant, deterministic restoration point to switch back to the working Nifty Gainer PE Bot anytime.

## DEC-003: Two-Stage Nifty 500 Live Scanning Pipeline
- **Date**: 2026-12-13 (Phase 1)
- **Context**: Polling 500 individual `instruments/intraday` endpoints every 5 seconds would trigger MStock HTTP 429 rate-limit throttling.
- **Decision**: Use a two-stage pipeline:
  1. Broad funnel via batched `POST /openapi/typeb/instruments/quote` (`mode: "FULL"`, ~25–50 tokens/call) to compute LTP/OHLC/volume/VWAP/depth imbalance across all 500 stocks.
  2. Fetch/refresh 1-minute candles (`instruments/intraday` / `historical` + incremental disk cache) for the Nifty 50 benchmark and the top ~30–40 ranked candidates.
- **Rationale**: Minimizes API latency and rate-limit pressure while preserving full 1-minute precision on active candidates.

## DEC-004: Honest Handling of Historical Order Book Depth & FII Identity
- **Date**: 2026-12-13 (Phase 1)
- **Context**: MStock Type B `historical` candles provide `[time, open, high, low, close, volume]` only; historical 5-level Bid/Ask depth and investor/FII identity are not provided by the API.
- **Decision**:
  - Score `Order Book Imbalance` in live `FULL` quote mode using `totBuyQuan` / `totSellQuan` / 5-level depth.
  - During historical backtesting, mark `Order Book Imbalance` as unavailable (`null`) and transparently renormalize the remaining 90 points across the active indicators (or allow optional volume-proxy toggle), never fabricating FII identity.
