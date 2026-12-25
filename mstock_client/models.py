"""
Data Models
===========

Type-safe dataclasses for all mStock API responses.
Uses Python dataclasses with full type hints.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional, List, Dict, Any
from enum import Enum


class ExchangeSegment(str, Enum):
    """Exchange segment codes."""
    NSE = "NSE"
    NFO = "NFO"
    BSE = "BSE"
    BFO = "BFO"
    CDS = "CDS"
    MCX = "MCX"


class InstrumentType(str, Enum):
    """Instrument types."""
    EQ = "EQ"           # Equity
    IDX = "IDX"         # Index
    FUTIDX = "FUTIDX"   # Index Future
    FUTSTK = "FUTSTK"   # Stock Future
    OPTIDX = "OPTIDX"   # Index Option
    OPTSTK = "OPTSTK"   # Stock Option
    FUTCOM = "FUTCOM"   # Commodity Future
    FUTCUR = "FUTCUR"   # Currency Future
    OPTCUR = "OPTCUR"   # Currency Option


class OrderType(str, Enum):
    """Order types."""
    MARKET = "MARKET"
    LIMIT = "LIMIT"
    SL = "SL"           # Stop Loss
    SLM = "SLM"         # Stop Loss Market


class TransactionType(str, Enum):
    """Transaction type."""
    BUY = "BUY"
    SELL = "SELL"


class ProductType(str, Enum):
    """Product type."""
    CNC = "CNC"         # Cash and Carry
    MIS = "MIS"         # Margin Intraday Square-off
    NRML = "NRML"       # Normal (for F&O)
    CO = "CO"           # Cover Order
    BO = "BO"           # Bracket Order


class OrderStatus(str, Enum):
    """Order status."""
    PENDING = "PENDING"
    OPEN = "OPEN"
    COMPLETE = "COMPLETE"
    REJECTED = "REJECTED"
    CANCELLED = "CANCELLED"
    PARTIAL = "PARTIAL"


class Variety(str, Enum):
    """Order variety."""
    REGULAR = "regular"
    CO = "co"
    BO = "bo"
    AMO = "amo"


class Duration(str, Enum):
    """Order duration."""
    DAY = "DAY"
    IOC = "IOC"         # Immediate or Cancel


@dataclass
class Quote:
    """Market quote data."""
    exchange: str
    trading_symbol: str
    symbol_token: str
    ltp: float
    open: Optional[float] = None
    high: Optional[float] = None
    low: Optional[float] = None
    close: Optional[float] = None
    volume: Optional[int] = None
    oi: Optional[int] = None
    oi_change: Optional[int] = None
    bid_price: Optional[float] = None
    bid_qty: Optional[int] = None
    ask_price: Optional[float] = None
    ask_qty: Optional[int] = None
    timestamp: Optional[datetime] = None

    @classmethod
    def from_api_response(cls, data: dict) -> "Quote":
        """Create Quote from API response."""
        return cls(
            exchange=data.get("exchange", ""),
            trading_symbol=data.get("tradingSymbol", ""),
            symbol_token=str(data.get("symbolToken", "")),
            ltp=float(data.get("ltp", 0)),
            open=float(data.get("open")) if data.get("open") else None,
            high=float(data.get("high")) if data.get("high") else None,
            low=float(data.get("low")) if data.get("low") else None,
            close=float(data.get("close")) if data.get("close") else None,
            volume=int(data.get("volume")) if data.get("volume") else None,
            oi=int(data.get("open_interest")) if data.get("open_interest") else None,
            oi_change=int(data.get("oi_change")) if data.get("oi_change") else None,
            bid_price=float(data.get("bid_price")) if data.get("bid_price") else None,
            bid_qty=int(data.get("bid_qty")) if data.get("bid_qty") else None,
            ask_price=float(data.get("ask_price")) if data.get("ask_price") else None,
            ask_qty=int(data.get("ask_qty")) if data.get("ask_qty") else None,
        )


@dataclass
class Candle:
    """OHLCV candle data."""
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: int


@dataclass
class Instrument:
    """Instrument master entry."""
    token: str
    symbol: str
    name: str
    expiry: str
    strike: str
    lot_size: str
    instrument_type: str
    exchange_segment: str
    tick_size: str

    @property
    def is_option(self) -> bool:
        return self.instrument_type in ("OPTIDX", "OPTSTK")

    @property
    def is_future(self) -> bool:
        return self.instrument_type in ("FUTIDX", "FUTSTK", "FUTCOM", "FUTCUR")

    @property
    def is_equity(self) -> bool:
        return self.instrument_type == "EQ"

    @property
    def is_index(self) -> bool:
        return self.instrument_type == "IDX"

    @classmethod
    def from_api_response(cls, data: dict) -> "Instrument":
        """Create Instrument from API response."""
        return cls(
            token=str(data.get("token", "")).strip(),
            symbol=str(data.get("symbol", "")).strip(),
            name=str(data.get("name", "")).strip(),
            expiry=str(data.get("expiry", "")).strip(),
            strike=str(data.get("strike", "")).strip(),
            lot_size=str(data.get("lotsize", "")).strip(),
            instrument_type=str(data.get("instrumenttype", "")).strip(),
            exchange_segment=str(data.get("exch_seg", "")).strip(),
            tick_size=str(data.get("tick_size", "")).strip(),
        )


@dataclass
class Order:
    """Order data."""
    order_id: str
    exchange: str
    trading_symbol: str
    symbol_token: str
    transaction_type: str
    order_type: str
    product_type: str
    variety: str
    quantity: int
    price: float
    trigger_price: float
    status: str
    filled_quantity: int = 0
    pending_quantity: int = 0
    average_price: float = 0.0
    order_timestamp: Optional[str] = None
    exchange_timestamp: Optional[str] = None
    message: Optional[str] = None

    @classmethod
    def from_api_response(cls, data: dict) -> "Order":
        return cls(
            order_id=str(data.get("orderid", "")),
            exchange=data.get("exchange", ""),
            trading_symbol=data.get("tradingsymbol", ""),
            symbol_token=str(data.get("symboltoken", "")),
            transaction_type=data.get("transactiontype", ""),
            order_type=data.get("ordertype", ""),
            product_type=data.get("producttype", ""),
            variety=data.get("variety", ""),
            quantity=int(data.get("quantity", 0)),
            price=float(data.get("price", 0)),
            trigger_price=float(data.get("triggerprice", 0)),
            status=data.get("status", ""),
            filled_quantity=int(data.get("filled_quantity", 0)),
            pending_quantity=int(data.get("pending_quantity", 0)),
            average_price=float(data.get("average_price", 0)),
            order_timestamp=data.get("order_timestamp"),
            exchange_timestamp=data.get("exchange_timestamp"),
            message=data.get("message"),
        )


@dataclass
class Position:
    """Position data."""
    symbol: str
    token: str
    exchange: str
    product_type: str
    quantity: int
    buy_quantity: int
    sell_quantity: int
    buy_price: float
    sell_price: float
    net_price: float
    ltp: float
    pnl: float
    m2m: float
    day_buy_qty: int = 0
    day_sell_qty: int = 0
    day_buy_price: float = 0.0
    day_sell_price: float = 0.0
    day_pnl: float = 0.0

    @classmethod
    def from_api_response(cls, data: dict) -> "Position":
        return cls(
            symbol=data.get("tradingsymbol", ""),
            token=str(data.get("symboltoken", "")),
            exchange=data.get("exchange", ""),
            product_type=data.get("producttype", ""),
            quantity=int(data.get("netqty", 0)),
            buy_quantity=int(data.get("buyqty", 0)),
            sell_quantity=int(data.get("sellqty", 0)),
            buy_price=float(data.get("buyprice", 0)),
            sell_price=float(data.get("sellprice", 0)),
            net_price=float(data.get("netprice", 0)),
            ltp=float(data.get("ltp", 0)),
            pnl=float(data.get("pnl", 0)),
            m2m=float(data.get("m2m", 0)),
            day_buy_qty=int(data.get("daybuyqty", 0)),
            day_sell_qty=int(data.get("daysellqty", 0)),
            day_buy_price=float(data.get("daybuyprice", 0)),
            day_sell_price=float(data.get("daysellprice", 0)),
            day_pnl=float(data.get("daypnl", 0)),
        )


@dataclass
class Holding:
    """Holding data."""
    symbol: str
    token: str
    exchange: str
    isin: str
    quantity: int
    available_qty: int
    avg_price: float
    ltp: float
    close_price: float
    pnl: float
    day_change: float
    day_change_pct: float

    @classmethod
    def from_api_response(cls, data: dict) -> "Holding":
        return cls(
            symbol=data.get("tradingsymbol", ""),
            token=str(data.get("symboltoken", "")),
            exchange=data.get("exchange", ""),
            isin=data.get("isin", ""),
            quantity=int(data.get("quantity", 0)),
            available_qty=int(data.get("availableqty", 0)),
            avg_price=float(data.get("averageprice", 0)),
            ltp=float(data.get("ltp", 0)),
            close_price=float(data.get("close", 0)),
            pnl=float(data.get("pnl", 0)),
            day_change=float(data.get("daychange", 0)),
            day_change_pct=float(data.get("daychangepct", 0)),
        )


@dataclass
class FundSummary:
    """Account fund summary."""
    equity: float
    commodity: float
    used_margin: float
    available_margin: float
    span_margin: Optional[float] = None
    exposure_margin: Optional[float] = None
    option_premium: Optional[float] = None
    payin: Optional[float] = None
    payout: Optional[float] = None

    @classmethod
    def from_api_response(cls, data: dict) -> "FundSummary":
        return cls(
            equity=float(data.get("equity", 0)),
            commodity=float(data.get("commodity", 0)),
            used_margin=float(data.get("used_margin", 0)),
            available_margin=float(data.get("available_margin", 0)),
            span_margin=float(data.get("span_margin")) if data.get("span_margin") else None,
            exposure_margin=float(data.get("exposure_margin")) if data.get("exposure_margin") else None,
            option_premium=float(data.get("option_premium")) if data.get("option_premium") else None,
            payin=float(data.get("payin")) if data.get("payin") else None,
            payout=float(data.get("payout")) if data.get("payout") else None,
        )


@dataclass
class Profile:
    """User profile."""
    client_id: str
    client_name: str
    email: str
    mobile: str
    broker: str
    exchanges: List[str]

    @classmethod
    def from_api_response(cls, data: dict) -> "Profile":
        return cls(
            client_id=data.get("client_id", ""),
            client_name=data.get("client_name", ""),
            email=data.get("email", ""),
            mobile=data.get("mobile", ""),
            broker=data.get("broker", ""),
            exchanges=data.get("exchanges", []),
        )


@dataclass
class OptionContract:
    """Option contract details."""
    symbol: str
    token: str
    expiry: str
    strike: float
    option_type: str  # CE or PE
    lot_size: int
    exchange: str

    @classmethod
    def from_instrument(cls, inst: Instrument) -> "OptionContract":
        return cls(
            symbol=inst.symbol,
            token=inst.token,
            expiry=inst.expiry,
            strike=float(inst.strike) if inst.strike else 0.0,
            option_type="CE" if "CE" in inst.name.upper() else "PE",
            lot_size=int(inst.lot_size) if inst.lot_size else 0,
            exchange=inst.exchange_segment,
        )


@dataclass
class OptionChain:
    """Option chain data for a symbol/expiry."""
    symbol: str
    expiry: str
    spot_price: float
    strikes: List[float]
    calls: Dict[float, Quote]  # strike -> quote
    puts: Dict[float, Quote]   # strike -> quote
    timestamp: datetime = field(default_factory=datetime.now)


@dataclass
class ExpiryDate:
    """Option expiry date."""
    date: str
    display: str
    is_weekly: bool
    is_monthly: bool


@dataclass
class GainerLoser:
    """Top gainer or loser data from the gainers/losers API."""
    exchange: str
    segment: str
    security_id: int
    ltp: float
    per_change: float
    change: float
    volume: int
    symbol_name: str
    symbol: str
    isin: str
    instrument: str
    series: str

    @classmethod
    def from_api_response(cls, data: dict) -> "GainerLoser":
        """Create GainerLoser from API response."""
        return cls(
            exchange=data.get("exchange", ""),
            segment=data.get("segment", ""),
            security_id=int(data.get("security_id", 0)),
            ltp=float(data.get("ltp", 0)),
            per_change=float(data.get("per_change", 0)),
            change=float(data.get("change", 0)),
            volume=int(data.get("volume", 0)),
            symbol_name=data.get("symbol_name", ""),
            symbol=data.get("symbol", ""),
            isin=data.get("isin", ""),
            instrument=data.get("instrument", ""),
            series=data.get("series", ""),
        )


@dataclass
class APIResponse:
    """Standardized API response wrapper."""
    status: bool
    message: Optional[str] = None
    error_code: Optional[str] = None
    data: Any = None
    raw_response: Optional[dict] = None

    @property
    def is_success(self) -> bool:
        return self.status is True

    @classmethod
    def from_json(cls, json_data: Any) -> "APIResponse":
        """Create a response from envelope-shaped or raw list JSON."""
        if isinstance(json_data, list):
            return cls(status=True, data=json_data, raw_response={"data": json_data})
        if not isinstance(json_data, dict):
            return cls(status=False, message="Unexpected API response shape", raw_response={"raw": json_data})
        return cls(
            status=json_data.get("status", False),
            message=json_data.get("message"),
            error_code=json_data.get("errorcode"),
            data=json_data.get("data"),
            raw_response=json_data,
        )