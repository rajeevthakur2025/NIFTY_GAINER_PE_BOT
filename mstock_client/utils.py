"""
Utilities
=========

Common utility functions used across the SDK.
"""

import base64
import hmac
import hashlib
import time
import json
import urllib.parse
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional, Union
from pathlib import Path


def generate_totp(secret: str) -> str:
    """Generate 6-digit TOTP from base32 secret (RFC 6238).

    Args:
        secret: Base32-encoded TOTP secret.

    Returns:
        6-digit TOTP code as string.
    """
    # Pad secret to multiple of 8
    key = base64.b32decode(secret.upper() + "=" * ((8 - len(secret) % 8) % 8))
    time_step = int(time.time()) // 30
    time_bytes = time_step.to_bytes(8, byteorder="big")
    hmac_hash = hmac.new(key, time_bytes, hashlib.sha1).digest()
    offset = hmac_hash[-1] & 0x0F
    code = (
        ((hmac_hash[offset] & 0x7F) << 24)
        | ((hmac_hash[offset + 1] & 0xFF) << 16)
        | ((hmac_hash[offset + 2] & 0xFF) << 8)
        | (hmac_hash[offset + 3] & 0xFF)
    )
    return f"{code % 1000000:06d}"


def build_ws_url(api_key: str, access_token: str, base_url: str = "wss://ws.mstock.trade") -> str:
    """Build WebSocket URL with query parameters.

    Args:
        api_key: API key.
        access_token: JWT access token.
        base_url: WebSocket base URL.

    Returns:
        Complete WebSocket URL.
    """
    query = urllib.parse.urlencode({"API_KEY": api_key, "ACCESS_TOKEN": access_token})
    return f"{base_url}?{query}"


def build_subscription_payload(
    action: int,
    mode: int,
    exchange_type: int,
    token: str,
    correlation_id: str = "sub_001",
) -> dict:
    """Build WebSocket subscription payload.

    Args:
        action: 1 = subscribe, 0 = unsubscribe.
        mode: 1 = LTP, 2 = Quote, 3 = Snap Quote.
        exchange_type: Exchange type code (1=NSE, 2=NFO, etc.).
        token: Instrument token.
        correlation_id: Correlation ID for tracking.

    Returns:
        Subscription payload dict.
    """
    if action not in (0, 1):
        raise ValueError("action must be 0 (unsubscribe) or 1 (subscribe)")
    if mode not in (1, 2, 3):
        raise ValueError("mode must be 1, 2, or 3")

    token = str(token).strip()
    if not token:
        raise ValueError("token must not be empty")

    return {
        "correlationID": correlation_id,
        "action": action,
        "params": {
            "mode": mode,
            "tokenList": [{"exchangeType": exchange_type, "tokens": [token]}],
        },
    }


def parse_binary_packet(data: bytes) -> Optional[dict]:
    """Parse mStock binary WebSocket packet.

    Args:
        data: Raw binary packet.

    Returns:
        Parsed data dict or None if unsupported.
    """
    if len(data) not in (51, 123, 379):
        return None

    mode = data[0]
    exchange_type = data[1]

    if mode not in (1, 2, 3) or exchange_type not in (1, 2, 3, 4, 13):
        return None

    # Token (25 bytes, null-padded ASCII)
    token = data[2:27].decode("ascii", errors="ignore").replace("\0", "").strip()

    # Timestamp (8 bytes, little-endian, seconds since 1980-01-01)
    timestamp = int.from_bytes(data[35:43], "little")

    # Price (8 bytes, little-endian, price * 100)
    raw_price = int.from_bytes(data[43:51], "little")

    if not token or raw_price <= 0:
        return None

    # Convert timestamp
    event_time = None
    if timestamp:
        try:
            epoch = datetime(1980, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=timestamp)
            event_time = epoch.isoformat()
        except (OverflowError, ValueError):
            pass

    price = raw_price / 100
    result = {
        "type": "touchline",
        "token": token,
        "ltp": price,
        "timestamp": event_time,
    }

    # Depth data (379-byte frame)
    if len(data) == 379:
        bids, asks = [], []
        for i in range(10):
            offset = 147 + i * 20
            qty = int.from_bytes(data[offset + 2 : offset + 10], "little")
            depth_price = int.from_bytes(data[offset + 10 : offset + 18], "little") / 100
            orders = int.from_bytes(data[offset + 18 : offset + 20], "little", signed=True)
            if qty <= 0 or depth_price <= 0:
                continue
            level = {"price": depth_price, "qty": qty, "orders": orders}
            (bids if i < 5 else asks).append(level)
        result["bids"] = bids
        result["asks"] = asks
        if bids:
            result["bp"] = bids[0]["price"]
            result["bq"] = bids[0]["qty"]
        if asks:
            result["ap"] = asks[0]["price"]
            result["aq"] = asks[0]["qty"]

    return result


def mask_sensitive(value: str, show: int = 4) -> str:
    """Mask sensitive string for logging.

    Args:
        value: String to mask.
        show: Number of characters to show at start.

    Returns:
        Masked string.
    """
    if not value:
        return "<empty>"
    if len(value) <= show:
        return "****"
    return value[:show] + "****"


def parse_api_timestamp(value: Union[str, int, float, None]) -> Optional[datetime]:
    """Parse various timestamp formats from API.

    Args:
        value: Timestamp value (string, int, float, or None).

    Returns:
        Parsed datetime or None.
    """
    if value is None:
        return None

    if isinstance(value, (int, float)):
        # Assume milliseconds if > 1e12, else seconds
        if value > 1e12:
            return datetime.fromtimestamp(value / 1000, tz=timezone.utc)
        return datetime.fromtimestamp(value, tz=timezone.utc)

    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None

        # Unix timestamp (seconds or milliseconds)
        if value.isdigit():
            ts = int(value)
            if ts > 1e12:
                return datetime.fromtimestamp(ts / 1000, tz=timezone.utc)
            return datetime.fromtimestamp(ts, tz=timezone.utc)

        # ISO format
        for fmt in ("%Y-%m-%dT%H:%M:%S.%f%z", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d %H:%M:%S", "%d-%b-%Y %H:%M:%S"):
            try:
                return datetime.strptime(value, fmt)
            except ValueError:
                continue

    return None


def safe_float(value: Any, default: float = 0.0) -> float:
    """Safely convert value to float.

    Args:
        value: Value to convert.
        default: Default if conversion fails.

    Returns:
        Float value or default.
    """
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def safe_int(value: Any, default: int = 0) -> int:
    """Safely convert value to int.

    Args:
        value: Value to convert.
        default: Default if conversion fails.

    Returns:
        Int value or default.
    """
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def merge_dicts(*dicts: Dict) -> Dict:
    """Merge multiple dicts, later values override earlier.

    Args:
        *dicts: Dicts to merge.

    Returns:
        Merged dict.
    """
    result = {}
    for d in dicts:
        if d:
            result.update(d)
    return result


def load_json_file(path: Union[str, Path]) -> Any:
    """Load JSON from file.

    Args:
        path: File path.

    Returns:
        Parsed JSON data.
    """
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json_file(path: Union[str, Path], data: Any, indent: int = 2) -> None:
    """Save data as JSON to file.

    Args:
        path: File path.
        data: Data to save.
        indent: JSON indent level.
    """
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=indent, default=str)


def format_number(value: float, decimals: int = 2) -> str:
    """Format number with fixed decimals.

    Args:
        value: Number to format.
        decimals: Decimal places.

    Returns:
        Formatted string.
    """
    return f"{value:.{decimals}f}"


def calculate_pnl(buy_price: float, sell_price: float, quantity: int, is_buy: bool = True) -> float:
    """Calculate P&L for a trade.

    Args:
        buy_price: Buy price.
        sell_price: Sell price.
        quantity: Quantity.
        is_buy: True if buy trade, False if sell.

    Returns:
        P&L amount.
    """
    if is_buy:
        return (sell_price - buy_price) * quantity
    return (buy_price - sell_price) * quantity


def round_to_tick(price: float, tick_size: float) -> float:
    """Round price to nearest tick size.

    Args:
        price: Price to round.
        tick_size: Tick size.

    Returns:
        Rounded price.
    """
    if tick_size <= 0:
        return price
    return round(round(price / tick_size) * tick_size, 8)


def is_market_hours(dt: Optional[datetime] = None, timezone_str: str = "Asia/Kolkata") -> bool:
    """Check if given time is within NSE market hours (9:15-15:30 IST, Mon-Fri).

    Args:
        dt: Datetime to check (default: now).
        timezone_str: Timezone string.

    Returns:
        True if market is open.
    """
    if dt is None:
        dt = datetime.now()

    # Simple check - in production, use pytz/zoneinfo for proper TZ handling
    if dt.weekday() >= 5:  # Weekend
        return False

    market_open = dt.replace(hour=9, minute=15, second=0, microsecond=0)
    market_close = dt.replace(hour=15, minute=30, second=0, microsecond=0)

    return market_open <= dt <= market_close


def get_nifty_expiry_dates(ref_date: Optional[datetime] = None, count: int = 4) -> List[str]:
    """Calculate upcoming NIFTY weekly Thursday expiry dates.

    Args:
        ref_date: Reference date (default: today).
        count: Number of expiries to return.

    Returns:
        List of expiry dates in DD-Mon-YYYY format.
    """
    if ref_date is None:
        ref_date = datetime.now()

    # NIFTY weekly expiry is Thursday (weekday 3)
    days_ahead = (3 - ref_date.weekday()) % 7
    if days_ahead == 0 and ref_date.hour >= 15:
        days_ahead = 7

    first_expiry = ref_date + timedelta(days=days_ahead)
    expiries = []
    for i in range(count):
        expiry = first_expiry + timedelta(days=7 * i)
        expiries.append(expiry.strftime("%d-%b-%Y"))

    return expiries