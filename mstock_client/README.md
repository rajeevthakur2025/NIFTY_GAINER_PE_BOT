# mStock Python SDK

[![Python Version](https://img.shields.io/badge/python-3.9%2B-blue)](https://www.python.org/downloads/)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![PyPI](https://img.shields.io/pypi/v/mstock-client)](https://pypi.org/project/mstock-client/)

A production-ready, reusable Python SDK for **mStock (Mirae Asset) Type B API**. Provides unified access to market data, orders, positions, holdings, and account information. The main app also uses Type A REST routes; the [endpoint map in `GUIDE.md`](GUIDE.md#5-app-endpoint-map) documents those routes and clearly marks them as not implemented by this Type B SDK.

## Features

- 🔐 **Complete Authentication** - Login, TOTP/OTP verification, token management, auto-reauth
- 📊 **Market Data** - Live quotes (OHLC/LTP), historical/intraday candles, instrument master
- 📈 **Options** - Option chain quotes, contract discovery, expiry/strike lookup
- 💼 **Trading** - Place/modify/cancel orders, order book, trade book
- 💰 **Portfolio** - Positions, holdings, P&L, margins
- 👤 **Account** - Fund summary, profile, available margin
- 🔌 **Extensible** - Add new endpoints without core changes
- 🧪 **Testable** - Dependency injection, mockable auth/HTTP
- 📦 **Portable** - Copy folder + `.env` → works anywhere

## Installation

```bash
# From source (editable)
pip install -e .

# Or install dependencies only
pip install -r requirements.txt
```

## Quick Start

```python
from mstock_client import MStockClient

# Create client (loads config from .env)
client = MStockClient()

# Login with TOTP
totp_secret = "YOUR_TOTP_SECRET"  # from mStock app
tokens = client.login(totp_secret)
print(f"Logged in as: {tokens.client_name}")

# Get NIFTY quote
nifty = client.get_quote("NIFTY", "NSE")
print(f"NIFTY: {nifty.ltp}")

# Get multiple quotes
quotes = client.find_and_quote(["RELIANCE", "HDFCBANK", "ICICIBANK"])
for q in quotes:
    print(f"{q.trading_symbol}: {q.ltp}")

# Get positions
positions = client.get_positions()
for p in positions:
    print(f"{p.symbol}: PnL={p.pnl:.2f}")

# Get fund summary
funds = client.get_fund_summary()
print(f"Available Margin: {funds.available_margin}")

client.logout()
```

## Configuration

Create a `.env` file (see `.env.example`):

```env
# Required (matching existing app)
MSTOCK_API_KEY=your_api_key
MSTOCK_USER_ID=your_user_id
MSTOCK_PASSWORD=your_password
MSTOCK_TOTP_SECRET=your_totp_secret

# Optional (for session management)
MSTOCK_ACCESS_TOKEN=existing_jwt_token
MSTOCK_SESSION_TTL=82800

# API Settings
MSTOCK_BASE_URL=https://api.mstock.trade/openapi/typeb
MSTOCK_VERSION=1
MSTOCK_TIMEOUT=10
MSTOCK_MAX_RETRIES=3
MSTOCK_RETRY_BACKOFF=0.5

# WebSocket (optional)
MSTOCK_WS_BASE_URL=wss://ws.mstock.trade

# Logging
MSTOCK_LOG_LEVEL=INFO
MSTOCK_LOG_FILE=logs/mstock.log
MSTOCK_DEBUG=false
```

## API Reference

### Authentication
```python
client.login(totp_secret)           # Full login with TOTP
client.login_with_otp(otp)          # Login with OTP
client.ensure_authenticated()       # Auto-reauth if needed
client.logout()                     # Logout
client.is_authenticated             # Check auth status
```

### Market Data
```python
client.get_quote(symbol, exchange)           # Single quote
client.find_and_quote(symbols, exchange)     # Multiple quotes
client.get_ohlc(exchange_tokens)             # OHLC quotes
client.get_ltp(exchange_tokens)              # LTP quotes
client.get_historical_candles(exchange, token, interval, from, to)
client.get_intraday_candles(exchange, token, interval)
client.get_option_chain_quotes(symbol, expiry, strikes, types)
client.load_instruments()                    # Load instrument master
client.get_instruments_by_symbol(symbol)     # Search instruments
client.get_equity(symbol, exchange)          # Get equity instrument
client.find_option(symbol, expiry, strike, type)
client.find_future(symbol, expiry)
```

### Orders
```python
client.place_order(order_data)    # Place order
client.get_orders()               # Get all orders
client.get_order(order_id)        # Get specific order
client.modify_order(order_id, data)  # Modify a pending regular order
client.cancel_order(order_id)        # Cancel a pending regular order
```

Order modification and cancellation use Type B `PUT` and `DELETE` requests to `/orders/regular/{OrderID}`. Use these write methods only after verifying the payload and broker-side safeguards; see the app endpoint map in `GUIDE.md` for the request details.

### Positions & Holdings
```python
client.get_positions()     # Current positions with P&L
client.get_holdings()      # Holdings with P&L
```

### Account
```python
client.get_fund_summary()  # Margins, equity
client.get_profile()       # User profile
```

## Architecture

```
mstock_client/
├── __init__.py          # Public exports
├── client.py            # Main MStockClient class
├── config.py            # Configuration management
├── auth/                # Authentication provider and token management
├── models.py            # Data models (dataclasses)
├── exceptions.py        # Custom exceptions
├── constants.py         # API constants
├── logger.py            # Logging setup
├── utils.py             # Utilities (TOTP, binary parsing, etc.)
├── endpoints/           # Endpoint modules
│   ├── base.py          # Base endpoint class
│   ├── market.py        # Market data
│   ├── orders.py        # Order management
│   ├── positions.py     # Positions
│   ├── holdings.py      # Holdings
│   ├── account.py       # Account info
│   └── options.py       # Options
├── examples/            # Usage examples
├── websocket/           # Real-time market data client
└── tests/               # Unit tests
```

## Extending the SDK

Add new endpoints without modifying core:

```python
# 1. Create new endpoint module
# mstock_client/endpoints/custom.py
from .base import BaseEndpoint

class CustomEndpoints(BaseEndpoint):
    def my_new_endpoint(self, param: str):
        return self.client.get("/custom/endpoint", params={"param": param})

# 2. Register in client (or use directly)
from mstock_client.endpoints.custom import CustomEndpoints
custom = CustomEndpoints(client)
result = custom.my_new_endpoint("value")
```

## Testing

```bash
# Run all tests
pytest

# With coverage
pytest --cov=mstock_client

# Specific test file
pytest tests/test_client.py -v
```

## Examples

See `examples/` directory:
- `market_quotes.py` - Live quotes
- `option_chain.py` - Option chain data
- `place_order.py` - Order operations
- `account_details.py` - Account info

Run with:
```bash
python -m examples.market_quotes
```

## Requirements

- Python 3.9+
- mStock/Mirae Asset trading account
- API credentials from mStock developer portal
- TOTP secret for 2FA (Google Authenticator, Authy, etc.)

## License

MIT License - see [LICENSE](LICENSE) for details.

## Disclaimer

This SDK is not officially affiliated with Mirae Asset / mStock. Use at your own risk. Always test thoroughly before live trading.