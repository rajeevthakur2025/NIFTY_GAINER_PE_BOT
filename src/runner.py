"""
Main Runner - Ties together broker, data, strategy, and risk management.
"""
from __future__ import annotations

import asyncio
import signal
from datetime import datetime
from typing import Optional
from contextlib import asynccontextmanager

from src.core import (
    StrategyState,
    Trade,
    get_config,
    ist_now,
)
from src.core.config import load_config
from broker import MStockBroker, create_mstock_broker
from strategy.engine import StrategyEngine, create_strategy_engine
from risk import get_risk_manager


class StrategyRunner:
    """
    Main application runner that orchestrates all components.
    """

    def __init__(self, config_dir: str = "config"):
        self.config_dir = config_dir
        self.config = load_config(config_dir)

        # Components
        self.broker: Optional[MStockBroker] = None
        self.engine: Optional[StrategyEngine] = None
        self.risk_manager = get_risk_manager()

        # State
        self._running = False
        self._shutdown_event = asyncio.Event()

    async def initialize(self) -> None:
        """Initialize all components."""
        print(f"[{ist_now().strftime('%H:%M:%S')}] Initializing Strategy Runner...")

        # Create broker
        self.broker = create_mstock_broker(paper_trading=self.config.broker.paper_trading)
        await self.broker.connect()
        print(f"[{ist_now().strftime('%H:%M:%S')}] Broker connected: {self.broker.is_connected}")

        # Create strategy engine with callbacks
        self.engine = await create_strategy_engine(
            broker=self.broker,
            on_state_change=self._on_state_change,
            on_trade=self._on_trade,
            on_log=self._on_log,
        )
        print(f"[{ist_now().strftime('%H:%M:%S')}] Strategy engine created")

        # Print configuration
        self._print_config()

    def _print_config(self) -> None:
        """Print current configuration."""
        strat = self.config.strategy
        risk = self.config.risk
        broker = self.config.broker

        print("\n" + "=" * 50)
        print("STRATEGY CONFIGURATION")
        print("=" * 50)
        print(f"Strategy:      {strat.name}")
        print(f"Universe:      {strat.universe} ({len(self.config.universe.nifty_50)} symbols)")
        print(f"Market Open:   {strat.market_open}")
        print(f"Observation:   {strat.observation_seconds}s")
        print(f"Entry Window:  Until {strat.entry_window_end}")
        print(f"Max Hold:      {strat.max_hold_minutes} min")
        print(f"Capital:       INR {risk.capital:,.0f}")
        print(f"Risk/Trade:    {risk.risk_per_trade_pct}%")
        print(f"Max Daily Loss: INR {risk.max_daily_loss:,.0f}")
        print(f"Broker:        {broker.name}")
        print(f"Paper Trading: {'YES' if broker.paper_trading else 'NO (LIVE)'}")
        print("=" * 50 + "\n")

    async def _on_state_change(self, state: StrategyState) -> None:
        """Handle strategy state changes."""
        print(f"[{ist_now().strftime('%H:%M:%S')}] STATE: {state.value}")

    async def _on_trade(self, trade: Trade) -> None:
        """Handle trade events."""
        print(f"[{ist_now().strftime('%H:%M:%S')}] TRADE: {trade.symbol} "
              f"{trade.side.value} {trade.quantity} @ {trade.entry_price:.2f} "
              f"{'-> ' + str(trade.exit_price) if trade.exit_price else ''} "
              f"P&L: {trade.pnl:.2f}")

        # Update risk manager
        if trade.exit_price == 0:
            self.risk_manager.on_trade_filled(trade)
        else:
            self.risk_manager.on_trade_closed(trade)

    async def _on_log(self, message: str) -> None:
        """Handle log messages."""
        print(message)

    async def run(self) -> None:
        """Run the strategy for one trading day."""
        if not self.engine:
            raise RuntimeError("Runner not initialized. Call initialize() first.")

        self._running = True
        print(f"[{ist_now().strftime('%H:%M:%S')}] Starting strategy...")

        try:
            await self.engine.run()
            print(f"[{ist_now().strftime('%H:%M:%S')}] Strategy completed successfully")
        except Exception as e:
            print(f"[{ist_now().strftime('%H:%M:%S')}] Strategy failed: {e}")
            raise
        finally:
            self._running = False

    async def shutdown(self) -> None:
        """Graceful shutdown."""
        print(f"[{ist_now().strftime('%H:%M:%S')}] Shutting down...")

        if self.engine:
            await self.engine.stop()

        if self.broker:
            await self.broker.disconnect()

        self._shutdown_event.set()
        print(f"[{ist_now().strftime('%H:%M:%S')}] Shutdown complete")

    async def wait_for_shutdown(self) -> None:
        """Wait for shutdown signal."""
        await self._shutdown_event.wait()


async def run_strategy(config_dir: str = "config") -> None:
    """Main entry point to run the strategy."""
    runner = StrategyRunner(config_dir)

    # Setup signal handlers
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, lambda: asyncio.create_task(runner.shutdown()))
        except NotImplementedError:
            # Windows doesn't support add_signal_handler
            pass

    try:
        await runner.initialize()
        await runner.run()
    finally:
        await runner.shutdown()


# For direct execution
async def main() -> None:
    """Main entry point."""
    await run_strategy("config")


if __name__ == "__main__":
    asyncio.run(main())


