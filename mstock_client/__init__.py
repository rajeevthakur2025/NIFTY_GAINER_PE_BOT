"""
mStock Python SDK
=================

A production-ready Python SDK for the mStock (Mirae Asset) Type B API.

QUICK START:
------------
    from mstock_client import MStockClient

    # Create client (loads config from .env)
    client = MStockClient()

    # Login with TOTP (or use ensure_authenticated for auto-reauth)
    client.ensure_authenticated()

    # Get NIFTY quote
    quote = client.get_quote("NIFTY", "NSE")
    print(f"NIFTY LTP: {quote.ltp}")

    # Get positions
    positions = client.get_positions()
    for p in positions:
        print(f"{p.symbol}: PnL={p.pnl:.2f}")

    # Get fund summary
    funds = client.get_fund_summary()
    print(f"Available Margin: {funds.available_margin}")

    # Context manager handles login/logout automatically
    with MStockClient() as client:
        quote = client.get_quote("RELIANCE", "NSE")

CONFIGURATION (.env):
---------------------
    MSTOCK_API_KEY=your_api_key
    MSTOCK_USER_ID=your_user_id
    MSTOCK_PASSWORD=your_password
    MSTOCK_TOTP_SECRET=your_totp_secret  # Base32 from authenticator app

MODULES:
--------
- client: Main MStockClient class (start here)
- auth: Authentication (login, TOTP, token management)
- websocket: Real-time market data streaming
- models: Data classes (Quote, Candle, Position, etc.)
- config: Configuration management
- exceptions: Custom exception types
- utils: Helpers (TOTP generation, binary parsing, etc.)

See GUIDE.md for complete documentation.
"""

# Main client - START HERE for most users
from .client import MStockClient, create_client

# Configuration
from .config import MStockConfig, get_config, set_config

# Authentication
from .auth import AuthProvider, AuthTokens, DummyAuthProvider

# WebSocket for real-time data
from .websocket import MStockWebSocket, create_websocket

# Data models
from .models import (
    Quote,
    Candle,
    Instrument,
    OptionContract,
    OptionChain,
    Order,
    Position,
    Holding,
    FundSummary,
    Profile,
    APIResponse,
)

# Exceptions
from .exceptions import (
    MStockError,
    AuthenticationError,
    APIError,
    NetworkError,
    RateLimitError,
    ValidationError,
    InstrumentNotFoundError,
    OrderError,
    WebSocketError,
)

# Utilities
from .utils import (
    generate_totp,
    build_ws_url,
    build_subscription_payload,
    parse_binary_packet,
    mask_sensitive,
    safe_float,
    safe_int,
    merge_dicts,
)

# Constants
from .constants import Endpoints, HTTPConstants, ErrorCodes

# Version
__version__ = "1.0.0"

__all__ = [
    # Main entry points
    "MStockClient",
    "create_client",

    # Configuration
    "MStockConfig",
    "get_config",
    "set_config",

    # Authentication
    "AuthProvider",
    "AuthTokens",
    "DummyAuthProvider",

    # WebSocket
    "MStockWebSocket",
    "create_websocket",

    # Models
    "Quote",
    "Candle",
    "Instrument",
    "OptionContract",
    "OptionChain",
    "Order",
    "Position",
    "Holding",
    "FundSummary",
    "Profile",
    "APIResponse",

    # Exceptions
    "MStockError",
    "AuthenticationError",
    "APIError",
    "NetworkError",
    "RateLimitError",
    "ValidationError",
    "InstrumentNotFoundError",
    "OrderError",
    "WebSocketError",

    # Utilities
    "generate_totp",
    "build_ws_url",
    "build_subscription_payload",
    "parse_binary_packet",
    "mask_sensitive",
    "safe_float",
    "safe_int",
    "merge_dicts",

    # Constants
    "Endpoints",
    "HTTPConstants",
    "ErrorCodes",
]