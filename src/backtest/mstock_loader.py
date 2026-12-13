"""
MStock Historical Data Loader for backtesting.
Uses the MStock Type-B API to fetch real historical data.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Optional
import pandas as pd
import pyotp

from src.core import (
    Candle,
    TopGainer,
    DataError,
    DataUnavailableError,
    ist_now,
)
from src.core.config import get_config
from .data_loader import HistoricalDataLoader
from .synthetic_options import SyntheticOptionDataLoader


class MStockDataLoader(HistoricalDataLoader):
    """Load data from MStock Type-B API with synthetic option generation."""

    def __init__(self):
        self._fetcher = None
        self._credentials = None
        self._instrument_cache = {}
        self._daily_snapshot_cache = {}
        self._synthetic_options = None

    def _get_synthetic_options(self):
        """Get or create synthetic option generator."""
        if self._synthetic_options is None:
            self._synthetic_options = SyntheticOptionDataLoader(self)
        return self._synthetic_options

    def _get_fetcher(self):
        """Get or create MStock fetcher with authentication."""
        from scripts.fetch_mstock_historical import MStockHistoricalFetcher

        if self._fetcher is None:
            config = get_config()
            mstock_config = config.broker.mstock if hasattr(config.broker, 'mstock') else None

            if mstock_config:
                api_key = mstock_config.api_key
                user_id = mstock_config.user_id
                password = mstock_config.password
                totp_secret = mstock_config.totp_secret
            else:
                # Fallback to environment variables
                import os
                from dotenv import load_dotenv
                load_dotenv()
                api_key = os.getenv("MSTOCK_API_KEY")
                user_id = os.getenv("MSTOCK_USER_ID")
                password = os.getenv("MSTOCK_PASSWORD")
                totp_secret = os.getenv("MSTOCK_TOTP_SECRET")

            if not all([api_key, user_id, password, totp_secret]):
                raise DataError("MStock credentials not configured. Set in config.yaml or .env")

            self._credentials = (api_key, user_id, password, totp_secret)
            self._fetcher = MStockHistoricalFetcher(api_key, user_id, password, totp_secret)

            if not self._fetcher.authenticate():
                raise DataError("MStock authentication failed")

        return self._fetcher

    def _get_symbol_token(self, symbol: str, exchange: str = "NSE") -> Optional[str]:
        """Get instrument token for symbol, with caching."""
        cache_key = f"{exchange}:{symbol}"
        if cache_key in self._instrument_cache:
            return self._instrument_cache[cache_key]

        fetcher = self._get_fetcher()
        token = fetcher.get_instrument_token(symbol, exchange)

        if token:
            self._instrument_cache[cache_key] = token
        return token

    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Load equity OHLCV candles from MStock."""
        fetcher = self._get_fetcher()

        # Convert symbol format (RELIANCE-EQ -> RELIANCE)
        base_symbol = symbol.replace("-EQ", "")
        token = self._get_symbol_token(base_symbol, "NSE")

        if not token:
            raise DataUnavailableError(f"Could not find token for {symbol}")

        # Map interval
        mstock_interval = self._map_interval(interval)

        # Format dates for API (YYYY-MM-DD HH:MM)
        from_date = start.strftime("%Y-%m-%d %H:%M")
        to_date = end.strftime("%Y-%m-%d %H:%M")

        # Use chunked fetch for multi-day ranges
        df = fetcher.fetch_historical_candles_chunked(
            exchange="NSE",
            symbol_token=token,
            interval=mstock_interval,
            from_date=from_date,
            to_date=to_date,
        )

        if df is None or df.empty:
            raise DataUnavailableError(f"No data for {symbol} from {start} to {end}")

        # Convert to Candle objects
        candles = []
        for _, row in df.iterrows():
            candles.append(Candle(
                symbol=symbol,
                timestamp=row["datetime"].to_pydatetime() if hasattr(row["datetime"], "to_pydatetime") else row["datetime"],
                open=row["open"],
                high=row["high"],
                low=row["low"],
                close=row["close"],
                volume=int(row["volume"]),
                interval=interval,
            ))

        return candles

    async def load_option_candles(
        self,
        symbol: str,  # e.g., RELIANCE24JAN35000PE
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Load option OHLCV candles - uses synthetic generation from equity data."""
        synthetic = self._get_synthetic_options()
        return await synthetic.load_option_candles(symbol, interval, start, end)

    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        """Get daily OHLC for universe on a specific date."""
        # Check cache first
        cache_key = date.strftime("%Y-%m-%d")
        if cache_key in self._daily_snapshot_cache:
            cached = self._daily_snapshot_cache[cache_key]
            return {s: cached[s] for s in symbols if s in cached}

        result = {}
        fetcher = self._get_fetcher()

        for symbol in symbols:
            base_symbol = symbol.replace("-EQ", "")
            token = self._get_symbol_token(base_symbol, "NSE")

            if not token:
                continue

            # Fetch 1-day data using ONE_MINUTE and aggregate
            try:
                day_start = date.replace(hour=9, minute=15, second=0, microsecond=0)
                day_end = date.replace(hour=15, minute=30, second=0, microsecond=0)

                df = fetcher.fetch_historical_candles(
                    exchange="NSE",
                    symbol_token=token,
                    interval="ONE_MINUTE",
                    from_date=day_start.strftime("%Y-%m-%d %H:%M"),
                    to_date=day_end.strftime("%Y-%m-%d %H:%M"),
                )

                if df is not None and not df.empty:
                    result[symbol] = {
                        "open": float(df.iloc[0]["open"]),
                        "high": float(df["high"].max()),
                        "low": float(df["low"].min()),
                        "close": float(df.iloc[-1]["close"]),
                        "volume": int(df["volume"].sum()),
                    }
            except Exception:
                continue

        # Cache the result
        self._daily_snapshot_cache[cache_key] = result
        return result

    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ) -> Optional[TopGainer]:
        """Get top gainer for a specific date."""
        # Get previous trading day
        prev_date = date - timedelta(days=1)
        while prev_date.weekday() >= 5:  # Skip weekends
            prev_date -= timedelta(days=1)

        # Get snapshots for both days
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
        """Map internal interval to MStock interval."""
        mapping = {
            "1minute": "ONE_MINUTE",
            "5minute": "FIVE_MINUTE",
            "15minute": "FIFTEEN_MINUTE",
            "30minute": "THIRTY_MINUTE",
            "1hour": "ONE_HOUR",
            "1day": "ONE_DAY",
        }
        return mapping.get(interval, "ONE_MINUTE")


# Register the loader in the factory
def _register_mstock_loader():
    """Add MSTOCK to the data loader factory."""
    from .data_loader import create_data_loader

    # We'll monkey-patch the factory
    original_create = create_data_loader

    def patched_create(source: str, **kwargs) -> HistoricalDataLoader:
        if source.upper() == "MSTOCK":
            return MStockDataLoader()
        return original_create(source, **kwargs)

    import sys
    sys.modules[__name__].create_data_loader = patched_create

# Auto-register on import
_register_mstock_loader()


