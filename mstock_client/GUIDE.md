# mStock SDK User and Developer Guide

This folder is a self-contained Python SDK for the mStock Type B API. Copy the complete `mstock_client/` folder into a project, create a `.env` file beside it, install the dependencies, and import `MStockClient`. The application in this repository also calls Type A REST endpoints; those are listed below for integration context but are not exposed by this Type B-only SDK.

## 1. Install

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r mstock_client/requirements.txt
```

From the repository root, editable installation is also supported:

```bash
pip install -e mstock_client
```

## 2. Configure credentials

Use only these required variables:

```env
MSTOCK_API_KEY=your_api_key
MSTOCK_USER_ID=your_user_id
MSTOCK_PASSWORD=your_password
MSTOCK_TOTP_SECRET=your_totp_secret
```

Optional settings are documented in `.env.example`. Never commit `.env`, print tokens, or put credentials in source code.

## 3. Connect and disconnect

```python
from mstock_client import MStockClient

with MStockClient() as client:
    client.ensure_authenticated()
    print(client.is_authenticated())
    funds = client.get_fund_summary()
```

The client reads `.env`, performs password login plus TOTP, refreshes expired sessions when needed, and logs out when the context exits.

For an explicit flow:

```python
client = MStockClient()
client.login()  # uses MSTOCK_TOTP_SECRET
# or: client.login("BASE32_TOTP_SECRET")
# or: client.login_with_otp("123456")
client.ensure_authenticated()
client.logout()
```

## 4. Read-only API examples

```python
from datetime import datetime
from mstock_client import MStockClient

client = MStockClient()
client.ensure_authenticated()

# Instruments
instruments = client.load_instruments()
nifty = client.get_equity("NIFTY", "NSE")
by_symbol = client.get_instruments_by_symbol("RELIANCE", "NSE")
by_token = client.get_instrument_by_token("99926000")
option = client.find_option("NIFTY", "30-Dec-2026", 25000, "CE")
future = client.find_future("NIFTY", "30-Dec-2026")

# Quotes
quote = client.get_quote("NIFTY", "NSE", mode="LTP")
quotes = client.find_and_quote(["RELIANCE", "HDFCBANK"], exchange="NSE")
ltp = client.get_ltp({"NSE": ["99926000"]})
ohlc = client.get_ohlc({"NSE": ["99926000"]})

# Candles
historical = client.get_historical_candles(
    exchange="NSE", token="99926000", interval="FIVE_MINUTE",
    from_date="2026-12-12 09:15", to_date="2026-12-12 15:30",
)
intraday = client.get_intraday_candles("NSE", "99926000", "FIVE_MINUTE")  # client maps NSE to Type B code 1
option_chain = client.get_option_chain_quotes("NIFTY", "30-Dec-2026", [25000, 25100], ["CE", "PE"])

# Account and portfolio
orders = client.get_orders()
order = client.get_order("broker_order_id")
trades = client.get_trades(
    from_date=datetime.now().strftime("%d-%b-%Y"),
    to_date=datetime.now().strftime("%d-%b-%Y"),
)
positions = client.get_positions()
holdings = client.get_holdings()
funds = client.get_fund_summary()
profile = client.get_profile()

client.logout()
```

These examples perform reads only. `get_profile()` may return HTTP 404 because the provider does not expose that endpoint for every account.

## 5. App endpoint map

These are **broker-facing mStock endpoints**, not this application's local `/api/...` routes. REST paths below are relative to `https://api.mstock.trade`.

### Type A endpoints used by the app

The Type A routes below are used by the app when its configured session type is Type A. They are documented here so integrators can see the equivalent provider contract, but `MStockClient` currently supports Type B only; changing `MSTOCK_BASE_URL` to a Type A URL does not enable Type A authentication or request headers.

| Purpose | Method and path | Request details |
| --- | --- | --- |
| Start login | `POST /openapi/typea/connect/login` | Form-encoded `username` and `password`; the app also sends `X-Mirae-Version: 1`. |
| Exchange OTP/session token | `POST /openapi/typea/session/token` | Type A OTP/request-token exchange endpoint; the app's safe broker-request allowlist includes it, while automatic environment login uses TOTP verification. |
| Verify TOTP | `POST /openapi/typea/session/verifytotp` | JSON fields `api_key`, `user_id`, `totp`, and `refreshToken`; returns an access token when successful. |
| Download ScripMaster | `GET /openapi/typea/instruments/scriptmaster` | Returns the Type A instrument master (CSV). |
| Get OHLC quotes | `GET /openapi/typea/instruments/quote/ohlc?i=NSE%3ARELIANCE-EQ` | `i` identifies an exchange and trading symbol; repeat `i` for additional instruments. |
| Get LTP quotes | `GET /openapi/typea/instruments/quote/ltp?i=NSE%3ARELIANCE-EQ` | Lightweight current-price quote variant; covered by the app's safe quote-route prefix. |
| Get current-session minute bars | `GET /openapi/typea/instruments/intraday/NSE/{instrument_token}/minute` | Exchange and instrument token are path parameters; app usage is one-minute bars. |
| Get historical bars | `GET /openapi/typea/instruments/historical/NSE/{instrument_token}/{interval}?from={date}&to={date}` | App uses `day` or `minute` intervals and ISO date values for `from` and `to`. |

Authenticated Type A data requests use `X-Mirae-Version: 1` and `Authorization: token <api_key>:<access_token>`. The app uses the Type A ScripMaster, OHLC quote, intraday, and historical routes as data sources; the login calls above complete its session setup.

### Type B endpoints used by the app and SDK

| Purpose | Method and path | SDK method / request contract |
| --- | --- | --- |
| Start login | `POST /openapi/typeb/connect/login` | `client.login()` begins the password plus TOTP flow. |
| Verify TOTP | `POST /openapi/typeb/session/verifytotp` | Called by the SDK authentication provider to exchange the refresh token and TOTP for a JWT. |
| Exchange one-time OTP | `POST /openapi/typeb/session/token` | `client.login_with_otp(otp)`; the app's safe broker-request allowlist also includes this route. |
| Download ScripMaster | `GET /openapi/typeb/instruments/OpenAPIScripMaster` | `client.load_instruments()` loads and caches instruments. |
| Get quotes | `POST /openapi/typeb/instruments/quote` | `client.get_quote()`, `client.get_ohlc()`, and `client.get_ltp()`; JSON has `mode` and `exchangeTokens`. |
| Get intraday bars | `POST /openapi/typeb/instruments/intraday` | `client.get_intraday_candles()` accepts exchange names and maps them to numeric codes (`1` NSE, `2` NFO, `3` CDS, `4` BSE, `5` BFO). |
| Get historical bars | `POST /openapi/typeb/instruments/historical` | `client.get_historical_candles()`; use exchange names such as `NSE`, and `fromdate`/`todate` in `YYYY-MM-DD HH:MM` format. |
| Get option-chain expiry master | `GET /openapi/typeb/getoptionchainmaster/2` | App-only provider call; returns expiry IDs and underlying tokens for NFO index/stock options. |
| Get option chain | `GET /openapi/typeb/GetOptionChain/2/{expiryEpoch}/{underlyingToken}` | App-only provider call used by the **Option Chain** page; quote details are then fetched through the Type B quote endpoint. |
| Read order book | `GET /openapi/typeb/orders` | `client.get_orders()`; used by the app to reconcile gated live orders. |
| Place regular order | `POST /openapi/typeb/orders/regular` | `client.place_order(order_data)`; the app only enables live submission with explicit server opt-in. |
| Cancel regular order | `DELETE /openapi/typeb/orders/regular/{OrderID}` | `client.cancel_order(order_id)` sends `variety` and `orderid` in the JSON body; app use is gated by live-trading safeguards. |

For Type B quotes, `exchangeTokens` uses exchange-name keys and token arrays, for example `{"mode":"OHLC","exchangeTokens":{"NSE":["2885"]}}`. Historical candles use exchange names while intraday candles use numeric exchange codes; mixing the formats can make MStock reject the request.

The app's **Option Chain** page uses the documented Type B option-chain endpoints for a current snapshot only. The Python SDK's option helpers currently discover contracts from its loaded instrument master and retrieve quotes; they do not call the provider option-chain endpoint directly.

The SDK additionally supports provider logout via `GET /openapi/typeb/logout` and regular-order modification via `PUT /openapi/typeb/orders/regular/{OrderID}`; the app does not currently call those endpoints. Its active environment login uses TOTP rather than the one-time OTP exchange.

### WebSocket market-data feed

The app and SDK use `wss://ws.mstock.trade`. The SDK builds a URL with `API_KEY` and `ACCESS_TOKEN` query parameters, sends `LOGIN:<jwt>` after connecting, then subscribes with a JSON payload containing `action`, `mode`, and `tokenList`. Modes are LTP (`1`), Quote (`2`), and Snap Quote (`3`); the feed returns binary market-data frames.

The endpoint inventory reflects the routes used by this repository, not every endpoint in the official MStock API. See `MSTOCK_API_ENDPOINTS.md` at the repository root for the broader Type A/Type B reference.

## 6. Orders

Order methods are available through `client.place_order(order_data)`. Do not run an order example against a live account without verifying the payload and enabling the broker's required safeguards.

```python
from mstock_client import MStockClient

order_payload = {
    # Fill with the exact mStock Type B order fields for your account.
    "variety": "NORMAL",
    "tradingsymbol": "NIFTY30DEC26C25000",
    "symboltoken": "example-token",
    "transactiontype": "BUY",
    "exchange": "NFO",
    "ordertype": "LIMIT",
    "producttype": "INTRADAY",
    "duration": "DAY",
    "price": "100",
    "quantity": "65",
}

# client = MStockClient()
# client.ensure_authenticated()
# broker_order_id = client.place_order(order_payload)
# client.logout()
```

The SDK deliberately does not auto-place, modify, or cancel orders.

## 7. WebSocket market data

```python
from mstock_client import MStockClient
from mstock_client.websocket import MStockWebSocket

# The tested protocol is also implemented in examples/verify_endpoints.py.
client = MStockClient()
client.ensure_authenticated()

with MStockWebSocket(client.config, client.tokens.jwt_token, timeout=client.config.timeout) as socket:
    socket.subscribe("99926000", exchange_type=1, mode=1)
    message = socket.recv()
    print(type(message).__name__)

client.logout()
```

The connection uses the API key and JWT in the WebSocket URL, sends `LOGIN:<jwt>`, subscribes with the Type B payload, and receives binary market-data packets.

## 8. Developer notes

- Public exports are defined in `mstock_client/__init__.py`.
- `client.py` is the high-level facade; endpoint modules contain API-specific operations.
- `config.py` owns environment configuration; do not duplicate credential loading.
- `auth/service.py` owns login, TOTP/OTP verification, token expiry, and re-authentication.
- `models.py` normalizes API response data into typed dataclasses.
- `exceptions.py` contains SDK-specific errors callers should catch.
- `websocket/client.py` contains the reusable WebSocket protocol implementation.
- Add a new endpoint under `endpoints/`, then expose it from `MStockClient` only when the public API needs it.
- Keep tests under `tests/` and add a mocked test for every new branch or parser.

## 9. Run examples and tests

From the repository root:

```bash
python -m mstock_client.examples.verify_endpoints
python -m unittest discover -s mstock_client/tests -p "test_*.py"
```

`verify_endpoints` performs live read-only checks and logs out. It does not place or modify orders.
