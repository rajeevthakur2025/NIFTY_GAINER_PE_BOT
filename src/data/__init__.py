"""
Data module - Market data providers, historical data, candle aggregation
"""
from .base import DataProvider, MarketDataProvider, HistoricalDataProvider
from .candle_aggregator import CandleAggregator

__all__ = [
    "DataProvider",
    "MarketDataProvider",
    "HistoricalDataProvider",
    "CandleAggregator",
]


