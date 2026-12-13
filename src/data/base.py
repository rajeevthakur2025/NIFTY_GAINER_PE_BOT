"""
Base classes for data providers.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from typing import AsyncIterator, Optional
import pandas as pd

from src.core import Candle, Tick, TopGainer, OptionContract
from core.exceptions import DataError, DataUnavailableError


class DataProvider(ABC):
    """Base data provider interface."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Provider name."""
        pass

    @abstractmethod
    async def connect(self) -> None:
        """Establish connection."""
        pass

    @abstractmethod
    async def disconnect(self) -> None:
        """Close connection."""
        pass

    @property
    @abstractmethod
    def is_connected(self) -> bool:
        """Check if connected."""
        pass


class MarketDataProvider(DataProvider):
    """Real-time market data provider interface."""

    @abstractmethod
    async def subscribe(self, symbols: list[str]) -> None:
        """Subscribe to real-time updates for symbols."""
        pass

    @abstractmethod
    async def unsubscribe(self, symbols: list[str]) -> None:
        """Unsubscribe from symbols."""
        pass

    @abstractmethod
    async def get_quotes(self, symbols: list[str]) -> dict[str, Tick]:
        """Get current quotes for symbols (REST fallback)."""
        pass

    @abstractmethod
    def get_tick_stream(self) -> AsyncIterator[Tick]:
        """Get async stream of ticks."""
        pass

    @abstractmethod
    async def get_top_gainers(self, universe: list[str], limit: int = 1) -> list[TopGainer]:
        """Get top gainers from universe."""
        pass

    @abstractmethod
    async def get_option_chain(self, underlying: str, expiry: datetime) -> list[OptionContract]:
        """Get option chain for underlying."""
        pass


class HistoricalDataProvider(DataProvider):
    """Historical data provider interface."""

    @abstractmethod
    async def get_candles(
        self,
        symbol: str,
        interval: str,
        from_date: datetime,
        to_date: datetime,
    ) -> list[Candle]:
        """Get historical candles."""
        pass

    @abstractmethod
    async def get_daily_ohlc(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        """Get daily OHLC for multiple symbols."""
        pass


# Adapter protocol for converting provider-specific data to core models
class DataAdapter(ABC):
    """Adapter to convert provider-specific data to core models."""

    @abstractmethod
    def to_candle(self, raw_data: dict) -> Candle:
        pass

    @abstractmethod
    def to_tick(self, raw_data: dict) -> Tick:
        pass

    @abstractmethod
    def to_option_contract(self, raw_data: dict) -> OptionContract:
        pass

    @abstractmethod
    def to_top_gainer(self, raw_data: dict) -> TopGainer:
        pass


