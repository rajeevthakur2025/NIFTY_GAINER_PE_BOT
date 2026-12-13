#!/usr/bin/env python
"""Quick backtest with MStock data - small universe for testing."""
import asyncio
from datetime import datetime
from src.core.config import load_config, get_config

# Load config first
config = load_config('config.yaml')

# Override universe for quick testing
config.universe.nifty_50 = ['RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY']

from src.backtest.engine import run_backtest

async def main():
    result = await run_backtest(
        start_date='2024-01-01',
        end_date='2024-01-05',
        initial_capital=100000,
        data_source='MSTOCK',
        commission=20,
        slippage_pct=0.05,
    )
    return result

if __name__ == "__main__":
    asyncio.run(main())