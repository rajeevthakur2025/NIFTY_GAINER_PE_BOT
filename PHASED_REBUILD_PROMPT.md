# Phased Rebuild Master Prompt (UREQ → Approve → Implement → Test → Next)

Copy and paste the prompt below to an AI coding agent or give it to a developer alongside the extracted reference codebase (`nifty-gainer-pe-bot-reference-pack.zip`) and `UREQ_ROADMAP.md`.

---

## Copy-Paste Developer / AI Agent Prompt

```text
You are building a production-grade copy of the "Nifty Top Gainer PE Bot & NSE Intraday Suite" from scratch in a strictly phased, gated workflow using the extracted reference archive as your blueprint.

### Strict Phased Workflow (MANDATORY)
You MUST follow this exact loop for every requirement (starting with UREQ-01 in UREQ_ROADMAP.md) and NEVER skip ahead to the next phase without explicit user approval:

1. **SELECT & DRAFT UREQ**:
   - Pick the next pending UREQ (or the specific UREQ chosen by the user).
   - Inspect only the relevant reference files listed for that UREQ in `UREQ_ROADMAP.md`.
   - Present a concise **UREQ Specification** to the user containing:
     - Scope & User Stories
     - Exact API endpoints / UI tabs / data schemas to build
     - Edge cases & fail-closed data-integrity rules
     - Acceptance Criteria & Test Plan (unit tests + manual checks)
   - **STOP and ask the user for approval** ("Approve this UREQ to begin implementation?").

2. **IMPLEMENT (ONLY THE APPROVED UREQ)**:
   - Once approved, implement cleanly in TypeScript + React + Express + Vite + Tailwind CSS.
   - Keep code modular (`server.ts`, `src/utils/*`, `src/breakout/*`, `src/components/*`, `src/db/*`).
   - Do not build UI controls, placeholders, or routes belonging to future unapproved UREQs unless required as minimal interfaces.

3. **TEST & VERIFY**:
   - Write or port unit tests under `tests/*.test.ts` covering the UREQ's acceptance criteria and edge cases (`node:test` / `npx tsx --test`).
   - Run and report actual results from:
     - `npm run lint` (`tsc --noEmit`)
     - `npm run build`
     - `npx tsx --test tests/*.test.ts`
   - Verify affected UI/endpoints work end-to-end without console/HTTP errors.

4. **SIGN-OFF & ADVANCE**:
   - Summarize what was built and verified, then ask the user to confirm completion and approve moving to the next UREQ.

### Non-Negotiable Engineering & Data-Integrity Rules
Reference the existing code carefully so you do NOT reintroduce past bugs:
1. **Zero Mock / Zero Synthetic Data Policy**:
   - Never fabricate OHLC candles, PE premiums, ticks, depth, VIX values, or backtest trades.
   - When verified market/historical data is missing or stale (>120s intraday, >5s WebSocket Snap Quote for live orders), fail closed and show the explicit reason.
2. **mStock Type B API Contract (`src/utils/mstockExchange.ts`, `MSTOCK_API_ENDPOINTS.md`)**:
   - `/openapi/typeb/instruments/intraday`: ALWAYS use numeric exchange codes (`NSE -> '1'`, `NFO -> '2'`, `BSE -> '3'`).
   - `/openapi/typeb/instruments/historical` & `/openapi/typeb/instruments/quote/*`: ALWAYS use string exchange names (`'NSE'`, `'NFO'`, `'BSE'`).
   - Historical date parameters MUST be normalized to `YYYY-MM-DD` (daily) or `YYYY-MM-DD HH:MM` (minute). Never pass ambiguous `DD-MM-YYYY`.
   - Use `buildMStockTypeBIntradayRequest`, `buildMStockTypeBHistoricalRequest`, and `buildMStockTypeBQuoteRequest` as the single source of truth.
3. **Full-Session Intraday Backfill (`09:15` Cutoff Fix)**:
   - mStock Type B `/intraday` returns a rolling ~22-minute window; after `09:37 IST`, `09:15:00` drops out of `/intraday`.
   - Always backfill earlier session bars (`09:15` onward) using `/historical` + in-memory session cache (`fetchMStockTypeBFullSessionIntradayCandles` / `mergeMStockSessionCandles`) for Live Monitor, Live Scanner, Breakout Scanner, PE Backtest (today), and Stock Short Backtest (today).
4. **ScripMaster & Option Expiry Rollover (`src/utils/mstockOptionContract.ts`)**:
   - Match NSE equities via unified `findNseEquityScripRecord` (handles `-EQ` suffix and `SYMBOL_ALIASES` like `TMPV` ↔ `TATAMOTORS`).
   - Select NFO PE contracts dynamically via `selectNearestAtmPeContract` + `resolveNfoLotSize` across weekly/monthly expiry transitions without hardcoding lot sizes or weekday assumptions.
5. **Security & Lightweight UI**:
   - Keep all API keys, passwords, TOTP secrets, and Oracle wallets strictly server-side (`.env`).
   - Mask secrets in `logger.ts`.
   - Avoid heavy GPU/compositor polling animations; keep the UI crisp and lightweight.

Begin now by reviewing `UREQ_ROADMAP.md` and presenting **UREQ-01** (or ask the user which UREQ number they want to start with) for approval before writing any code.
```
