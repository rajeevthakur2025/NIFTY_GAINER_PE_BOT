#!/usr/bin/env python3
"""
MStock API Comprehensive Reference & Python Implementation Guide
================================================================
This standalone reference file provides complete documentation, raw HTTP `requests` examples,
and Python wrapper functions for every approved MStock (Mirae Asset) API endpoint used in 
the application and the Python SDK (`mstock_client`).

Topics Covered:
1. Architecture Overview (Type A vs Type B, Base URLs, Authentication Flows)
2. Authentication (Password + TOTP -> JWT Session Token)
3. Instrument Master & Scrip Master Download
4. Market Quotes (LTP, OHLC, Multi-symbol quotes)
5. Intraday & Historical Candles (Minute/Day intervals)
6. Option Chain & Expiries
7. Market Movers (Gainers / Losers)
8. Order Management (Place, Modify, Cancel, Order Book)
9. Positions, Holdings & Fund Summary
10. Application Server Proxy & API Testing Tab Mappings
"""

import os
import json
import time
import hmac
import hashlib
import base64
import struct
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Any, Union

# ---------------------------------------------------------------------------
# 1. CONSTANTS & CONFIGURATION
# ---------------------------------------------------------------------------
MSTOCK_BASE_URL = "https://api.mstock.trade"
MSTOCK_MARKET_MOVERS_BASE_URL = "https://api.miraeassetmaps.in"

# Exchange Code Mapping for Type B API:
# 1: NSE, 2: NFO, 3: CDS, 4: BSE, 5: BFO
EXCHANGE_CODE_MAP = {
    "NSE": 1,
    "NFO": 2,
    "CDS": 3,
    "BSE": 4,
    "BFO": 5
}

# ---------------------------------------------------------------------------
# 2. TOTP UTILITY (RFC 6238 Time-Based One-Time Password)
# ---------------------------------------------------------------------------
def generate_totp(secret_base32: str) -> str:
    """
    Generates a 6-digit TOTP token using a base32 secret (standard Google Authenticator / mStock 2FA).
    """
    try:
        # Clean secret string (remove spaces, uppercase)
        clean_secret = secret_base32.replace(" ", "").upper()
        # Pad base32 if needed
        padding = len(clean_secret) % 8
        if padding:
            clean_secret += "=" * (8 - padding)
        
        key = base64.b32decode(clean_secret)
        counter = int(time.time() // 30)
        msg = struct.pack(">Q", counter)
        
        h = hmac.new(key, msg, hashlib.sha1).digest()
        o = h[19] & 15
        code = (struct.unpack(">I", h[o:o+4])[0] & 0x7fffffff) % 1000000
        return f"{code:06d}"
    except Exception as e:
        raise ValueError(f"Failed to generate TOTP code: {e}")


# ---------------------------------------------------------------------------
# 3. AUTHENTICATION SERVICE & ENDPOINTS
# ---------------------------------------------------------------------------
class MStockAuthReference:
    """
    Demonstrates MStock Authentication flow:
    Step 1: POST /openapi/typeb/connect/login (or typea) with username & password
    Step 2: POST /openapi/typeb/session/verifytotp with api_key, user_id, totp, refreshToken
    """
    
    def __init__(self, api_key: str, user_id: str, password: str, totp_secret: str):
        self.api_key = api_key
        self.user_id = user_id
        self.password = password
        self.totp_secret = totp_secret
        self.access_token: Optional[str] = None
        self.refresh_token: Optional[str] = None
        self.client_name: Optional[str] = None

    def sample_login_request(self) -> Dict[str, Any]:
        """Sample payload and headers for login initiation."""
        url = f"{MSTOCK_BASE_URL}/openapi/typeb/connect/login"
        headers = {
            "Content-Type": "application/json",
            "apikey": self.api_key,
            "X-Mirae-Version": "1"
        }
        payload = {
            "userid": self.user_id,
            "password": self.password
        }
        return {"url": url, "method": "POST", "headers": headers, "json": payload}

    def sample_verify_totp_request(self) -> Dict[str, Any]:
        """Sample payload and headers for TOTP session verification."""
        totp_code = generate_totp(self.totp_secret)
        url = f"{MSTOCK_BASE_URL}/openapi/typeb/session/verifytotp"
        headers = {
            "Content-Type": "application/json",
            "apikey": self.api_key,
            "X-Mirae-Version": "1"
        }
        payload = {
            "api_key": self.api_key,
            "user_id": self.user_id,
            "totp": totp_code,
            "refreshToken": self.refresh_token or "sample_refresh_token_from_login"
        }
        return {"url": url, "method": "POST", "headers": headers, "json": payload}


# ---------------------------------------------------------------------------
# 4. MARKET DATA & SCRIP MASTER ENDPOINTS
# ---------------------------------------------------------------------------
class MStockMarketDataReference:
    """
    Demonstrates ScripMaster downloads, quotes, intraday, and historical candle requests.
    """

    @staticmethod
    def sample_scrip_master_request() -> Dict[str, Any]:
        """
        Downloads the full Instrument Master / ScripMaster.
        
        CRITICAL IMPORTANCE:
        The ScripMaster is the master file for security identifiers across all exchanges (NSE, NFO, BSE, etc.).
        Every quote request, candle request, order placement, or option chain lookup requires the exact
        broker-assigned `instrument_token` (or `symboltoken`) and `tradingsymbol` obtained from this master.
        Without parsing ScripMaster correctly, API requests will fail with invalid token errors.
        """
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/instruments/OpenAPIScripMaster",
            "method": "GET",
            "headers": {
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "description": "Returns CSV or JSON array of all exchange instruments with token, symbol, exchange, lot size, expiry, strike."
        }

    @staticmethod
    def parse_scrip_master_sample(csv_content: str) -> List[Dict[str, Any]]:
        """
        Reference Python logic to parse the ScripMaster CSV/JSON data into structured records.
        Maps fields such as token, symbol, exchange, lot size, expiry, strike, and instrument type.
        """
        import csv
        import io
        
        instruments = []
        f = io.StringIO(csv_content.strip())
        reader = csv.DictReader(f)
        for row in reader:
            # Standardizing fields across MStock ScripMaster formats
            instrument = {
                "token": row.get("token") or row.get("SymbolToken") or row.get("instrument_token"),
                "symbol": row.get("symbol") or row.get("TradingSymbol") or row.get("tradingsymbol"),
                "name": row.get("name") or row.get("Name"),
                "exchange": row.get("exchange") or row.get("Exchange"),
                "lot_size": int(row.get("lotsize") or row.get("LotSize") or 1),
                "expiry": row.get("expiry") or row.get("Expiry"),
                "strike": float(row.get("strike") or row.get("Strike") or 0.0),
                "instrument_type": row.get("instrumenttype") or row.get("InstrumentType") or "EQ"
            }
            if instrument["token"] and instrument["symbol"]:
                instruments.append(instrument)
        return instruments

    @staticmethod
    def sample_quote_request(exchange: str = "NSE", symbol_tokens: List[str] = ["2885"], mode: str = "OHLC") -> Dict[str, Any]:
        """
        Request quotes (LTP, OHLC, or Full Quote).
        Modes: LTP, OHLC, FULL
        """
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/instruments/quote",
            "method": "POST",
            "headers": {
                "Content-Type": "application/json",
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "json": {
                "mode": mode,
                "exchangeTokens": {
                    exchange: symbol_tokens
                }
            },
            "description": "Fetches current market quotes for specified exchange tokens."
        }

    @staticmethod
    def sample_intraday_candles_request(exchange: str = "NSE", token: str = "2885", interval: str = "FIVE_MINUTE") -> Dict[str, Any]:
        """
        Fetches today's intraday candle bars.
        Exchange codes: 1=NSE, 2=NFO, 3=CDS, 4=BSE, 5=BFO
        """
        exch_code = EXCHANGE_CODE_MAP.get(exchange.upper(), 1)
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/instruments/intraday",
            "method": "POST",
            "headers": {
                "Content-Type": "application/json",
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "json": {
                "exchange": exch_code,
                "token": str(token),
                "interval": interval
            },
            "description": "Returns current session minute candles (e.g. ONE_MINUTE, FIVE_MINUTE, FIFTEEN_MINUTE)."
        }

    @staticmethod
    def sample_historical_candles_request(exchange: str = "NSE", token: str = "2885", interval: str = "ONE_DAY", from_date: str = "2026-12-01 09:15", to_date: str = "2026-12-16 15:30") -> Dict[str, Any]:
        """
        Fetches historical candles over a date range.
        Intervals: ONE_MINUTE, FIVE_MINUTE, FIFTEEN_MINUTE, ONE_HOUR, ONE_DAY
        """
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/instruments/historical",
            "method": "POST",
            "headers": {
                "Content-Type": "application/json",
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "json": {
                "exchange": exchange,
                "token": str(token),
                "interval": interval,
                "fromdate": from_date,
                "todate": to_date
            },
            "description": "Returns historical OHLCV candle records between fromdate and todate."
        }


# ---------------------------------------------------------------------------
# 5. MARKET MOVERS & GAINERS / LOSERS ENDPOINTS
# ---------------------------------------------------------------------------
class MStockMarketMoversReference:
    """
    Market Movers endpoint hosted on Mirae Asset Maps domain.
    """

    @staticmethod
    def sample_market_movers_request(exchange: str = "NSE", security_id_code: int = 8, direction: str = "G") -> Dict[str, Any]:
        """
        direction: 'G' for gainers, 'L' for losers.
        security_id_code: Index code (e.g. Nifty 50, Nifty Bank, etc.)
        """
        return {
            "url": f"{MSTOCK_MARKET_MOVERS_BASE_URL}/openapi/typea/losergainer",
            "method": "GET",
            "params": {
                "exchange": exchange,
                "securityIdCode": str(security_id_code),
                "direction": direction
            },
            "headers": {
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "description": "Returns provider-ranked market gainers and losers for indices."
        }


# ---------------------------------------------------------------------------
# 6. OPTION CHAIN & EXPIRIES ENDPOINTS
# ---------------------------------------------------------------------------
class MStockOptionChainReference:
    """
    Option chain master and option chain snapshot endpoints.
    """

    @staticmethod
    def sample_option_chain_master_request(exchange_code: int = 2) -> Dict[str, Any]:
        """exchange_code: 2 for NFO (derivatives)."""
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/getoptionchainmaster/{exchange_code}",
            "method": "GET",
            "headers": {
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "description": "Returns option expiry epochs and underlying contract mappings."
        }

    @staticmethod
    def sample_option_chain_request(exchange_code: int = 2, expiry_epoch: int = 1798588800, underlying_token: str = "2885") -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/GetOptionChain/{exchange_code}/{expiry_epoch}/{underlying_token}",
            "method": "GET",
            "headers": {
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "description": "Returns option chain strikes, calls, puts, and LTP data for a given expiry epoch and underlying token."
        }


# ---------------------------------------------------------------------------
# 7. ORDER MANAGEMENT & TRADING ENDPOINTS
# ---------------------------------------------------------------------------
class MStockOrderReference:
    """
    Order book, regular order placement, modification, and cancellation.
    NOTE: Requires live trading opt-in (`MSTOCK_LIVE_TRADING_ENABLED=true`).
    """

    @staticmethod
    def sample_get_orders_request() -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/orders",
            "method": "GET",
            "headers": {
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "description": "Retrieves the user's order book for the current trading day."
        }

    @staticmethod
    def sample_place_order_request() -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/orders/regular",
            "method": "POST",
            "headers": {
                "Content-Type": "application/json",
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "json": {
                "variety": "NORMAL",
                "tradingsymbol": "NIFTY30DEC26C25000",
                "symboltoken": "99926000",
                "transactiontype": "BUY",
                "exchange": "NFO",
                "ordertype": "LIMIT",
                "producttype": "INTRADAY",
                "duration": "DAY",
                "price": "100.0",
                "quantity": "65"
            },
            "description": "Places a regular limit or market order."
        }

    @staticmethod
    def sample_cancel_order_request(order_id: str = "20261216000001") -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/orders/regular/{order_id}",
            "method": "DELETE",
            "headers": {
                "Content-Type": "application/json",
                "apikey": "YOUR_API_KEY",
                "Authorization": "bearer YOUR_JWT_TOKEN"
            },
            "json": {
                "variety": "NORMAL",
                "orderid": order_id
            },
            "description": "Cancels a pending regular order by order ID."
        }


# ---------------------------------------------------------------------------
# 8. PORTFOLIO & ACCOUNT ENDPOINTS
# ---------------------------------------------------------------------------
class MStockPortfolioReference:
    """
    Positions, Holdings, and Fund Summary endpoints.
    """

    @staticmethod
    def sample_positions_request() -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/portfolio/positions",
            "method": "GET",
            "headers": {"apikey": "YOUR_API_KEY", "Authorization": "bearer YOUR_JWT_TOKEN"},
            "description": "Returns open net/day positions with unrealized P&L."
        }

    @staticmethod
    def sample_holdings_request() -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/portfolio/holdings",
            "method": "GET",
            "headers": {"apikey": "YOUR_API_KEY", "Authorization": "bearer YOUR_JWT_TOKEN"},
            "description": "Returns long-term equity holdings."
        }

    @staticmethod
    def sample_funds_request() -> Dict[str, Any]:
        return {
            "url": f"{MSTOCK_BASE_URL}/openapi/typeb/user/funds",
            "method": "GET",
            "headers": {"apikey": "YOUR_API_KEY", "Authorization": "bearer YOUR_JWT_TOKEN"},
            "description": "Returns account margin summary and cash balance."
        }


# ---------------------------------------------------------------------------
# 9. APPLICATION SERVER PROXY & API TESTING TAB MAPPINGS
# ---------------------------------------------------------------------------
"""
In the web application, the frontend calls safe server-side proxy endpoints located at `/api/mstock/...`:
1. POST `/api/mstock/data-downloader/request` -> Fetches quotes or candles securely.
2. GET  `/api/mstock/data-downloader/instruments?exchange=NSE&query=RELIANCE` -> Searches ScripMaster.
3. GET  `/api/mstock/market-movers?exchange=NSE&securityIdCode=8&direction=G` -> Market gainers/losers.
4. GET  `/api/mstock/option-chain/expiries?token=2885&symbol=RELIANCE-EQ` -> Expiry dates.
5. POST `/api/mstock/option-chain` -> Option chain snapshot.
6. GET  `/api/mstock/live-candles?symbol=RELIANCE` -> Intraday candles + ATM PE.
7. POST `/api/mstock/data-downloader/bulk-index` -> Bulk index constituent OHLC.
8. GET  `/api/mstock/lot-sizes` -> Lot size mapping.
"""


if __name__ == "__main__":
    print("MStock API Comprehensive Reference Loaded.")
    print("Example Login Request JSON:")
    auth_ref = MStockAuthReference("test_key", "test_user", "test_pass", "JBSWY3DPEHPK3PXP")
    print(json.dumps(auth_ref.sample_login_request(), indent=2))
    print("\nExample Quote Request JSON:")
    print(json.dumps(MStockMarketDataReference.sample_quote_request(), indent=2))
