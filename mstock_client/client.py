"""
Main Client
===========

MStockClient - Primary entry point for all mStock API interactions.

This module provides a high-level Python interface to the mStock Type B REST API.
It handles authentication, market data, orders, positions, holdings, and account info.

Usage:
    from mstock_client import MStockClient

    client = MStockClient()           # Loads config from .env
    client.ensure_authenticated()     # Logs in if needed (password + TOTP/OTP)

    quote = client.get_quote("NIFTY", "NSE")
    print(f"NIFTY LTP: {quote.ltp}")

    client.logout()
"""

import time
from typing import Optional, Dict, Any, List, Union, Callable
from dataclasses import dataclass

import requests

# --- Configuration & Settings ---
# MStockConfig: holds all settings from .env (API key, user ID, password, TOTP secret, timeouts, etc.)
# get_config/set_config: helper functions to read or override the global configuration
from .config import MStockConfig, get_config, set_config

# --- Authentication (login, tokens, session management) ---
# AuthProvider: handles the full login flow (password + TOTP/OTP)
# AuthTokens: holds the JWT access token, refresh token, and expiry info after login
# DummyAuthProvider: a test double for unit tests that skips real network calls
from .auth.service import AuthProvider, AuthTokens, DummyAuthProvider

# --- API Constants ---
# Endpoints: URL paths for every mStock REST endpoint (login, quotes, orders, etc.)
# HTTPConstants: standard headers, timeouts, retry settings
# ErrorCodes: mStock-specific error codes for better error messages
from .constants import Endpoints, HTTPConstants, ErrorCodes

# --- Exceptions ---
# Custom exception classes so callers can catch specific failure types
# e.g. AuthenticationError for bad credentials, RateLimitError for too many requests
from .exceptions import (
    MStockError,
    AuthenticationError,
    APIError,
    NetworkError,
    RateLimitError,
    ValidationError,
    InstrumentNotFoundError,
    OrderError,
)

# --- Data Models ---
# Typed dataclasses that represent the structured data returned by the API
# Quote: live price data (LTP, OHLC, volume, etc.)
# Candle: historical/intraday candle (timestamp, open, high, low, close, volume)
# Instrument: a tradable symbol from the instrument master (token, symbol, exchange, etc.)
# Order / Position / Holding: portfolio and trading data
# FundSummary / Profile: account-level information
# APIResponse: standard wrapper for all API responses (status, data, error info)
from .models import (
    Quote,
    Candle,
    Instrument,
    Order,
    Position,
    Holding,
    FundSummary,
    Profile,
    APIResponse,
    GainerLoser,
)

# --- Logging ---
# LoggerMixin: adds structured logging to the client class
# setup_logger / get_logger: configure and retrieve loggers
from .logger import LoggerMixin, setup_logger, get_logger

# --- Utilities ---
# mask_sensitive: hides passwords/tokens in logs
# safe_float / safe_int: convert strings to numbers safely (returns None on failure)
# merge_dicts: combine dictionaries for building request payloads
from .utils import mask_sensitive, safe_float, safe_int, merge_dicts


@dataclass
class RequestCache:
    """Simple in-memory cache for GET requests to avoid repeated API calls."""
    data: Any = None
    expires_at: float = 0


class MStockClient(LoggerMixin):
    """
    Main client for interacting with the mStock Type B API.

    This class is the primary interface. It composes:
    - Configuration (from .env or passed explicitly)
    - Authentication provider (handles login, TOTP, token refresh)
    - HTTP session (connection pooling for performance)
    - Logger (structured logging for debugging)

    All public methods are grouped by functionality:
    - Authentication: login, logout, ensure_authenticated
    - Instruments: load_instruments, find_option, find_future, etc.
    - Market Data: get_quote, get_ohlc, get_historical_candles, etc.
    - Orders: place_order, get_orders, get_order, get_trades
    - Portfolio: get_positions, get_holdings
    - Account: get_fund_summary, get_profile
    """

    def __init__(
        self,
        config: Optional[MStockConfig] = None,          # Configuration (API key, credentials, timeouts). If None, loads from .env
        auth_provider: Optional[AuthProvider] = None,    # Custom authentication handler. If None, uses the default one
        session: Optional[requests.Session] = None,      # Reusable HTTP session for connection pooling. If None, creates a new one
        logger: Optional[Any] = None,                    # Custom logger instance. If None, uses the default logger
        totp_secret: Optional[str] = None,               # Optional TOTP secret override (normally from config)
    ):
        """
        Initialize the mStock client.

        This is the main entry point. It sets up:
        - Configuration from .env (or passed explicitly)
        - Authentication provider (handles login, TOTP, token refresh)
        - HTTP session for connection reuse
        - Logger for debugging
        """
        # --- Configuration ---
        # Use provided config, or load from .env (MSTOCK_API_KEY, MSTOCK_USER_ID, etc.)
        self.config = config or get_config()

        # --- Authentication ---
        # Handles login (password + TOTP/OTP), token storage, and auto-refresh on expiry
        self.auth = auth_provider or AuthProvider(self.config)

        # --- HTTP Session ---
        # Reuses TCP connections for better performance (connection pooling)
        self.session = session or requests.Session()
        self.session.headers.update(self.config.headers)

        # --- TOTP Secret ---
        # Store TOTP secret for auto-reauthentication when token expires
        self._totp_secret = totp_secret or self.config.totp_secret

        # --- Auth Provider ---
        # Ensure the auth provider has access to the HTTP session
        if hasattr(self.auth, 'session'):
            self.auth.session = self.session

        # --- Logging ---
        # Structured logger for debugging API calls and errors
        self.logger = logger or get_logger(__name__)

        # --- Internal State ---
        self._instruments_cache = None        # Cached instrument master list (lazy-loaded)
        self._instruments_loaded = False      # Flag to avoid reloading instruments
        self._request_cache: Dict[str, RequestCache] = {}  # Simple GET request cache
        self._totp_secret_override = totp_secret  # Allow TOTP secret to be passed directly

    # =========================================================================
    # AUTHENTICATION METHODS
    # =========================================================================

    def login(self, totp_secret: Optional[str] = None) -> AuthTokens:
        """
        Perform full login: password + TOTP verification.

        This does two API calls:
        1. POST /connect/login - sends user ID + password, gets a refresh token
        2. POST /session/verifytotp - sends refresh token + TOTP code, gets JWT access token

        Args:
            totp_secret: Base32 TOTP secret (e.g., "JBSWY3DPEHPK3PXP").
                         If not provided, uses the one from config/.env.

        Returns:
            AuthTokens containing jwt_token, refresh_token, and expiry info.

        Raises:
            AuthenticationError: If credentials are invalid or TOTP fails.
        """
        secret = totp_secret or self._totp_secret or self.config.totp_secret
        if not secret:
            raise AuthenticationError("TOTP secret is required for login. Set MSTOCK_TOTP_SECRET in .env or pass it explicitly.")

        tokens = self.auth.login(password=self.config.password, totp_secret=secret)
        self._totp_secret = secret  # Cache for potential re-auth
        return tokens

    def login_with_otp(self, otp: str) -> AuthTokens:
        """
        Perform login using OTP instead of TOTP.

        Used when TOTP is not available. Sends OTP to /session/token endpoint.

        Args:
            otp: One-time password received via SMS/email.

        Returns:
            AuthTokens containing jwt_token, refresh_token, and expiry info.
        """
        return self.auth.login_with_otp(password=self.config.password, otp=otp)

    def ensure_authenticated(self) -> AuthTokens:
        """
        Ensure we have a valid access token. Log in automatically if needed.

        This is the recommended way to start any API workflow. It:
        1. Checks if current JWT token is valid and not expired
        2. If expired, attempts to re-authenticate using stored TOTP secret
        3. Returns valid tokens

        Returns:
            AuthTokens with a valid jwt_token.

        Raises:
            AuthenticationError: If no credentials configured or re-auth fails.
        """
        return self.auth.ensure_authenticated(totp_secret=self._totp_secret)

    def logout(self) -> bool:
        """
        Log out from mStock: invalidate the access token on the server.

        Calls GET /logout with Bearer token. Clears local token state.

        Returns:
            True if logout succeeded, False otherwise.
        """
        result = self.auth.logout()
        self._instruments_cache = None
        self._instruments_loaded = False
        return result

    @property
    def is_authenticated(self) -> bool:
        """Check if we currently have a valid (non-expired) access token."""
        return self.auth.is_authenticated()

    @property
    def tokens(self) -> Optional[AuthTokens]:
        """Get current authentication tokens (JWT, refresh token, expiry)."""
        return self.auth.tokens()

    # =========================================================================
    # LOW-LEVEL HTTP METHODS
    # =========================================================================

    def _request(
        self,
        method: str,
        endpoint: str,
        **kwargs
    ) -> APIResponse:
        """
        Core HTTP request method. All API calls go through this.

        Handles:
        - Adding Bearer token to Authorization header
        - Retries with exponential backoff
        - Error parsing and exception raising
        - Response parsing into APIResponse wrapper

        Args:
            method: HTTP method (GET, POST, PUT, DELETE)
            endpoint: API endpoint path (from Endpoints class)
            **kwargs: Passed to requests.Session.request (json, params, data, etc.)

        Returns:
            APIResponse with parsed data, status, and raw text.
        """
        # Ensure we have a valid token before making authenticated requests
        if endpoint not in (Endpoints.LOGIN, Endpoints.VERIFY_TOTP, Endpoints.VERIFY_OTP):
            self.ensure_authenticated()

        # Build headers with Bearer token
        headers = kwargs.pop("headers", {})
        if self.auth.tokens() and self.auth.tokens().jwt_token:
            headers["Authorization"] = f"Bearer {self.auth.tokens().jwt_token}"

        url = f"{self.config.base_url}{endpoint}"

        # Retry logic
        max_retries = self.config.max_retries
        backoff = self.config.retry_backoff
        last_exception = None

        for attempt in range(max_retries + 1):
            try:
                self.logger.debug(f"{method} {url}", extra={"attempt": attempt + 1})
                response = self.session.request(
                    method, url, headers=headers, timeout=self.config.timeout, **kwargs
                )

                # Parse response
                raw_text = response.text
                try:
                    data = response.json() if raw_text else None
                except ValueError:
                    data = None

                api_response = APIResponse(
                    status_code=response.status_code,
                    ok=response.ok,
                    data=data,
                    raw_text=raw_text,
                )

                # Handle HTTP errors
                if not response.ok:
                    self._handle_http_error(response, api_response, endpoint)

                return api_response

            except requests.exceptions.Timeout as exc:
                last_exception = exc
                self.logger.warning(f"Request timeout (attempt {attempt + 1}/{max_retries + 1})")
            except requests.exceptions.ConnectionError as exc:
                last_exception = exc
                self.logger.warning(f"Connection error (attempt {attempt + 1}/{max_retries + 1})")
            except requests.exceptions.RequestException as exc:
                last_exception = exc
                self.logger.error(f"Request failed: {exc}")
                break

            # Wait before retry (exponential backoff)
            if attempt < max_retries:
                time.sleep(backoff * (2 ** attempt))

        # All retries exhausted
        raise NetworkError(f"Request failed after {max_retries + 1} attempts: {last_exception}")

    def _handle_http_error(
        self,
        response: requests.Response,
        api_response: APIResponse,
        endpoint: str
    ) -> None:
        """Convert HTTP error responses into appropriate exceptions."""
        data = api_response.data
        error_msg = f"HTTP {response.status_code}"

        if data and isinstance(data, dict):
            # mStock error format: {"status": false, "errorcode": "...", "message": "..."}
            if data.get("status") is False:
                error_code = data.get("errorcode", "")
                message = data.get("message", "")
                error_msg = f"{error_msg}: {error_code} - {message}"

                # Map specific error codes to exception types
                if response.status_code == 401 or "UNAUTHORIZED" in str(error_code).upper():
                    raise AuthenticationError(error_msg)
                elif response.status_code == 429:
                    raise RateLimitError(error_msg)
                elif "VALIDATION" in str(error_code).upper() or response.status_code == 400:
                    raise ValidationError(error_msg)
                elif "ORDER" in str(error_code).upper():
                    raise OrderError(error_msg)

        raise APIError(error_msg)

    # Convenience methods for common HTTP verbs
    def get(self, endpoint: str, **kwargs) -> APIResponse:
        """GET request wrapper."""
        return self._request("GET", endpoint, **kwargs)

    def post(self, endpoint: str, **kwargs) -> APIResponse:
        """POST request wrapper."""
        return self._request("POST", endpoint, **kwargs)

    def put(self, endpoint: str, **kwargs) -> APIResponse:
        """PUT request wrapper."""
        return self._request("PUT", endpoint, **kwargs)

    def delete(self, endpoint: str, **kwargs) -> APIResponse:
        """DELETE request wrapper."""
        return self._request("DELETE", endpoint, **kwargs)

    # =========================================================================
    # INSTRUMENT MASTER METHODS
    # =========================================================================

    def load_instruments(self, force_reload: bool = False) -> List[Instrument]:
        """
        Load the full instrument master from mStock.

        This downloads a CSV of all tradable instruments (equity, futures, options)
        and parses it into Instrument objects. Results are cached.

        Args:
            force_reload: If True, re-download even if cached.

        Returns:
            List of Instrument objects.
        """
        if self._instruments_loaded and self._instruments_cache is not None and not force_reload:
            return self._instruments_cache

        self.logger.info("Loading instrument master from mStock...")
        response = self.get(Endpoints.INSTRUMENT_MASTER)

        # Response can be CSV text or JSON with data field
        raw = response.raw_text
        instruments = []

        # Parse CSV format (mStock returns raw CSV for instrument master)
        import csv
        from io import StringIO

        try:
            reader = csv.DictReader(StringIO(raw))
            for row in reader:
                inst = Instrument(
                    token=row.get("token") or row.get("symboltoken") or "",
                    symbol=row.get("symbol") or row.get("trading_symbol") or "",
                    name=row.get("name") or "",
                    exchange=row.get("exch_seg") or row.get("exchange") or "",
                    instrument_type=row.get("instrumenttype") or "",
                    expiry=row.get("expiry") or None,
                    strike=safe_float(row.get("strike")) if row.get("strike") else None,
                    lot_size=safe_int(row.get("lotsize")) if row.get("lotsize") else None,
                    tick_size=safe_float(row.get("tick_size")) if row.get("tick_size") else None,
                )
                if inst.token and inst.symbol:
                    instruments.append(inst)
        except Exception as exc:
            self.logger.warning(f"Failed to parse instrument CSV: {exc}")
            # Try JSON fallback
            if response.data and isinstance(response.data, dict):
                data = response.data.get("data", response.data)
                if isinstance(data, list):
                    for item in data:
                        inst = Instrument(
                            token=str(item.get("token", item.get("symboltoken", ""))),
                            symbol=str(item.get("symbol", item.get("trading_symbol", ""))),
                            name=str(item.get("name", "")),
                            exchange=str(item.get("exch_seg", item.get("exchange", ""))),
                            instrument_type=str(item.get("instrumenttype", "")),
                            expiry=item.get("expiry") or None,
                            strike=safe_float(item.get("strike")) if item.get("strike") else None,
                            lot_size=safe_int(item.get("lotsize")) if item.get("lotsize") else None,
                            tick_size=safe_float(item.get("tick_size")) if item.get("tick_size") else None,
                        )
                        if inst.token and inst.symbol:
                            instruments.append(inst)

        self._instruments_cache = instruments
        self._instruments_loaded = True
        self.logger.info(f"Loaded {len(instruments)} instruments")
        return instruments

    def get_instrument_by_token(self, token: str) -> Optional[Instrument]:
        """Find a single instrument by its token (e.g., '99926000' for NIFTY)."""
        instruments = self.load_instruments()
        for inst in instruments:
            if inst.token == token:
                return inst
        return None

    def get_instruments_by_symbol(self, symbol: str, exchange: Optional[str] = None) -> List[Instrument]:
        """
        Find all instruments matching a symbol (e.g., 'RELIANCE').

        Args:
            symbol: Trading symbol to search for.
            exchange: Optional exchange filter ('NSE', 'NFO', 'BSE', etc.).

        Returns:
            List of matching Instrument objects.
        """
        instruments = self.load_instruments()
        symbol_upper = symbol.upper()
        results = [
            inst for inst in instruments
            if inst.symbol.upper() == symbol_upper
            and (exchange is None or inst.exchange.upper() == exchange.upper())
        ]
        return results

    def get_equity(self, symbol: str, exchange: str = "NSE") -> Optional[Instrument]:
        """Get the equity (stock/index) instrument for a symbol."""
        results = self.get_instruments_by_symbol(symbol, exchange)
        for inst in results:
            if inst.instrument_type.upper() in ("EQ", "INDEX", ""):
                return inst
        return results[0] if results else None

    def find_option(
        self,
        symbol: str,
        expiry: str,
        strike: Union[int, float],
        option_type: str,
        exchange: str = "NFO",
    ) -> Optional[Instrument]:
        """
        Find a specific option contract.

        Args:
            symbol: Underlying symbol (e.g., "NIFTY", "BANKNIFTY").
            expiry: Expiry date string (e.g., "30-Dec-2026").
            strike: Strike price (e.g., 25000).
            option_type: "CE" for Call, "PE" for Put.
            exchange: Exchange segment (default "NFO").

        Returns:
            Instrument if found, None otherwise.
        """
        instruments = self.load_instruments()
        strike_str = str(int(strike)) if isinstance(strike, float) and strike.is_integer() else str(strike)

        for inst in instruments:
            if (inst.exchange.upper() == exchange.upper() and
                inst.symbol.upper().startswith(symbol.upper()) and
                inst.expiry == expiry and
                inst.strike == strike and
                inst.instrument_type.upper() == option_type.upper()):
                return inst
        return None

    def find_future(
        self,
        symbol: str,
        expiry: str,
        exchange: str = "NFO",
    ) -> Optional[Instrument]:
        """Find a futures contract for a symbol and expiry."""
        instruments = self.load_instruments()
        for inst in instruments:
            if (inst.exchange.upper() == exchange.upper() and
                inst.symbol.upper().startswith(symbol.upper()) and
                inst.expiry == expiry and
                "FUT" in inst.instrument_type.upper()):
                return inst
        return None

    # =========================================================================
    # MARKET DATA METHODS
    # =========================================================================

    def get_quotes(
        self,
        exchange_tokens: Dict[str, List[str]],
        mode: str = "FULL",
    ) -> List[Quote]:
        """
        Get quotes for multiple instruments in one request.

        Args:
            exchange_tokens: Dict mapping exchange -> list of tokens.
                           e.g., {"NSE": ["99926000", "99926009"]}
            mode: "FULL" for OHLC+depth, "LTP" for last traded price only.

        Returns:
            List of Quote objects.
        """
        payload = {"mode": mode, "exchangeTokens": exchange_tokens}
        response = self.post(Endpoints.QUOTE, json=payload)

        quotes = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", {})
            # mStock returns: {"data": {"fetched": [...], "unfetched": [...]}}
            for item in data.get("fetched", []):
                quotes.append(Quote.from_api(item))
            for item in data.get("unfetched", []):
                # Create a minimal quote for unfetched items
                quotes.append(Quote(
                    token=str(item.get("token", "")),
                    trading_symbol=item.get("tradingSymbol", ""),
                    ltp=0.0,
                    error=item.get("message", "Not fetched"),
                ))
        return quotes

    def get_quote(self, symbol: str, exchange: str = "NSE", mode: str = "OHLC") -> Quote:
        """
        Get quote for a single symbol by name.

        Convenience method that looks up the token and calls get_quotes.

        Args:
            symbol: Trading symbol (e.g., "NIFTY", "RELIANCE").
            exchange: Exchange segment (default "NSE").
            mode: "OHLC" or "FULL" or "LTP".

        Returns:
            Quote object with price data.
        """
        instrument = self.get_equity(symbol, exchange)
        if not instrument:
            raise InstrumentNotFoundError(f"Instrument not found: {symbol} on {exchange}")

        quotes = self.get_quotes({exchange: [instrument.token]}, mode=mode)
        if quotes:
            return quotes[0]
        raise InstrumentNotFoundError(f"Quote not available for {symbol}")

    def get_ohlc(self, exchange_tokens: Dict[str, List[str]]) -> List[Quote]:
        """Get OHLC (open, high, low, close) quotes for multiple tokens."""
        return self.get_quotes(exchange_tokens, mode="FULL")

    def get_ltp(self, exchange_tokens: Dict[str, List[str]]) -> List[Quote]:
        """Get LTP (last traded price) quotes for multiple tokens."""
        return self.get_quotes(exchange_tokens, mode="LTP")

    def find_and_quote(
        self,
        symbols: List[str],
        exchange: str = "NSE",
        mode: str = "OHLC",
    ) -> List[Quote]:
        """
        Find instruments by symbol list and get their quotes in one call.

        Args:
            symbols: List of trading symbols (e.g., ["RELIANCE", "HDFCBANK"]).
            exchange: Exchange segment.
            mode: Quote mode.

        Returns:
            List of Quote objects (one per successfully found symbol).
        """
        exchange_tokens: Dict[str, List[str]] = {exchange: []}
        found = []

        for sym in symbols:
            inst = self.get_equity(sym, exchange)
            if inst:
                exchange_tokens[exchange].append(inst.token)
                found.append(inst)
            else:
                self.logger.warning(f"Symbol not found: {sym}")

        if not exchange_tokens[exchange]:
            return []

        quotes = self.get_quotes(exchange_tokens, mode=mode)
        return quotes

    def get_historical_candles(
        self,
        exchange: str,
        token: str,
        interval: str,
        from_date: str,
        to_date: str,
    ) -> List[Candle]:
        """
        Get historical candles (OHLCV) for a date range.

        Args:
            exchange: "NSE", "NFO", "BSE", etc.
            token: Instrument token from instrument master.
            interval: Candle interval (e.g., "FIVE_MINUTE", "ONE_DAY").
            from_date: Start date "YYYY-MM-DD HH:MM" (e.g., "2026-12-12 09:15").
            to_date: End date "YYYY-MM-DD HH:MM".

        Returns:
            List of Candle objects sorted by time.
        """
        payload = {
            "exchange": exchange,
            "symboltoken": token,
            "interval": interval,
            "fromdate": from_date,
            "todate": to_date,
        }
        response = self.post(Endpoints.HISTORICAL, json=payload)

        candles = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            for row in data:
                # mStock returns: [timestamp, open, high, low, close, volume]
                if isinstance(row, list) and len(row) >= 6:
                    candles.append(Candle(
                        time=str(row[0]),
                        open=safe_float(row[1]) or 0.0,
                        high=safe_float(row[2]) or 0.0,
                        low=safe_float(row[3]) or 0.0,
                        close=safe_float(row[4]) or 0.0,
                        volume=safe_int(row[5]) or 0,
                    ))
        return candles

    def get_intraday_candles(
        self,
        exchange: str,
        token: str,
        interval: str,
    ) -> List[Candle]:
        """
        Get intraday candles for the current trading session.

        Uses numeric exchange codes: NSE=1, NFO=2, CDS=3, BSE=4, BFO=5.

        Args:
            exchange: Exchange name (converted to numeric code internally).
            token: Instrument token.
            interval: Candle interval (e.g., "FIVE_MINUTE").

        Returns:
            List of Candle objects for today's session.
        """
        # Map exchange names to numeric codes required by intraday endpoint
        exchange_map = {"NSE": "1", "NFO": "2", "CDS": "3", "BSE": "4", "BFO": "5"}
        exch_code = exchange_map.get(exchange.upper(), exchange)

        payload = {
            "exchange": exch_code,
            "symboltoken": token,
            "interval": interval,
        }
        response = self.post(Endpoints.INTRADAY, json=payload)

        candles = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            for row in data:
                if isinstance(row, list) and len(row) >= 6:
                    candles.append(Candle(
                        time=str(row[0]),
                        open=safe_float(row[1]) or 0.0,
                        high=safe_float(row[2]) or 0.0,
                        low=safe_float(row[3]) or 0.0,
                        close=safe_float(row[4]) or 0.0,
                        volume=safe_int(row[5]) or 0,
                    ))
        return candles

    def get_option_chain_quotes(
        self,
        symbol: str,
        expiry: str,
        strikes: List[Union[int, float]],
        option_types: List[str] = None,
    ) -> List[Quote]:
        """
        Get quotes for multiple strikes of an option chain.

        Args:
            symbol: Underlying symbol (e.g., "NIFTY").
            expiry: Expiry date (e.g., "30-Dec-2026").
            strikes: List of strike prices.
            option_types: List of option types (default ["CE", "PE"]).

        Returns:
            List of Quote objects for the option chain.
        """
        if option_types is None:
            option_types = ["CE", "PE"]

        exchange_tokens: Dict[str, List[str]] = {"NFO": []}

        for strike in strikes:
            for opt_type in option_types:
                inst = self.find_option(symbol, expiry, strike, opt_type)
                if inst:
                    exchange_tokens["NFO"].append(inst.token)

        if not exchange_tokens["NFO"]:
            return []

        return self.get_quotes(exchange_tokens, mode="FULL")

    # =========================================================================
    # GAINERS / LOSERS METHODS
    # =========================================================================

    def get_gainers_losers(
        self,
        exchange: int = 1,
        security_id_code: int = 0,
        segment: int = 1,
        type_flag: str = "G",
    ) -> List[GainerLoser]:
        """
        Get top gainers or losers from mStock.

        Args:
            exchange: Exchange code (1=NSE, 4=BSE). Default: 1 (NSE).
            security_id_code: Index code (0=ALL, 8=NIFTY 50, 13=NIFTY 200, etc.). Default: 0 (ALL).
            segment: Market segment (1=NSE, 2=BSE). Default: 1 (NSE).
            type_flag: "G" for Gainers, "L" for Losers. Default: "G".

        Returns:
            List of GainerLoser objects sorted by percentage change.

        Example:
            # Get NSE NIFTY 50 top gainers
            gainers = client.get_gainers_losers(exchange=1, security_id_code=8, segment=1, type_flag="G")

            # Get BSE ALL top losers
            losers = client.get_gainers_losers(exchange=4, security_id_code=0, segment=2, type_flag="L")
        """
        payload = {
            "Exchange": exchange,
            "SecurityIdCode": security_id_code,
            "segment": segment,
            "TypeFlag": type_flag,
        }

        # This is a Type A endpoint but uses Type B auth headers
        response = self.post("/losergainer", json=payload)

        gainers_losers = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            if isinstance(data, list):
                for item in data:
                    gainers_losers.append(GainerLoser.from_api_response(item))

        return gainers_losers

    def get_top_gainers(
        self,
        exchange: int = 1,
        security_id_code: int = 0,
        segment: int = 1,
        limit: int = 20,
    ) -> List[GainerLoser]:
        """
        Get top gainers (convenience method).

        Args:
            exchange: Exchange code (1=NSE, 4=BSE). Default: 1 (NSE).
            security_id_code: Index code (0=ALL, 8=NIFTY 50, 13=NIFTY 200, etc.). Default: 0 (ALL).
            segment: Market segment (1=NSE, 2=BSE). Default: 1 (NSE).
            limit: Maximum number of results to return. Default: 20.

        Returns:
            List of top GainerLoser objects (gainers only, sorted by % change desc).
        """
        gainers = self.get_gainers_losers(
            exchange=exchange,
            security_id_code=security_id_code,
            segment=segment,
            type_flag="G",
        )
        return gainers[:limit]

    def get_top_losers(
        self,
        exchange: int = 1,
        security_id_code: int = 0,
        segment: int = 1,
        limit: int = 20,
    ) -> List[GainerLoser]:
        """
        Get top losers (convenience method).

        Args:
            exchange: Exchange code (1=NSE, 4=BSE). Default: 1 (NSE).
            security_id_code: Index code (0=ALL, 8=NIFTY 50, 13=NIFTY 200, etc.). Default: 0 (ALL).
            segment: Market segment (1=NSE, 2=BSE). Default: 1 (NSE).
            limit: Maximum number of results to return. Default: 20.

        Returns:
            List of top GainerLoser objects (losers only, sorted by % change asc).
        """
        losers = self.get_gainers_losers(
            exchange=exchange,
            security_id_code=security_id_code,
            segment=segment,
            type_flag="L",
        )
        return losers[:limit]

    # =========================================================================
    # ORDER METHODS
    # =========================================================================

    def place_order(self, order_data: Dict) -> str:
        """
        Place a new order.

        Args:
            order_data: Dictionary with order fields required by mStock Type B API.
                       Required fields: variety, tradingsymbol, symboltoken, transactiontype,
                       exchange, ordertype, producttype, duration, price, quantity.

        Returns:
            Broker order ID (string).

        Example:
            order_id = client.place_order({
                "variety": "NORMAL",
                "tradingsymbol": "NIFTY30DEC26C25000",
                "symboltoken": "12345",
                "transactiontype": "BUY",
                "exchange": "NFO",
                "ordertype": "LIMIT",
                "producttype": "INTRADAY",
                "duration": "DAY",
                "price": "100",
                "quantity": "65",
            })
        """
        response = self.post(Endpoints.PLACE_ORDER, json=order_data)

        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", {})
            order_id = data.get("orderid") or data.get("order_id")
            if order_id:
                return str(order_id)

        raise OrderError(f"Order placement failed: {response.raw_text}")

    def get_orders(self) -> List[Order]:
        """Get all orders for the current session."""
        response = self.get(Endpoints.ORDER_BOOK)

        orders = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            if isinstance(data, list):
                for item in data:
                    orders.append(Order.from_api(item))
        return orders

    def get_order(self, order_id: str) -> Optional[Order]:
        """Get a specific order by broker order ID."""
        orders = self.get_orders()
        for order in orders:
            if order.order_id == order_id:
                return order
        return None

    def get_trades(self, from_date: str = "", to_date: str = "") -> List[Dict]:
        """
        Get trade book (executed trades).

        Args:
            from_date: Start date "DD-Mon-YYYY" (default: today).
            to_date: End date "DD-Mon-YYYY" (default: today).

        Returns:
            List of trade dictionaries.
        """
        if not from_date:
            from_date = time.strftime("%d-%b-%Y")
        if not to_date:
            to_date = time.strftime("%d-%b-%Y")

        payload = {"fromdate": from_date, "todate": to_date}
        response = self.post(Endpoints.TRADE_BOOK, json=payload)

        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            if isinstance(data, list):
                return data
        return []

    # =========================================================================
    # PORTFOLIO METHODS
    # =========================================================================

    def get_positions(self) -> List[Position]:
        """Get current day positions with P&L."""
        response = self.get(Endpoints.POSITIONS)

        positions = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            if isinstance(data, list):
                for item in data:
                    positions.append(Position.from_api(item))
        return positions

    def get_holdings(self) -> List[Holding]:
        """Get long-term holdings (demat holdings)."""
        response = self.get(Endpoints.HOLDINGS)

        holdings = []
        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", [])
            if isinstance(data, list):
                for item in data:
                    holdings.append(Holding.from_api(item))
        return holdings

    # =========================================================================
    # ACCOUNT METHODS
    # =========================================================================

    def get_fund_summary(self) -> FundSummary:
        """Get fund summary: available margin, used margin, equity, etc."""
        response = self.get(Endpoints.FUND_SUMMARY)

        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", response.data)
            return FundSummary.from_api(data)

        raise APIError("Failed to parse fund summary")

    def get_profile(self) -> Profile:
        """Get user profile information. May return 404 if not supported."""
        response = self.get(Endpoints.PROFILE)

        if response.data and isinstance(response.data, dict):
            data = response.data.get("data", response.data)
            return Profile.from_api(data)

        raise APIError("Failed to parse profile (may not be available for this account)")

    # =========================================================================
    # UTILITY METHODS
    # =========================================================================

    def clear_cache(self) -> None:
        """Clear all cached data (instruments, request cache)."""
        self._instruments_cache = None
        self._instruments_loaded = False
        self._request_cache.clear()
        self.logger.debug("Cleared all caches")

    def reload_instruments(self) -> List[Instrument]:
        """Force reload of instrument master."""
        return self.load_instruments(force_reload=True)

    def __enter__(self) -> "MStockClient":
        """Context manager entry: ensures authentication."""
        self.ensure_authenticated()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        """Context manager exit: logs out."""
        self.logout()


def create_client(
    api_key: Optional[str] = None,
    user_id: Optional[str] = None,
    password: Optional[str] = None,
    totp_secret: Optional[str] = None,
    **kwargs
) -> MStockClient:
    """
    Factory function to create a client with explicit credentials.

    Useful when you don't want to use .env file.

    Args:
        api_key: MSTOCK_API_KEY
        user_id: MSTOCK_USER_ID
        password: MSTOCK_PASSWORD
        totp_secret: MSTOCK_TOTP_SECRET
        **kwargs: Additional MStockConfig options.

    Returns:
        Configured MStockClient instance.
    """
    config = MStockConfig(
        api_key=api_key or "",
        user_id=user_id or "",
        password=password or "",
        totp_secret=totp_secret,
        **kwargs
    )
    return MStockClient(config=config)