# mStock (Mirae Asset) OpenAPI Endpoint Reference

Complete reference of documented **mStock Trading API** endpoints across **Type A** (`/openapi/typea/...`), **Type B** (`/openapi/typeb/...`), and **WebSocket** (`wss://ws.mstock.trade`), along with payload contracts and current integration notes for this repository.

---

## Base URLs & Common Headers

| Surface | Base URL / Endpoint |
| --- | --- |
| REST API | `https://api.mstock.trade` |
| WebSocket Feed | `wss://ws.mstock.trade` |

### Required Headers

- **Type A (`/openapi/typea/...`)**
  - `X-Mirae-Version: 1`
  - `Authorization: token <api_key>:<access_token>`
- **Type B (`/openapi/typeb/...`)**
  - `X-Mirae-Version: 1`
  - `X-PrivateKey: <api_key>`
  - `Authorization: Bearer <jwt_access_token>`
  - `Content-Type: application/json` (for JSON POST/PUT payloads) or `application/x-www-form-urlencoded` (for Type A form auth)

### Published Rate Limits

The [official mStock Trading API documentation](https://tradingapi.miraeassetmaps.in/docs/v1/Introduction/#rate-limits) lists these request ceilings:

| API category | Per second | Per minute | Per hour |
| --- | ---: | ---: | ---: |
| Data APIs | 1 | 1,000 | 5,000 |
| Quote APIs | 20 | Unlimited | Unlimited |

This app spaces MStock market-data calls according to the stricter per-second ceiling (one request per second for data endpoints and one every 50 ms for quote endpoints). HTTP 429 retries honor the complete `Retry-After` header when present; otherwise, they use bounded exponential backoff. The scheduler is shared within the running server process.

---

## 1. Authentication & Session Management

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Login (Credentials / OTP trigger) | Type A | `POST` | `/openapi/typea/connect/login` | Submit client credentials to initiate login and trigger OTP |
| Login (Credentials / OTP trigger) | Type B | `POST` | `/openapi/typeb/connect/login` | Initiate Type B login flow and trigger OTP |
| Generate / Exchange Session Token | Type A | `POST` | `/openapi/typea/session/token` | Exchange request token / OTP + checksum for session token |
| Generate / Exchange Session Token | Type B | `POST` | `/openapi/typeb/session/token` | Exchange OTP / request token for Type B JWT access token |
| Verify TOTP | Type A | `POST` | `/openapi/typea/session/verifytotp` | Verify TOTP code to activate Type A session |
| Verify TOTP | Type B | `POST` | `/openapi/typeb/session/verifytotp` | Verify TOTP code to activate Type B JWT session |
| Logout | Type A | `GET` | `/openapi/typea/logout` | Invalidate active `access_token` |

---

## 2. User Funds & Margin Calculation

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Fund Summary | Type A | `GET` | `/openapi/typea/user/fundsummary` | Fetch cash, collateral, and available margin summary |
| Fund Summary | Type B | `GET` | `/openapi/typeb/user/fundsummary` | Fetch Type B account margin and limit summary |
| Order Margin Calculator | Type B | `POST` | `/openapi/typeb/margins/orders` | Calculate required margin before placing an order |

---

## 3. Instruments, Scrip Master & Option Chain

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Scrip Master (Instrument List) | Type A | `GET` | `/openapi/typea/instruments/scriptmaster` | Download consolidated instrument master (CSV) |
| Scrip Master (Instrument List) | Type B | `GET` | `/openapi/typeb/instruments/OpenAPIScripMaster` | Download Type B instrument master (tokens, lot sizes, strikes, expiries) |
| Option Chain Master (Exchanges/Expiries) | Type B | `GET` | `/openapi/typeb/getoptionchainmaster/{exch}` | Fetch option chain master metadata for an exchange |
| Option Chain Data (by Expiry & Token) | Type B | `GET` | `/openapi/typeb/GetOptionChain/{exch}/{expiry}/{token}` | Fetch an option-chain snapshot containing the underlying/expiry model and call/put token-strike entries |

---

## 4. Market Quotes & Real-Time Streaming

| Feature | Type | Method / Protocol | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Market Quote (OHLC) | Type A | `GET` | `/openapi/typea/instruments/quote/ohlc?i={EXCH}:{SYMBOL}` | Fetch OHLC & LTP quotes (query param `i`, e.g. `NSE:RELIANCE-EQ`) |
| Market Quote (LTP) | Type A | `GET` | `/openapi/typea/instruments/quote/ltp?i={EXCH}:{SYMBOL}` | Fetch lightweight LTP quotes |
| Market Quote (LTP / OHLC) | Type B | `POST` | `/openapi/typeb/instruments/quote` | Fetch quotes by `mode` (`"LTP"` \| `"OHLC"`) and `exchangeTokens` |
| Real-Time Market Feed | WebSocket | `WSS` | `wss://ws.mstock.trade?API_KEY=...&ACCESS_TOKEN=...` | Real-time ticks, quotes, and Snap Quote (5-level depth) |

### Type B Quote Payload Contract

Uses **string exchange names** (`"NSE"`, `"NFO"`, `"BSE"`, `"BFO"`, `"CDS"`):

```json
{
  "mode": "OHLC",
  "exchangeTokens": {
    "NSE": ["2885", "11536"]
  }
}
```

### WebSocket Notes (`wss://ws.mstock.trade`)

- Authenticate via query params `API_KEY` and `ACCESS_TOKEN`, then send a `LOGIN` message frame.
- Supports `subscribe` / `unsubscribe` actions across LTP, Quote, and Snap Quote (full depth) modes for `NSECM`, `NSEFO`, `BSECM`, `BSEFO`, and `NSECD`.

---

## 5. Historical & Intraday Candle Data

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Intraday Candles (Current Session) | Type A | `GET` | `/openapi/typea/instruments/intraday/{exchange}/{instrument_token}/{interval}` | Current-day intraday bars (`NSE`, `NFO`, `BSE`, `BFO`) |
| Historical Candles | Type A | `GET` | `/openapi/typea/instruments/historical/{exchange}/{instrument_token}/{interval}?from=...&to=...` | Historical OHLCV (`minute`, `3minute`, `5minute`, `10minute`, `15minute`, `30minute`, `60minute`, `day`; max 1000 bars/req) |
| Intraday Candles (Current Session) | Type B | `POST` | `/openapi/typeb/instruments/intraday` | Current-day intraday bars (~22-bar rolling window for `ONE_MINUTE`) |
| Historical Candles | Type B | `POST` | `/openapi/typeb/instruments/historical` | Historical OHLCV (`ONE_MINUTE`, `FIVE_MINUTE`, `ONE_DAY`, etc.) |

### Critical Type B Exchange & Date Contract Differences

Type B market-data endpoints have **asymmetric exchange parameter formats** — mixing them triggers `HTTP 400 (IA400: Security Id not found in exchange contract file)` or `HTTP 500 (IA500)`:

| Endpoint | `exchange` Field Format | Date/Time Format | Notes |
| --- | --- | --- | --- |
| `/openapi/typeb/instruments/intraday` | **Numeric code string**: `"1"` (NSE), `"2"` (NFO), `"3"` (CDS), `"4"` (BSE), `"5"` (BFO) | N/A (current session only) | `interval`: `"ONE_MINUTE"` \| `"FIVE_MINUTE"` |
| `/openapi/typeb/instruments/historical` | **String exchange name**: `"NSE"`, `"NFO"`, `"CDS"`, `"BSE"`, `"BFO"` | `YYYY-MM-DD HH:MM` (e.g. `"2026-12-01 09:15"`) | Bare `DD-MM-YYYY` fails with `IA500` |
| `/openapi/typeb/instruments/quote` | **String exchange name key** inside `exchangeTokens` | N/A | `mode`: `"LTP"` \| `"OHLC"` |

In this repository, all Type B market-data payloads are centrally constructed in `src/utils/mstockExchange.ts` (`buildMStockTypeBIntradayRequest`, `buildMStockTypeBHistoricalRequest`, `buildMStockTypeBQuoteRequest`) and guarded by `tests/mstockTypeBContracts.test.ts`.

---

## 6. Orders, Basket & Trade Book

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Order Book (All Orders) | Type B | `GET` | `/openapi/typeb/orders` | Retrieve all placed, open, rejected, and completed orders |
| Individual Order Details | Type B | `GET` | `/openapi/typeb/order/details` | Retrieve status/history for a specific order |
| Place Regular Order | Type B | `POST` | `/openapi/typeb/orders/regular` | Place regular order (Market, Limit, SL, SL-M) |
| Modify Pending Order | Type B | `PUT` | `/openapi/typeb/orders/regular/{OrderID}` | Modify quantity, price, trigger price, or order type |
| Cancel Pending Order | Type B | `DELETE` | `/openapi/typeb/orders/regular/{OrderID}` | Cancel an open/pending order |
| Cancel All Open Orders | Type B | `POST` | `/openapi/typeb/orders/cancelall` | Cancel all pending orders |
| Create Basket Order | Type B | `POST` | `/openapi/typeb/CreateBasket` | Create multi-leg basket orders |
| Trade Book (Executed Fills) | Type B | `GET` | `/openapi/typeb/trades` | Retrieve executed trades and average fill prices |

---

## 7. Portfolio, Holdings & Positions

| Feature | Type | Method | Endpoint | Purpose |
| --- | --- | --- | --- | --- |
| Equity Holdings | Type B | `GET` | `/openapi/typeb/portfolio/holdings` | Fetch long-term delivery equity holdings |
| Net Positions | Type B | `GET` | `/openapi/typeb/portfolio/positions` | Fetch open intraday and carryforward positions |
| Convert Position | Type B | `POST` | `/openapi/typeb/portfolio/convertposition` | Convert position product type (e.g., MIS ↔ CNC/NRML) |

---

## 8. Endpoints Currently Integrated in This App

- **Authentication:** `typea`/`typeb` `connect/login`, `session/token`, `session/verifytotp` (`server.ts`)
- **Instruments:** `typea/instruments/scriptmaster`, `typeb/instruments/OpenAPIScripMaster` (`server.ts`)
- **Market Data & Quotes:**
  - Type B: `instruments/intraday`, `instruments/historical`, `instruments/quote`, `getoptionchainmaster/{exch}`, `GetOptionChain/{exch}/{expiry}/{token}`, plus `wss://ws.mstock.trade` Snap Quote (`server.ts`, `src/utils/mstockExchange.ts`)
  - Type A: `instruments/intraday/...`, `instruments/historical/...`, `instruments/quote/ohlc` (`server.ts`)
- **Execution (gated behind `MSTOCK_LIVE_TRADING_ENABLED=true`):** `typeb/orders`, `typeb/orders/regular`, `typeb/orders/regular/{OrderID}` (`server.ts`)
