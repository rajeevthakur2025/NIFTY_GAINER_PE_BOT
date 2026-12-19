"""
Constants
=========

All mStock API constants in one place.
"""

# API Version
API_VERSION = "1"

# Base URLs
REST_BASE_URL = "https://api.mstock.trade/openapi/typeb"
WS_BASE_URL = "wss://ws.mstock.trade"

# Headers
HEADER_VERSION = "X-Mirae-Version"
HEADER_PRIVATE_KEY = "X-PrivateKey"
HEADER_AUTH = "Authorization"
HEADER_CONTENT_TYPE = "Content-Type"

# Default Headers
DEFAULT_HEADERS = {
    HEADER_VERSION: API_VERSION,
    HEADER_CONTENT_TYPE: "application/json",
}

# Endpoints
class Endpoints:
    """REST API endpoints."""

    # Authentication
    LOGIN = "/connect/login"
    VERIFY_TOTP = "/session/verifytotp"
    VERIFY_OTP = "/session/token"
    LOGOUT = "/logout"

    # Market Data
    QUOTE = "/instruments/quote"
    HISTORICAL = "/instruments/historical"
    INTRADAY = "/instruments/intraday"
    INSTRUMENT_MASTER = "/instruments/OpenAPIScripMaster"

    # Orders
    PLACE_ORDER = "/orders/regular"
    MODIFY_ORDER = "/orders/regular"
    CANCEL_ORDER = "/orders/regular"
    ORDER_BOOK = "/orders"
    TRADE_BOOK = "/trades"

    # Positions & Holdings
    POSITIONS = "/portfolio/positions"
    HOLDINGS = "/portfolio/holdings"

    # Account
    FUND_SUMMARY = "/user/fundsummary"
    PROFILE = "/user/profile"


# WebSocket
class WSConstants:
    """WebSocket constants."""

    # Message types
    LOGIN_FRAME = "LOGIN:{token}"

    # Subscription modes
    MODE_LTP = 1
    MODE_QUOTE = 2
    MODE_SNAP_QUOTE = 3

    MODE_NAMES = {
        MODE_LTP: "LTP",
        MODE_QUOTE: "QUOTE",
        MODE_SNAP_QUOTE: "SNAP_QUOTE",
    }

    # Exchange types
    EXCHANGE_NSE = 1
    EXCHANGE_NFO = 2
    EXCHANGE_BSE = 3
    EXCHANGE_BFO = 4
    EXCHANGE_CDS = 13
    EXCHANGE_MCX = 14

    EXCHANGE_NAMES = {
        EXCHANGE_NSE: "NSE",
        EXCHANGE_NFO: "NFO",
        EXCHANGE_BSE: "BSE",
        EXCHANGE_BFO: "BFO",
        EXCHANGE_CDS: "CDS",
        EXCHANGE_MCX: "MCX",
    }

    # Binary frame sizes
    FRAME_SIZE_LTP = 51
    FRAME_SIZE_QUOTE = 123
    FRAME_SIZE_DEPTH = 379

    VALID_FRAME_SIZES = {FRAME_SIZE_LTP, FRAME_SIZE_QUOTE, FRAME_SIZE_DEPTH}

    # Default intervals (in seconds)
    PING_INTERVAL = 20
    PING_TIMEOUT = 10
    CLOSE_TIMEOUT = 10
    RECONNECT_INITIAL_DELAY = 5
    RECONNECT_MAX_DELAY = 60


# HTTP
class HTTPConstants:
    """HTTP constants."""

    DEFAULT_TIMEOUT = 10
    MAX_RETRIES = 3
    RETRY_BACKOFF_FACTOR = 0.5
    RETRY_STATUS_CODES = {429, 500, 502, 503, 504}

    # Rate limit headers
    RATE_LIMIT_REMAINING = "X-RateLimit-Remaining"
    RATE_LIMIT_RESET = "X-RateLimit-Reset"
    RETRY_AFTER = "Retry-After"


# Order constants
class OrderConstants:
    """Order-related constants."""

    VALID_VARIETIES = {"regular", "co", "bo", "amo"}
    VALID_PRODUCT_TYPES = {"CNC", "MIS", "NRML", "CO", "BO"}
    VALID_ORDER_TYPES = {"MARKET", "LIMIT", "SL", "SLM"}
    VALID_TRANSACTION_TYPES = {"BUY", "SELL"}
    VALID_DURATIONS = {"DAY", "IOC"}


# Instrument constants
class InstrumentConstants:
    """Instrument-related constants."""

    # Common token for NIFTY 50 index
    NIFTY_50_TOKEN = "26000"
    BANKNIFTY_TOKEN = "26009"

    # Exchange segments
    NSE = "NSE"
    NFO = "NFO"
    BSE = "BSE"
    BFO = "BFO"


# Time formats
class TimeFormats:
    """Time format strings."""

    ISO_DATETIME = "%Y-%m-%d %H:%M:%S"
    ISO_DATE = "%Y-%m-%d"
    TIME_ONLY = "%H:%M:%S"
    API_DATETIME = "%d-%b-%Y %H:%M:%S"  # e.g., 26-Dec-2026 15:30:00


# Error codes
class ErrorCodes:
    """Common mStock API error codes."""

    INVALID_TOKEN = "AB1001"
    TOKEN_EXPIRED = "AB1002"
    INVALID_CREDENTIALS = "AB1003"
    RATE_LIMIT = "AB1004"
    INVALID_SYMBOL = "AB1005"
    MARKET_CLOSED = "AB1006"
    INSUFFICIENT_MARGIN = "AB1007"
    ORDER_REJECTED = "AB1008"
    INVALID_ORDER = "AB1009"
    SERVER_ERROR = "AB1010"


# Default values
class Defaults:
    """Default values for various settings."""

    QUOTE_MODE = "OHLC"
    HISTORICAL_INTERVAL = "FIVE_MINUTE"
    MAX_INSTRUMENTS_PER_QUOTE = 50
    SESSION_TTL_SECONDS = 23 * 3600  # ~23 hours