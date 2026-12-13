"""
MStock (Mirae Asset) Broker Adapter
API Docs: https://tradingapi.mstock.com/docs/v1/Introduction/
"""
from __future__ import annotations

import asyncio
import json
import time
from datetime import datetime, timedelta
from typing import Optional
import hashlib
import hmac
import base64

import aiohttp
import pyotp

from src.core import (
    Order,
    OrderSide,
    OrderType,
    OrderStatus,
    ProductType,
    Exchange,
    InstrumentType,
    Candle,
    Tick,
    OptionContract,
    Position,
    Trade,
    TopGainer,
    DataError,
    AuthenticationError,
    OrderError,
    InsufficientMarginError,
    ist_now,
)
from src.core.config import get_broker_config


class MStockAuth:
    """MStock authentication handler."""

    def __init__(self, api_key: str, user_id: str, password: str, totp_secret: str):
        self.api_key = api_key
        self.user_id = user_id
        self.password = password
        self.totp_secret = totp_secret
        self.jwt_token: Optional[str] = None
        self.token_expiry: Optional[datetime] = None
        self.base_url = "https://api.mstock.trade/openapi/typeb"

    def _get_totp(self) -> str:
        """Generate current TOTP."""
        return pyotp.TOTP(self.totp_secret).now()

    async def login(self, session: aiohttp.ClientSession) -> str:
        """Login and get JWT token."""
        url = f"{self.base_url}/auth/login"
        headers = {
            "X-Mirae-Version": "1",
            "X-PrivateKey": self.api_key,
            "Content-Type": "application/json",
        }
        payload = {
            "user_id": self.user_id,
            "password": self.password,
            "totp": self._get_totp(),
        }

        async with session.post(url, headers=headers, json=payload) as resp:
            data = await resp.json()
            if not data.get("status"):
                raise AuthenticationError(f"MStock login failed: {data.get('message')}")

            self.jwt_token = data["data"]["jwtToken"]
            # JWT typically valid for 24 hours
            self.token_expiry = datetime.now() + timedelta(hours=23)
            return self.jwt_token

    async def ensure_valid_token(self, session: aiohttp.ClientSession) -> str:
        """Get valid JWT token, refreshing if needed."""
        if not self.jwt_token or (self.token_expiry and datetime.now() >= self.token_expiry):
            return await self.login(session)
        return self.jwt_token

    def get_headers(self) -> dict:
        """Get headers with current JWT."""
        if not self.jwt_token:
            raise AuthenticationError("Not authenticated. Call login() first.")
        return {
            "Authorization": f"Bearer {self.jwt_token}",
            "X-Mirae-Version": "1",
            "X-PrivateKey": self.api_key,
            "Content-Type": "application/json",
        }


class MStockBroker:
    """
    MStock broker adapter for the Nifty Top Gainer PE Strategy.
    Supports: REST market data, order placement, position management.
    """

    # Exchange mapping: string -> numeric (for intraday endpoint)
    EXCHANGE_MAP = {
        "NSE": "1",
        "NFO": "2",
        "CDS": "3",
        "BSE": "4",
        "BFO": "5",
    }

    # Interval mapping
    INTERVAL_MAP = {
        "1minute": "ONE_MINUTE",
        "3minute": "THREE_MINUTE",
        "5minute": "FIVE_MINUTE",
        "10minute": "TEN_MINUTE",
        "15minute": "FIFTEEN_MINUTE",
        "30minute": "THIRTY_MINUTE",
        "1hour": "ONE_HOUR",
        "1day": "ONE_DAY",
    }

    # Index tokens (not in instrument master)
    INDEX_TOKENS = {
        "NIFTY 50": "26000",
        "NIFTY50": "26000",
        "BANKNIFTY": "26009",
        "FINNIFTY": "26037",
        "MIDCPNIFTY": "26074",
        "SENSEX": "1",
    }

    def __init__(self, paper_trading: bool = True):
        self.paper_trading = paper_trading
        self.config = get_broker_config()
        self.auth: Optional[MStockAuth] = None
        self.session: Optional[aiohttp.ClientSession] = None
        self._instruments_cache: dict[str, dict] = {}
        self._positions: dict[str, Position] = {}
        self._orders: dict[str, Order] = {}
        self._order_counter = 0

        if not paper_trading:
            self._init_auth()

    def _init_auth(self):
        """Initialize authentication with credentials."""
        api_key = self.config.api_key
        user_id = self.config.api_secret  # MStock uses user_id as "secret" field
        password = self.config.access_token  # MStock uses password as "access_token" field
        totp_secret = self.config.totp_secret if hasattr(self.config, 'totp_secret') else ""

        if not all([api_key, user_id, password, totp_secret]):
            raise ConfigurationError(
                "MStock requires: api_key, api_secret (user_id), access_token (password), totp_secret"
            )

        self.auth = MStockAuth(api_key, user_id, password, totp_secret)

    async def connect(self) -> None:
        """Establish connection and authenticate."""
        self.session = aiohttp.ClientSession()
        if not self.paper_trading and self.auth:
            await self.auth.ensure_valid_token(self.session)

    async def disconnect(self) -> None:
        """Close connection."""
        if self.session:
            await self.session.close()
        self.session = None

    @property
    def is_connected(self) -> bool:
        return self.session is not None and not self.session.closed

    # ==================== MARKET DATA ====================

    async def get_historical_candles(
        self,
        symbol: str,
        exchange: str,
        interval: str,
        from_date: datetime,
        to_date: datetime,
    ) -> list[Candle]:
        """Fetch historical candles."""
        if not self.session:
            raise DataError("Not connected")

        token = self._get_token(symbol, exchange)
        if not token:
            raise DataError(f"Unknown symbol: {symbol} on {exchange}")

        url = f"{self.auth.base_url}/instruments/historical"
        headers = self.auth.get_headers()
        payload = {
            "exchange": exchange,
            "symboltoken": token,
            "interval": self.INTERVAL_MAP.get(interval, "FIVE_MINUTE"),
            "fromdate": from_date.strftime("%Y-%m-%d %H:%M"),
            "todate": to_date.strftime("%Y-%m-%d %H:%M"),
        }

        async with self.session.post(url, headers=headers, json=payload) as resp:
            data = await resp.json()
            if not data.get("status"):
                raise DataError(f"Historical candles failed: {data.get('message')}")

            candles_data = data["data"]["candles"]
            return [
                Candle(
                    symbol=symbol,
                    timestamp=datetime.fromisoformat(c[0]),
                    open=float(c[1]),
                    high=float(c[2]),
                    low=float(c[3]),
                    close=float(c[4]),
                    volume=int(c[5]),
                    interval=interval,
                )
                for c in candles_data
            ]

    async def get_intraday_candles(
        self,
        symbol: str,
        exchange: str,
        interval: str,
    ) -> list[Candle]:
        """Fetch today's intraday candles."""
        if not self.session:
            raise DataError("Not connected")

        token = self._get_token(symbol, exchange)
        if not token:
            raise DataError(f"Unknown symbol: {symbol} on {exchange}")

        url = f"{self.auth.base_url}/instruments/intraday"
        headers = self.auth.get_headers()
        payload = {
            "exchange": self.EXCHANGE_MAP.get(exchange, "1"),
            "symboltoken": token,
            "interval": self.INTERVAL_MAP.get(interval, "FIVE_MINUTE"),
        }

        async with self.session.post(url, headers=headers, json=payload) as resp:
            data = await resp.json()
            if not data.get("status"):
                raise DataError(f"Intraday candles failed: {data.get('message')}")

            candles_data = data["data"]["candles"]
            return [
                Candle(
                    symbol=symbol,
                    timestamp=datetime.fromisoformat(c[0]),
                    open=float(c[1]),
                    high=float(c[2]),
                    low=float(c[3]),
                    close=float(c[4]),
                    volume=int(c[5]),
                    interval=interval,
                )
                for c in candles_data
            ]

    async def get_quotes(self, symbols: list[str]) -> dict[str, Tick]:
        """Get current quotes for symbols (via market quote API)."""
        # MStock quote API: POST /market/quote
        # For now, return empty - implement if needed
        return {}

    async def get_top_gainers(self, universe: list[str], limit: int = 1) -> list[TopGainer]:
        """Get top gainers from universe using previous close vs current open."""
        # Fetch previous day close and current day open for each symbol
        # This requires loading instrument master and comparing
        # For now, return mock - implement properly
        return []

    async def get_option_chain(self, underlying: str, expiry: datetime) -> list[OptionContract]:
        """Get option chain for underlying."""
        # MStock may not have direct option chain API
        # Would need to load instrument master and filter
        return []

    def _get_token(self, symbol: str, exchange: str) -> Optional[str]:
        """Get instrument token for symbol."""
        # Check index tokens first
        if symbol in self.INDEX_TOKENS:
            return self.INDEX_TOKENS[symbol]

        # Check instrument cache
        key = f"{exchange}:{symbol}"
        if key in self._instruments_cache:
            return self._instruments_cache[key].get("token")

        # Would need to load instrument master
        return None

    async def load_instrument_master(self) -> None:
        """Load and cache instrument master."""
        if not self.session or not self.auth:
            return

        url = f"{self.auth.base_url}/instruments/master"
        headers = self.auth.get_headers()

        async with self.session.post(url, headers=headers) as resp:
            data = await resp.json()
            if not data.get("status"):
                return

            # Parse CSV/JSON response and cache
            # Implementation depends on response format
            pass

    # ==================== ORDER MANAGEMENT ====================

    async def place_order(
        self,
        symbol: str,
        exchange: str,
        side: OrderSide,
        quantity: int,
        order_type: OrderType = OrderType.MARKET,
        price: float = 0,
        trigger_price: float = 0,
        product: ProductType = ProductType.MIS,
    ) -> Order:
        """Place an order."""
        if not self.session:
            raise OrderError("Not connected")

        if self.paper_trading:
            return await self._paper_place_order(
                symbol, exchange, side, quantity, order_type, price, trigger_price, product
            )

        # Live order placement
        # MStock order API endpoint
        # POST /orders/place
        raise NotImplementedError("Live MStock order placement not yet implemented")

    async def _paper_place_order(
        self,
        symbol: str,
        exchange: str,
        side: OrderSide,
        quantity: int,
        order_type: OrderType,
        price: float,
        trigger_price: float,
        product: ProductType,
    ) -> Order:
        """Simulate order placement for paper trading."""
        self._order_counter += 1
        order_id = f"MSTK{self._order_counter:06d}"

        order = Order(
            id=order_id,
            symbol=symbol,
            side=side,
            quantity=quantity,
            order_type=order_type,
            price=price,
            trigger_price=trigger_price,
            product=product,
            status=OrderStatus.OPEN,  # Always OPEN initially; paper_fill_order completes it
            filled_quantity=0,
            average_fill_price=0,
            placed_time=ist_now(),
        )

        self._orders[order_id] = order
        return order

    async def cancel_order(self, order_id: str) -> bool:
        """Cancel an order."""
        if order_id in self._orders:
            order = self._orders[order_id]
            if order.is_active:
                order.status = OrderStatus.CANCELLED
                order.updated_time = ist_now()
                return True
        return False

    async def get_order_status(self, order_id: str) -> Optional[Order]:
        """Get order status."""
        return self._orders.get(order_id)

    async def get_positions(self) -> list[Position]:
        """Get current positions."""
        if self.paper_trading:
            return list(self._positions.values())

        # Live positions API
        raise NotImplementedError("Live positions not yet implemented")

    async def get_holdings(self) -> list[Position]:
        """Get holdings (CNC)."""
        return []

    async def get_margins(self) -> dict:
        """Get available margins."""
        if self.paper_trading:
            return {
                "available": {"cash": 100000},
                "used": {"cash": 0},
            }

        raise NotImplementedError("Live margins not yet implemented")

    # ==================== PAPER TRADING HELPERS ====================

    def paper_fill_order(self, order_id: str, fill_price: float, fill_time: Optional[datetime] = None) -> Optional[Trade]:
        """Fill a paper order."""
        order = self._orders.get(order_id)
        if not order or not order.is_active:
            return None

        fill_time = fill_time or ist_now()
        order.status = OrderStatus.COMPLETE
        order.filled_quantity = order.quantity
        order.average_fill_price = fill_price
        order.updated_time = fill_time

        # Create trade record
        trade = Trade(
            id=order_id,
            symbol=order.symbol,
            side=order.side,
            quantity=order.quantity,
            entry_price=fill_price,
            exit_price=0,
            entry_time=fill_time,
            commission=20,
            strategy="NIFTY_TOP_GAINER_PE",
        )

        # Track position
        pos_key = f"{order.symbol}_{order.product.value}"
        if pos_key not in self._positions:
            self._positions[pos_key] = Position(
                symbol=order.symbol,
                quantity=0,
                average_price=0,
                product=order.product,
                side=order.side,
            )

        pos = self._positions[pos_key]
        if order.side == OrderSide.BUY:
            pos.quantity += order.quantity
        else:
            pos.quantity -= order.quantity
        pos.average_price = fill_price
        pos.entry_time = fill_time
        pos.order_id = order_id

        return trade

    def paper_close_position(self, symbol: str, exit_price: float, exit_time: Optional[datetime] = None) -> Optional[Trade]:
        """Close a paper position."""
        pos_key = f"{symbol}_MIS"
        pos = self._positions.get(pos_key)
        if not pos or pos.quantity == 0:
            return None

        exit_time = exit_time or ist_now()
        qty = abs(pos.quantity)
        side = OrderSide.SELL if pos.side == OrderSide.BUY else OrderSide.BUY

        # Calculate P&L
        if pos.side == OrderSide.BUY:
            pnl = (exit_price - pos.average_price) * qty - 40  # 20 entry + 20 exit
        else:
            pnl = (pos.average_price - exit_price) * qty - 40

        trade = Trade(
            id=f"CLS{int(time.time() * 1000)}",
            symbol=symbol,
            side=pos.side,
            quantity=qty,
            entry_price=pos.average_price,
            exit_price=exit_price,
            entry_time=pos.entry_time or exit_time,
            exit_time=exit_time,
            pnl=pnl,
            pnl_pct=(pnl / (pos.average_price * qty)) * 100 if pos.average_price > 0 else 0,
            commission=40,
            strategy="NIFTY_TOP_GAINER_PE",
        )

        # Clear position
        pos.quantity = 0
        pos.average_price = 0

        return trade


# Factory function
def create_mstock_broker(paper_trading: bool = True) -> MStockBroker:
    """Create MStock broker instance."""
    return MStockBroker(paper_trading=paper_trading)


