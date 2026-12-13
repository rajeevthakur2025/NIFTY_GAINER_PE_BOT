"""
Core data models for the strategy.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, time
from decimal import Decimal
from enum import Enum
from typing import Optional
import uuid


class OrderSide(str, Enum):
    BUY = "BUY"
    SELL = "SELL"


class OrderType(str, Enum):
    MARKET = "MARKET"
    LIMIT = "LIMIT"
    SL = "SL"  # Stop Loss
    SL_M = "SL-M"  # Stop Loss Market


class OrderStatus(str, Enum):
    PENDING = "PENDING"
    OPEN = "OPEN"
    COMPLETE = "COMPLETE"
    REJECTED = "REJECTED"
    CANCELLED = "CANCELLED"
    PARTIAL = "PARTIAL"


class ProductType(str, Enum):
    NRML = "NRML"  # Normal (overnight)
    MIS = "MIS"    # Intraday
    CNC = "CNC"    # Cash and Carry


class Exchange(str, Enum):
    NSE = "NSE"
    BSE = "BSE"
    NFO = "NFO"  # NSE Futures & Options


class InstrumentType(str, Enum):
    EQ = "EQ"      # Equity
    FUT = "FUT"    # Future
    CE = "CE"      # Call Option
    PE = "PE"      # Put Option


class StrategyState(str, Enum):
    """Strategy lifecycle states"""
    INITIALIZING = "INITIALIZING"
    WAITING_FOR_MARKET_OPEN = "WAITING_FOR_MARKET_OPEN"
    FETCHING_TOP_GAINER = "FETCHING_TOP_GAINER"
    MONITORING_FIRST_CANDLE = "MONITORING_FIRST_CANDLE"
    WAITING_FOR_BREAK = "WAITING_FOR_BREAK"
    PLACING_ENTRY_ORDER = "PLACING_ENTRY_ORDER"
    IN_POSITION = "IN_POSITION"
    MONITORING_EXIT = "MONITORING_EXIT"
    PLACING_EXIT_ORDER = "PLACING_EXIT_ORDER"
    COMPLETED = "COMPLETED"
    ERROR = "ERROR"
    STOPPED = "STOPPED"


@dataclass
class Candle:
    """OHLCV candle data"""
    symbol: str
    timestamp: datetime
    open: float
    high: float
    low: float
    close: float
    volume: int = 0
    interval: str = "1minute"

    @property
    def is_bullish(self) -> bool:
        return self.close > self.open

    @property
    def is_bearish(self) -> bool:
        return self.close < self.open

    @property
    def body_size(self) -> float:
        return abs(self.close - self.open)

    @property
    def upper_wick(self) -> float:
        return self.high - max(self.open, self.close)

    @property
    def lower_wick(self) -> float:
        return min(self.open, self.close) - self.low


@dataclass
class Tick:
    """Real-time tick data"""
    symbol: str
    timestamp: datetime
    last_price: float
    volume: int = 0
    oi: int = 0  # Open Interest (for options)
    bid: float = 0
    ask: float = 0
    bid_qty: int = 0
    ask_qty: int = 0


@dataclass
class OptionContract:
    """Option contract details"""
    symbol: str           # e.g., "RELIANCE24JAN35000PE"
    underlying: str       # e.g., "RELIANCE"
    expiry: datetime
    strike: float
    option_type: InstrumentType  # CE or PE
    lot_size: int
    exchange: Exchange = Exchange.NFO
    token: int = 0        # Broker-specific instrument token


@dataclass
class Position:
    """Current position"""
    symbol: str
    quantity: int
    average_price: float
    product: ProductType = ProductType.MIS
    side: OrderSide = OrderSide.BUY
    entry_time: Optional[datetime] = None
    order_id: str = ""
    unrealized_pnl: float = 0
    realized_pnl: float = 0

    @property
    def market_value(self) -> float:
        return abs(self.quantity) * self.average_price

    @property
    def is_long(self) -> bool:
        return self.side == OrderSide.BUY


@dataclass
class Order:
    """Order representation"""
    id: str = field(default_factory=lambda: str(uuid.uuid4())[:8])
    symbol: str = ""
    side: OrderSide = OrderSide.BUY
    quantity: int = 0
    order_type: OrderType = OrderType.MARKET
    price: float = 0.0  # For LIMIT/SL orders
    trigger_price: float = 0.0  # For SL orders
    product: ProductType = ProductType.MIS
    status: OrderStatus = OrderStatus.PENDING
    filled_quantity: int = 0
    average_fill_price: float = 0.0
    placed_time: Optional[datetime] = None
    updated_time: Optional[datetime] = None
    exchange_order_id: str = ""
    tag: str = ""  # Strategy identifier

    @property
    def is_complete(self) -> bool:
        return self.status in (OrderStatus.COMPLETE, OrderStatus.REJECTED, OrderStatus.CANCELLED)

    @property
    def is_active(self) -> bool:
        return self.status in (OrderStatus.PENDING, OrderStatus.OPEN, OrderStatus.PARTIAL)

    @property
    def pending_quantity(self) -> int:
        return self.quantity - self.filled_quantity


@dataclass
class Trade:
    """Completed trade record"""
    id: str = field(default_factory=lambda: str(uuid.uuid4())[:8])
    symbol: str = ""
    side: OrderSide = OrderSide.BUY
    quantity: int = 0
    entry_price: float = 0.0
    exit_price: float = 0.0
    entry_time: Optional[datetime] = None
    exit_time: Optional[datetime] = None
    pnl: float = 0.0
    pnl_pct: float = 0.0
    commission: float = 0.0
    slippage: float = 0.0
    strategy: str = ""
    notes: str = ""

    @property
    def duration_minutes(self) -> float:
        if self.entry_time and self.exit_time:
            return (self.exit_time - self.entry_time).total_seconds() / 60
        return 0


@dataclass
class TopGainer:
    """Top gainer data"""
    symbol: str
    previous_close: float
    current_price: float
    change_pct: float
    volume: int = 0
    timestamp: Optional[datetime] = None


@dataclass
class StrategyContext:
    """Runtime context for the strategy"""
    state: StrategyState = StrategyState.INITIALIZING
    selected_symbol: str = ""
    first_candle: Optional[Candle] = None
    current_candle: Optional[Candle] = None
    entry_order: Optional[Order] = None
    exit_order: Optional[Order] = None
    position: Optional[Position] = None
    entry_time: Optional[datetime] = None
    exit_time: Optional[datetime] = None
    trade: Optional[Trade] = None
    error_message: str = ""
    daily_pnl: float = 0
    trades_today: int = 0


