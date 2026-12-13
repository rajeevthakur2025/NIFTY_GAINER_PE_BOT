"""
Synthetic Option Data Generator for Backtesting.

Generates realistic option prices based on underlying equity candles
using a simplified Black-Scholes model with historical IV estimation.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Optional
import math

import pandas as pd
import numpy as np

from src.core import Candle, DataUnavailableError


@dataclass
class OptionParams:
    """Parameters for option pricing."""
    strike: float
    expiry: datetime
    is_call: bool = False
    iv: float = 0.20  # Default 20% IV
    risk_free_rate: float = 0.07  # 7% risk-free rate


class SyntheticOptionGenerator:
    """
    Generate synthetic option candles from underlying equity candles.

    Uses Black-Scholes model with dynamic IV based on realized volatility.
    """

    def __init__(self, default_iv: float = 0.20, lot_size: int = 250):
        self.default_iv = default_iv
        self.lot_size = lot_size

    def _black_scholes(
        self,
        spot: float,
        strike: float,
        time_to_expiry: float,
        iv: float,
        risk_free_rate: float,
        is_call: bool,
    ) -> float:
        """Calculate Black-Scholes option price."""
        if time_to_expiry <= 0:
            # Expired - return intrinsic value
            if is_call:
                return max(spot - strike, 0)
            else:
                return max(strike - spot, 0)

        d1 = (math.log(spot / strike) + (risk_free_rate + 0.5 * iv**2) * time_to_expiry) / (iv * math.sqrt(time_to_expiry))
        d2 = d1 - iv * math.sqrt(time_to_expiry)

        if is_call:
            price = spot * self._norm_cdf(d1) - strike * math.exp(-risk_free_rate * time_to_expiry) * self._norm_cdf(d2)
        else:
            price = strike * math.exp(-risk_free_rate * time_to_expiry) * self._norm_cdf(-d2) - spot * self._norm_cdf(-d1)

        return max(price, 0.05)  # Minimum price of 0.05

    def _norm_cdf(self, x: float) -> float:
        """Standard normal cumulative distribution function."""
        return 0.5 * (1 + math.erf(x / math.sqrt(2)))

    def _calculate_realized_vol(self, candles: list[Candle], window: int = 20) -> float:
        """Calculate realized volatility from recent candles."""
        if len(candles) < 2:
            return self.default_iv

        closes = [c.close for c in candles[-window:]]
        returns = np.diff(np.log(closes))
        if len(returns) == 0:
            return self.default_iv

        # Annualize: sqrt(252 * 375) for 1-minute data, but we use daily scaling
        # For intraday, use sqrt(375) scaling factor for 1-minute to daily
        daily_vol = np.std(returns) * math.sqrt(375)  # 375 minutes in trading day
        annual_vol = daily_vol * math.sqrt(252)
        return max(min(annual_vol, 0.80), 0.05)  # Clamp between 5% and 80%

    def generate_option_candles(
        self,
        underlying_candles: list[Candle],
        option_params: OptionParams,
    ) -> list[Candle]:
        """
        Generate option candles from underlying equity candles.

        Args:
            underlying_candles: List of equity candles (must be sorted by time)
            option_params: Option parameters (strike, expiry, type, etc.)

        Returns:
            List of option candles with same timestamps as underlying
        """
        if not underlying_candles:
            return []

        option_candles = []

        for i, uc in enumerate(underlying_candles):
            spot = uc.close
            time_to_expiry = (option_params.expiry - uc.timestamp).total_seconds() / (365.25 * 24 * 3600)

            # Use realized vol from recent candles, fallback to default
            if i >= 20:
                recent_candles = underlying_candles[i-20:i+1]
                iv = self._calculate_realized_vol(recent_candles)
            else:
                iv = option_params.iv

            # Calculate theoretical price
            theoretical_price = self._black_scholes(
                spot=spot,
                strike=option_params.strike,
                time_to_expiry=time_to_expiry,
                iv=iv,
                risk_free_rate=option_params.risk_free_rate,
                is_call=option_params.is_call,
            )

            # Add some noise to simulate bid-ask spread and market microstructure
            # Use underlying's high/low range as proxy for option range
            if uc.high > uc.low:
                # Option range roughly scales with delta * underlying range
                # For ATM options, delta ~ 0.5
                delta = 0.5
                underlying_range = uc.high - uc.low
                option_range = underlying_range * delta * 0.1  # Scale down for options
            else:
                option_range = theoretical_price * 0.01

            # Generate OHLC for option
            open_price = theoretical_price
            close_price = theoretical_price
            high_price = theoretical_price + option_range / 2
            low_price = max(theoretical_price - option_range / 2, 0.05)

            # Add small random noise for realism
            noise_factor = 0.002
            open_price *= (1 + np.random.uniform(-noise_factor, noise_factor))
            high_price *= (1 + np.random.uniform(0, noise_factor))
            low_price *= (1 - np.random.uniform(0, noise_factor))
            close_price *= (1 + np.random.uniform(-noise_factor, noise_factor))

            # Ensure high >= max(open, close) and low <= min(open, close)
            high_price = max(high_price, open_price, close_price)
            low_price = min(low_price, open_price, close_price)

            option_candles.append(Candle(
                symbol=f"SYNTHETIC_{option_params.strike}{'CE' if option_params.is_call else 'PE'}",
                timestamp=uc.timestamp,
                open=round(open_price, 2),
                high=round(high_price, 2),
                low=round(low_price, 2),
                close=round(close_price, 2),
                volume=int(uc.volume * 0.1),  # Options typically lower volume
                interval=uc.interval,
            ))

        return option_candles


class SyntheticOptionDataLoader:
    """
    Data loader that generates synthetic option data from an underlying equity data loader.

    This allows backtesting with real equity data and realistic synthetic option prices.
    """

    def __init__(self, equity_loader, lot_size: int = 250):
        self.equity_loader = equity_loader
        self.generator = SyntheticOptionGenerator(lot_size=lot_size)

    async def load_equity_candles(
        self,
        symbol: str,
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """Delegate to underlying equity loader."""
        return await self.equity_loader.load_equity_candles(symbol, interval, start, end)

    async def load_option_candles(
        self,
        symbol: str,  # e.g., RELIANCE24JAN35000PE
        interval: str,
        start: datetime,
        end: datetime,
    ) -> list[Candle]:
        """
        Generate synthetic option candles from underlying equity data.

        Parses option symbol to extract: underlying, expiry, strike, type
        """
        # Parse option symbol: SYMBOL + YYMMDD + STRIKE + CE/PE
        # e.g., RELIANCE24JAN35000PE or RELIANCE24012535000PE
        import re

        # Try to parse the option symbol
        match = re.match(r'^([A-Z]+)(\d{2}[A-Z]{3}\d{5})(CE|PE)$', symbol)
        if not match:
            # Try alternative format: SYMBOL + YYMMDD + STRIKE + CE/PE
            match = re.match(r'^([A-Z]+)(\d{6})(\d+)(CE|PE)$', symbol)

        if not match:
            raise DataUnavailableError(f"Cannot parse option symbol: {symbol}")

        if len(match.groups()) == 3:
            # Format: SYMBOL + YYMMDD + STRIKE + CE/PE
            underlying = match.group(1)
            expiry_str = match.group(2)
            strike = float(match.group(3))
            opt_type = match.group(4)
        else:
            # Format: SYMBOL + YYMMM + STRIKE + CE/PE
            underlying = match.group(1)
            expiry_str = match.group(2)
            strike = float(match.group(3))
            opt_type = match.group(4)

        # Parse expiry
        try:
            # Try DDMMMYY format (e.g., 24JAN25000)
            expiry = datetime.strptime(expiry_str, "%y%b%d")
        except ValueError:
            try:
                # Try YYMMDD format
                expiry = datetime.strptime(expiry_str, "%y%m%d")
            except ValueError:
                raise DataUnavailableError(f"Cannot parse expiry from: {expiry_str}")

        is_call = (opt_type == "CE")

        # Load underlying equity candles for the same period
        underlying_candles = await self.equity_loader.load_equity_candles(
            underlying, interval, start, end
        )

        if not underlying_candles:
            raise DataUnavailableError(f"No underlying data for {underlying}")

        # Generate option parameters
        option_params = OptionParams(
            strike=strike,
            expiry=expiry,
            is_call=is_call,
            iv=self.generator.default_iv,
        )

        # Generate synthetic option candles
        return self.generator.generate_option_candles(underlying_candles, option_params)

    async def get_daily_snapshots(
        self,
        symbols: list[str],
        date: datetime,
    ) -> dict[str, dict]:
        """Delegate to underlying equity loader."""
        return await self.equity_loader.get_daily_snapshots(symbols, date)

    async def get_top_gainer(
        self,
        universe: list[str],
        date: datetime,
    ):
        """Delegate to underlying equity loader."""
        return await self.equity_loader.get_top_gainer(universe, date)


