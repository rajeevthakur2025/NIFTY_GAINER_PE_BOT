"""
Mock Data Provider for Paper Trading
Generates realistic market data for testing without live API.
"""
from __future__ import annotations

import asyncio
import random
from datetime import datetime, timedelta, time
from typing import Optional
import hashlib

from src.core import (
    Candle,
    Tick,
    TopGainer,
    OptionContract,
    ist_now,
    market_open_today,
    get_current_expiry,
    round_to_strike,
)


class MockDataProvider:
    """
    Generates mock market data for paper trading.
    Simulates realistic price movements for Nifty 50 stocks.
    """

    def __init__(self):
        self._base_prices: dict[str, float] = {}
        self._daily_gainers: dict[str, TopGainer] = {}
        self._initialize_base_prices()

    def _initialize_base_prices(self):
        """Set base prices for Nifty 50 symbols (approximate as of late 2024/early 2025)."""
        # RELIANCE ~1300 (post-split), TCS ~4000, HDFCBANK ~1700, etc.
        prices = {
            "RELIANCE": 1350, "TCS": 4000, "HDFCBANK": 1700, "ICICIBANK": 1200,
            "HINDUNILVR": 2500, "INFY": 1700, "ITC": 480, "SBIN": 800,
            "BHARTIARTL": 1500, "KOTAKBANK": 1800, "LT": 3500, "AXISBANK": 1150,
            "BAJFINANCE": 7000, "ASIANPAINT": 2800, "MARUTI": 12000, "SUNPHARMA": 1600,
            "TITAN": 3400, "ULTRACEMCO": 10000, "NESTLEIND": 23000, "WIPRO": 500,
            "POWERGRID": 320, "NTPC": 380, "TECHM": 1400, "TATAMOTORS": 900,
            "BAJAJFINSV": 1600, "HCLTECH": 1500, "ADANIENT": 2800, "ADANIPORTS": 1300,
            "COALINDIA": 450, "GRASIM": 2400, "JSWSTEEL": 900, "HINDALCO": 650,
            "INDUSINDBK": 1000, "CIPLA": 1500, "DRREDDY": 6000, "EICHERMOT": 45000,
            "BRITANNIA": 5200, "APOLLOHOSP": 6500, "DIVISLAB": 4000, "HDFCLIFE": 700,
            "SBILIFE": 1500, "HEROMOTOCO": 5000, "BPCL": 350, "TATASTEEL": 150,
            "ONGC": 280, "SHRIRAMFIN": 2500, "M&M": 2800, "TATACONSUM": 1100,
        }

        # Add some variation (±5%)
        for sym, price in prices.items():
            self._base_prices[sym] = price * random.uniform(0.95, 1.05)

    def get_base_price(self, symbol: str) -> float:
        """Get base price for symbol."""
        return self._base_prices.get(symbol, 1000)

    def generate_daily_gainers(self, universe: list[str], date: datetime) -> list[TopGainer]:
        """Generate mock top gainers for a date."""
        gainers = []

        for symbol in universe:
            base = self.get_base_price(symbol)
            # Random previous close
            prev_close = base * random.uniform(0.97, 1.03)
            # Current open with random gap
            gap_pct = random.uniform(-2, 5)  # -2% to +5% gap
            current_price = prev_close * (1 + gap_pct / 100)

            gainers.append(TopGainer(
                symbol=symbol,
                previous_close=prev_close,
                current_price=current_price,
                change_pct=gap_pct,
                volume=random.randint(100000, 10000000),
                timestamp=date,
            ))

        # Sort by change_pct descending
        gainers.sort(key=lambda x: x.change_pct, reverse=True)
        return gainers

    def get_top_gainer(self, universe: list[str], date: datetime) -> Optional[TopGainer]:
        """Get single top gainer."""
        gainers = self.generate_daily_gainers(universe, date)
        return gainers[0] if gainers else None

    def generate_intraday_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Generate realistic intraday candles."""
        candles = []
        base_price = self.get_base_price(symbol)

        # Determine interval minutes
        interval_min = 1
        if "5" in interval:
            interval_min = 5
        elif "15" in interval:
            interval_min = 15
        elif "30" in interval:
            interval_min = 30
        elif "60" in interval or "1h" in interval:
            interval_min = 60

        current = start
        price = base_price

        while current <= end:
            market_open = current.replace(hour=9, minute=15, second=0, microsecond=0)
            market_close = current.replace(hour=15, minute=30, second=0, microsecond=0)

            if current < market_open:
                current = market_open
                continue
            if current > market_close:
                current += timedelta(days=1)
                current = current.replace(hour=9, minute=15, second=0, microsecond=0)
                continue

            # Generate candle
            # Morning volatility higher
            hour = current.hour
            if hour < 10:
                volatility = 0.008  # 0.8% per minute
            elif hour < 12:
                volatility = 0.004
            else:
                volatility = 0.003

            change = random.uniform(-volatility, volatility)
            price *= (1 + change)

            # Create OHLC
            high_mult = 1 + random.uniform(0, volatility)
            low_mult = 1 - random.uniform(0, volatility)

            open_price = price
            high_price = price * high_mult
            low_price = price * low_mult
            close_price = price * (1 + random.uniform(-volatility/2, volatility/2))

            volume = random.randint(50000, 500000)

            candles.append(Candle(
                symbol=symbol,
                timestamp=current,
                open=round(open_price, 2),
                high=round(high_price, 2),
                low=round(low_price, 2),
                close=round(close_price, 2),
                volume=volume,
                interval=interval,
            ))

            current += timedelta(minutes=interval_min)

        return candles

    def generate_option_candles(
        self,
        symbol: str,  # e.g., RELIANCE24JAN2500PE
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Generate mock option candles based on underlying."""
        candles = []

        # Parse option symbol to get underlying and strike
        # Format: SYMBOLYYMONSTRIKEPE/CE
        underlying = symbol[:-7]  # Rough extraction
        base_premium = 100 + hash(symbol) % 300  # Base premium 100-400

        interval_min = 1
        if "5" in interval:
            interval_min = 5

        current = start
        premium = base_premium

        while current <= end:
            market_open = current.replace(hour=9, minute=15, second=0, microsecond=0)
            market_close = current.replace(hour=15, minute=30, second=0, microsecond=0)

            if current < market_open:
                current = market_open
                continue
            if current > market_close:
                current += timedelta(days=1)
                current = current.replace(hour=9, minute=15, second=0, microsecond=0)
                continue

            # Option premium decays and moves with underlying
            time_decay = -0.05  # Small decay per candle
            volatility = 0.02   # 2% moves

            change = random.uniform(-volatility, volatility) + time_decay
            premium = max(1, premium * (1 + change))

            high_mult = 1 + random.uniform(0, volatility)
            low_mult = 1 - random.uniform(0, volatility)

            open_price = premium
            high_price = premium * high_mult
            low_price = max(1, premium * low_mult)
            close_price = max(1, premium * (1 + random.uniform(-volatility/2, volatility/2)))

            volume = random.randint(100, 50000)

            candles.append(Candle(
                symbol=symbol,
                timestamp=current,
                open=round(open_price, 2),
                high=round(high_price, 2),
                low=round(low_price, 2),
                close=round(close_price, 2),
                volume=volume,
                interval=interval,
            ))

            current += timedelta(minutes=interval_min)

        return candles


# Singleton instance
_mock_provider: Optional[MockDataProvider] = None


def get_mock_provider() -> MockDataProvider:
    """Get singleton mock data provider."""
    global _mock_provider
    if _mock_provider is None:
        _mock_provider = MockDataProvider()
    return _mock_provider


