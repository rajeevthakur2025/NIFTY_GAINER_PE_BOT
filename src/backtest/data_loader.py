"""
Historical data loader for backtesting.
Loads data from CSV, Yahoo Finance, or broker APIs.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional
import pandas as pd
import yfinance as yf

from src.core import (
    Candle,
    TopGainer,
    ist_now,
    get_current_expiry,
    market_open_today,
    DataError,
    DataUnavailableError,
)


class HistoricalDataLoader(ABC):
    """Abstract base for historical data loading."""

    @abstractmethod
    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Load equity OHLCV candles."""
        pass

    @abstractmethod
    async def load_option_candles(
        self,
        symbol: str,  # e.g., RELIANCE24JAN35000PE
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Load option OHLCV candles."""
        pass

    @abstractmethod
    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        """Get daily OHLC for universe on a specific date."""
        pass

    @abstractmethod
    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ) -> Optional[TopGainer]:
        """Get top gainer for a specific date."""
        pass


class CSVDataLoader(HistoricalDataLoader):
    """Load data from local CSV files."""

    def __init__(self, data_dir: str = "data/historical"):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)

    def _get_equity_path(self, symbol: str, interval: str) -> Path:
        return self.data_dir / "equity" / interval / f"{symbol}.csv"

    def _get_option_path(self, symbol: str, interval: str) -> Path:
        return self.data_dir / "options" / interval / f"{symbol}.csv"

    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        path = self._get_equity_path(symbol, interval)
        if not path.exists():
            raise DataUnavailableError(f"No data file: {path}")

        df = pd.read_csv(path)
        df["timestamp"] = pd.to_datetime(df["timestamp"])
        df = df[(df["timestamp"] >= start) & (df["timestamp"] <= end)]

        return [
            Candle(
                symbol=symbol,
                timestamp=row["timestamp"],
                open=row["open"],
                high=row["high"],
                low=row["low"],
                close=row["close"],
                volume=int(row["volume"]),
                interval=interval,
            )
            for _, row in df.iterrows()
        ]

    async def load_option_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        path = self._get_option_path(symbol, interval)
        if not path.exists():
            raise DataUnavailableError(f"No data file: {path}")

        df = pd.read_csv(path)
        df["timestamp"] = pd.to_datetime(df["timestamp"])
        df = df[(df["timestamp"] >= start) & (df["timestamp"] <= end)]

        return [
            Candle(
                symbol=symbol,
                timestamp=row["timestamp"],
                open=row["open"],
                high=row["high"],
                low=row["low"],
                close=row["close"],
                volume=int(row["volume"]),
                interval=interval,
            )
            for _, row in df.iterrows()
        ]

    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        """Get daily OHLC from 1-day CSV files."""
        result = {}
        for symbol in symbols:
            path = self.data_dir / "equity" / "1day" / f"{symbol}.csv"
            if path.exists():
                df = pd.read_csv(path)
                df["timestamp"] = pd.to_datetime(df["timestamp"])
                day_data = df[df["timestamp"].dt.date == date.date()]
                if not day_data.empty:
                    row = day_data.iloc[0]
                    result[symbol] = {
                        "open": row["open"],
                        "high": row["high"],
                        "low": row["low"],
                        "close": row["close"],
                        "volume": int(row["volume"]),
                    }
        return result

    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ) -> Optional[TopGainer]:
        snapshots = await self.get_daily_snapshots(universe, date - timedelta(days=1))
        if not snapshots:
            return None

        # Get previous close for each
        prev_closes = {s: d["close"] for s, d in snapshots.items()}

        # Get current day opens
        current_snapshots = await self.get_daily_snapshots(universe, date)

        best_gainer = None
        best_pct = -float("inf")

        for symbol in universe:
            if symbol in prev_closes and symbol in current_snapshots:
                prev_close = prev_closes[symbol]
                current_open = current_snapshots[symbol]["open"]
                change_pct = ((current_open - prev_close) / prev_close) * 100

                if change_pct > best_pct:
                    best_pct = change_pct
                    best_gainer = TopGainer(
                        symbol=symbol,
                        previous_close=prev_close,
                        current_price=current_open,
                        change_pct=change_pct,
                        volume=current_snapshots[symbol]["volume"],
                        timestamp=date,
                    )

        return best_gainer


class YahooDataLoader(HistoricalDataLoader):
    """Load data from Yahoo Finance."""

    def __init__(self):
        self._cache: dict[str, pd.DataFrame] = {}

    def _get_yahoo_symbol(self, symbol: str) -> str:
        """Convert NSE symbol to Yahoo format."""
        return f"{symbol}.NS"

    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        yahoo_symbol = self._get_yahoo_symbol(symbol)

        # Map interval
        yf_interval = self._map_interval(interval)

        try:
            ticker = yf.Ticker(yahoo_symbol)
            df = ticker.history(
                start=start.strftime("%Y-%m-%d"),
                end=(end + timedelta(days=1)).strftime("%Y-%m-%d"),
                interval=yf_interval,
                auto_adjust=False,
            )

            if df.empty:
                raise DataUnavailableError(f"No data for {symbol}")

            df = df.reset_index()
            df.columns = [c.lower() for c in df.columns]

            # Ensure timestamp is timezone-aware
            if "datetime" in df.columns:
                df["timestamp"] = pd.to_datetime(df["datetime"])
            elif "date" in df.columns:
                df["timestamp"] = pd.to_datetime(df["date"])
            else:
                df["timestamp"] = pd.to_datetime(df.index)

            # Filter to market hours (9:15-15:30 IST)
            df = df[
                (df["timestamp"].dt.time >= pd.Timestamp("09:15").time()) &
                (df["timestamp"].dt.time <= pd.Timestamp("15:30").time())
            ]

            return [
                Candle(
                    symbol=symbol,
                    timestamp=row["timestamp"],
                    open=row["open"],
                    high=row["high"],
                    low=row["low"],
                    close=row["close"],
                    volume=int(row["volume"]),
                    interval=interval,
                )
                for _, row in df.iterrows()
            ]

        except Exception as e:
            raise DataError(f"Yahoo Finance error for {symbol}: {e}")

    async def load_option_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        # Yahoo doesn't reliably provide Indian option data
        raise DataUnavailableError("Yahoo Finance doesn't support Indian options")

    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        result = {}
        for symbol in symbols:
            try:
                candles = await self.load_equity_candles(symbol, "1day", date, date)
                if candles:
                    c = candles[0]
                    result[symbol] = {
                        "open": c.open,
                        "high": c.high,
                        "low": c.low,
                        "close": c.close,
                        "volume": c.volume,
                    }
            except Exception:
                continue
        return result

    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ) -> Optional[TopGainer]:
        # Need previous day close and current day open
        prev_date = date - timedelta(days=1)
        # Skip weekends
        while prev_date.weekday() >= 5:
            prev_date -= timedelta(days=1)

        prev_snapshots = await self.get_daily_snapshots(universe, prev_date)
        curr_snapshots = await self.get_daily_snapshots(universe, date)

        best_gainer = None
        best_pct = -float("inf")

        for symbol in universe:
            if symbol in prev_snapshots and symbol in curr_snapshots:
                prev_close = prev_snapshots[symbol]["close"]
                curr_open = curr_snapshots[symbol]["open"]
                change_pct = ((curr_open - prev_close) / prev_close) * 100

                if change_pct > best_pct:
                    best_pct = change_pct
                    best_gainer = TopGainer(
                        symbol=symbol,
                        previous_close=prev_close,
                        current_price=curr_open,
                        change_pct=change_pct,
                        volume=curr_snapshots[symbol]["volume"],
                        timestamp=date,
                    )

        return best_gainer

    def _map_interval(self, interval: str) -> str:
        """Map internal interval to yfinance interval."""
        mapping = {
            "1minute": "1m",
            "5minute": "5m",
            "15minute": "15m",
            "30minute": "30m",
            "1hour": "1h",
            "1day": "1d",
        }
        return mapping.get(interval, "1m")


class MockDataLoader(HistoricalDataLoader):
    """Generate mock data for testing."""

    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        import random
        candles = []
        current = start
        base_price = 1000 + hash(symbol) % 5000

        while current <= end:
            if current.weekday() >= 5:  # Skip weekends
                current += timedelta(days=1)
                continue

            # Market hours: 9:15 to 15:30
            market_open = current.replace(hour=9, minute=15, second=0, microsecond=0)
            market_close = current.replace(hour=15, minute=30, second=0, microsecond=0)

            if interval == "1minute":
                delta = timedelta(minutes=1)
            elif interval == "5minute":
                delta = timedelta(minutes=5)
            else:
                delta = timedelta(minutes=1)

            tick_time = market_open
            while tick_time <= market_close:
                # Random walk
                change_pct = random.uniform(-0.005, 0.005)
                base_price *= (1 + change_pct)

                open_price = base_price
                high_price = base_price * (1 + random.uniform(0, 0.003))
                low_price = base_price * (1 - random.uniform(0, 0.003))
                close_price = base_price * (1 + random.uniform(-0.002, 0.002))
                volume = random.randint(1000, 100000)

                candles.append(Candle(
                    symbol=symbol,
                    timestamp=tick_time,
                    open=open_price,
                    high=high_price,
                    low=low_price,
                    close=close_price,
                    volume=volume,
                    interval=interval,
                ))
                tick_time += delta

            current += timedelta(days=1)

        return candles

    async def load_option_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        # Generate mock option data based on underlying
        import random
        candles = []
        current = start
        base_price = 100 + hash(symbol) % 200

        while current <= end:
            if current.weekday() >= 5:
                current += timedelta(days=1)
                continue

            market_open = current.replace(hour=9, minute=15, second=0, microsecond=0)
            market_close = current.replace(hour=15, minute=30, second=0, microsecond=0)

            if interval == "1minute":
                delta = timedelta(minutes=1)
            else:
                delta = timedelta(minutes=5)

            tick_time = market_open
            while tick_time <= market_close:
                change_pct = random.uniform(-0.02, 0.02)
                base_price = max(1, base_price * (1 + change_pct))

                open_price = base_price
                high_price = base_price * (1 + random.uniform(0, 0.01))
                low_price = base_price * (1 - random.uniform(0, 0.01))
                close_price = base_price * (1 + random.uniform(-0.005, 0.005))
                volume = random.randint(100, 50000)

                candles.append(Candle(
                    symbol=symbol,
                    timestamp=tick_time,
                    open=open_price,
                    high=high_price,
                    low=low_price,
                    close=close_price,
                    volume=volume,
                    interval=interval,
                ))
                tick_time += delta

            current += timedelta(days=1)

        return candles

    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        import random
        result = {}
        for symbol in symbols:
            base = 1000 + hash(symbol) % 5000
            open_price = base * random.uniform(0.98, 1.02)
            close_price = open_price * random.uniform(0.97, 1.03)
            high_price = max(open_price, close_price) * random.uniform(1.0, 1.02)
            low_price = min(open_price, close_price) * random.uniform(0.98, 1.0)

            result[symbol] = {
                "open": open_price,
                "high": high_price,
                "low": low_price,
                "close": close_price,
                "volume": random.randint(100000, 10000000),
            }
        return result

    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ) -> Optional[TopGainer]:
        import random
        snapshots = await self.get_daily_snapshots(universe, date)

        best_gainer = None
        best_pct = -float("inf")

        for symbol, data in snapshots.items():
            prev_close = data["close"] * random.uniform(0.95, 1.05)
            curr_open = data["open"]
            change_pct = ((curr_open - prev_close) / prev_close) * 100

            if change_pct > best_pct:
                best_pct = change_pct
                best_gainer = TopGainer(
                    symbol=symbol,
                    previous_close=prev_close,
                    current_price=curr_open,
                    change_pct=change_pct,
                    volume=data["volume"],
                    timestamp=date,
                )

        return best_gainer


def create_data_loader(source: str, **kwargs) -> HistoricalDataLoader:
    """Factory to create data loader."""
    loaders = {
        "CSV": CSVDataLoader,
        "YAHOO": YahooDataLoader,
        "MOCK": MockDataLoader,
        "MSTOCK": "src.backtest.mstock_loader.MStockDataLoader",  # lazy import
    }
    loader_class = loaders.get(source.upper())
    if not loader_class:
        raise ValueError(f"Unknown data source: {source}")

    # Handle lazy import for MSTOCK
    if loader_class == "src.backtest.mstock_loader.MStockDataLoader":
        from .mstock_loader import MStockDataLoader
        return MStockDataLoader(**kwargs)

    return loader_class(**kwargs)


