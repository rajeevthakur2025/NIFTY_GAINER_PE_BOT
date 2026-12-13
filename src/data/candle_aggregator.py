"""
Candle aggregator - Converts tick stream to OHLCV candles.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Callable, Optional
import asyncio

from src.core import Tick, Candle


@dataclass
class CandleBuilder:
    """Builds a single candle from ticks."""
    symbol: str
    interval_seconds: int
    start_time: datetime
    open: float = 0.0
    high: float = 0.0
    low: float = 0.0
    close: float = 0.0
    volume: int = 0
    tick_count: int = 0

    def add_tick(self, tick: Tick) -> None:
        """Add tick to candle."""
        if self.tick_count == 0:
            self.open = tick.last_price
            self.high = tick.last_price
            self.low = tick.last_price
        else:
            self.high = max(self.high, tick.last_price)
            self.low = min(self.low, tick.last_price)

        self.close = tick.last_price
        self.volume += tick.volume
        self.tick_count += 1

    def is_complete(self, current_time: datetime) -> bool:
        """Check if candle period has elapsed."""
        elapsed = (current_time - self.start_time).total_seconds()
        return elapsed >= self.interval_seconds

    def build(self) -> Candle:
        """Build final candle."""
        return Candle(
            symbol=self.symbol,
            timestamp=self.start_time,
            open=self.open,
            high=self.high,
            low=self.low,
            close=self.close,
            volume=self.volume,
            interval=f"{self.interval_seconds // 60}minute" if self.interval_seconds >= 60 else f"{self.interval_seconds}second",
        )


class CandleAggregator:
    """
    Aggregates ticks into time-based candles.
    Supports multiple symbols and intervals.
    """

    def __init__(
        self,
        interval_seconds: int = 60,
        on_candle_complete: Optional[Callable[[Candle], None]] = None,
    ):
        self.interval_seconds = interval_seconds
        self.on_candle_complete = on_candle_complete
        self._builders: dict[str, CandleBuilder] = {}
        self._completed_candles: dict[str, list[Candle]] = defaultdict(list)
        self._lock = asyncio.Lock()

    def _get_interval_start(self, timestamp: datetime) -> datetime:
        """Get the interval start time for a timestamp."""
        epoch = timestamp.timestamp()
        interval_start = int(epoch // self.interval_seconds) * self.interval_seconds
        return datetime.fromtimestamp(interval_start)

    async def add_tick(self, tick: Tick) -> Optional[Candle]:
        """Add tick and return completed candle if any."""
        async with self._lock:
            interval_start = self._get_interval_start(tick.timestamp)
            key = f"{tick.symbol}_{interval_start.timestamp()}"

            # Get or create builder
            if key not in self._builders:
                self._builders[key] = CandleBuilder(
                    symbol=tick.symbol,
                    interval_seconds=self.interval_seconds,
                    start_time=interval_start,
                )

            builder = self._builders[key]
            builder.add_tick(tick)

            # Check for completed candles (for this symbol)
            completed = []
            current_time = tick.timestamp

            # Check all builders for this symbol
            keys_to_remove = []
            for k, b in self._builders.items():
                if b.symbol == tick.symbol and b.is_complete(current_time):
                    candle = b.build()
                    completed.append(candle)
                    keys_to_remove.append(k)

            # Remove completed builders
            for k in keys_to_remove:
                del self._builders[k]

            # Store completed candles
            for candle in completed:
                self._completed_candles[candle.symbol].append(candle)
                if self.on_candle_complete:
                    try:
                        self.on_candle_complete(candle)
                    except Exception as e:
                        # Don't let callback errors break aggregation
                        pass

            # Return the most recent completed candle for this symbol
            return completed[-1] if completed else None

    def get_current_candle(self, symbol: str) -> Optional[Candle]:
        """Get the currently building candle for symbol."""
        current_interval = self._get_interval_start(datetime.now())
        key = f"{symbol}_{current_interval.timestamp()}"
        builder = self._builders.get(key)
        if builder and builder.tick_count > 0:
            return builder.build()
        return None

    def get_last_completed_candle(self, symbol: str) -> Optional[Candle]:
        """Get the last completed candle for symbol."""
        candles = self._completed_candles.get(symbol, [])
        return candles[-1] if candles else None

    def get_candles(self, symbol: str, count: int = 100) -> list[Candle]:
        """Get recent completed candles for symbol."""
        candles = self._completed_candles.get(symbol, [])
        return candles[-count:]

    def clear_history(self, symbol: Optional[str] = None) -> None:
        """Clear candle history."""
        if symbol:
            self._completed_candles.pop(symbol, None)
        else:
            self._completed_candles.clear()


class MultiIntervalAggregator:
    """Manages multiple interval aggregators for the same symbols."""

    def __init__(self, intervals: list[int] = None):
        self.intervals = intervals or [60, 300]  # 1min, 5min default
        self.aggregators: dict[int, CandleAggregator] = {
            interval: CandleAggregator(interval) for interval in self.intervals
        }

    async def add_tick(self, tick: Tick) -> dict[int, Optional[Candle]]:
        """Add tick to all aggregators."""
        results = {}
        for interval, agg in self.aggregators.items():
            results[interval] = await agg.add_tick(tick)
        return results

    def get_aggregator(self, interval_seconds: int) -> Optional[CandleAggregator]:
        """Get aggregator for specific interval."""
        return self.aggregators.get(interval_seconds)


