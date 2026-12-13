"""
Strategy Engine - Core state machine for Nifty Top Gainer PE Strategy.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, time
from typing import Optional, Callable, Awaitable
from enum import Enum
import uuid

from src.core import (
    StrategyState,
    Candle,
    Tick,
    Order,
    OrderSide,
    OrderType,
    OrderStatus,
    ProductType,
    Position,
    Trade,
    TopGainer,
    OptionContract,
    StrategyContext,
    round_to_strike,
    get_current_expiry,
    market_open_today,
    ist_now,
    is_market_open,
)
from src.core.config import get_config, get_risk_config, get_strategy_config
from core.exceptions import (
    StrategyError,
    OrderError,
    RiskLimitExceededError,
    DailyLossLimitExceededError,
    MarketClosedError,
    NoLiquidityError,
)
from broker import MStockBroker
from data.mock_provider import get_mock_provider


class SignalType(Enum):
    NONE = "NONE"
    BREAK_BELOW_OPEN = "BREAK_BELOW_OPEN"
    ENTRY_WINDOW_EXPIRED = "ENTRY_WINDOW_EXPIRED"
    TIME_EXIT = "TIME_EXIT"
    HARD_STOP = "HARD_STOP"


class StrategyEngine:
    """
    Main strategy orchestrator implementing the state machine:

    INITIALIZING
      -> WAITING_FOR_MARKET_OPEN
      -> FETCHING_TOP_GAINER
      -> MONITORING_FIRST_CANDLE (wait 30s)
      -> WAITING_FOR_BREAK (monitor for break below open)
      -> PLACING_ENTRY_ORDER
      -> IN_POSITION
      -> MONITORING_EXIT
      -> PLACING_EXIT_ORDER
      -> COMPLETED / ERROR / STOPPED
    """

    def __init__(
        self,
        broker: MStockBroker,
        on_state_change: Optional[Callable[[StrategyState], Awaitable[None]]] = None,
        on_trade: Optional[Callable[[Trade], Awaitable[None]]] = None,
        on_log: Optional[Callable[[str], Awaitable[None]]] = None,
    ):
        self.broker = broker
        self.on_state_change = on_state_change
        self.on_trade = on_trade
        self.on_log = on_log

        self.config = get_config()
        self.strategy_config = get_strategy_config()
        self.risk_config = get_risk_config()
        self.universe = self.config.universe.nifty_50

        # Runtime context
        self.ctx = StrategyContext()
        self._running = False
        self._tasks: list[asyncio.Task] = []

        # Market data
        self._current_tick: Optional[Tick] = None
        self._first_candle: Optional[Candle] = None
        self._current_candle: Optional[Candle] = None

        # Callbacks
        self._tick_callback: Optional[Callable[[Tick], Awaitable[None]]] = None

    async def _log(self, message: str) -> None:
        """Log message via callback and standard logger."""
        timestamp = ist_now().strftime("%H:%M:%S")
        formatted = f"[{timestamp}] {message}"
        if self.on_log:
            await self.on_log(formatted)
        else:
            print(formatted)

    async def _set_state(self, state: StrategyState) -> None:
        """Update strategy state."""
        self.ctx.state = state
        if self.on_state_change:
            await self.on_state_change(state)

    # ==================== MAIN RUNNER ====================

    async def run(self) -> None:
        """Run the complete strategy for one trading day."""
        self._running = True
        try:
            await self._run_day()
        except Exception as e:
            self.ctx.error_message = str(e)
            await self._set_state(StrategyState.ERROR)
            await self._log(f"[ERROR] Strategy failed: {e}")
            raise
        finally:
            self._running = False

    async def _run_day(self) -> None:
        """Execute strategy for current trading day."""
        today = ist_now().date()
        market_open = market_open_today()

        # Wait for market open if before 9:15
        if ist_now() < market_open:
            await self._set_state(StrategyState.WAITING_FOR_MARKET_OPEN)
            await self._log(f"Waiting for market open at {market_open.strftime('%H:%M:%S')}")
            wait_seconds = (market_open - ist_now()).total_seconds()
            await asyncio.sleep(wait_seconds)

        # 1. Fetch top gainer
        await self._set_state(StrategyState.FETCHING_TOP_GAINER)
        top_gainer = await self._fetch_top_gainer()

        if not top_gainer:
            await self._log("No top gainer found. Stopping.")
            await self._set_state(StrategyState.COMPLETED)
            return

        self.ctx.selected_symbol = top_gainer.symbol
        await self._log(f"Top Gainer: {top_gainer.symbol} ({top_gainer.change_pct:.2f}%)")

        # 2. Subscribe to market data for the symbol
        await self._subscribe_market_data(top_gainer.symbol)

        # 3. Monitor first candle (wait 30 seconds)
        await self._set_state(StrategyState.MONITORING_FIRST_CANDLE)
        await self._wait_for_first_candle()

        if not self._first_candle:
            await self._log("First candle not formed. Stopping.")
            await self._set_state(StrategyState.COMPLETED)
            return

        await self._log(
            f"First Candle: O={self._first_candle.open:.2f} "
            f"H={self._first_candle.high:.2f} L={self._first_candle.low:.2f} "
            f"C={self._first_candle.close:.2f}"
        )

        # 4. Wait for break below open
        await self._set_state(StrategyState.WAITING_FOR_BREAK)
        break_detected = await self._wait_for_break()

        if not break_detected:
            await self._log("No break detected by 9:30. No trade today.")
            await self._set_state(StrategyState.COMPLETED)
            return

        # 5. Place entry order
        await self._set_state(StrategyState.PLACING_ENTRY_ORDER)
        entry_trade = await self._place_entry_order()

        if not entry_trade:
            await self._log("Entry order failed. Stopping.")
            await self._set_state(StrategyState.ERROR)
            return

        # 6. Monitor position for exit
        await self._set_state(StrategyState.IN_POSITION)
        await self._monitor_exit(entry_trade)

        # 7. Place exit order
        await self._set_state(StrategyState.PLACING_EXIT_ORDER)
        exit_trade = await self._place_exit_order()

        if exit_trade:
            await self._log(f"Trade completed. P&L: {exit_trade.pnl:.2f}")

        await self._set_state(StrategyState.COMPLETED)

    # ==================== STEP IMPLEMENTATIONS ====================

    async def _fetch_top_gainer(self) -> Optional[TopGainer]:
        """Fetch top gainer from universe at pre-market."""
        # Use mock provider for paper trading
        if self.broker.paper_trading:
            mock = get_mock_provider()
            pre_market = market_open_today().replace(hour=9, minute=0, second=0, microsecond=0)
            return mock.get_top_gainer(self.universe, pre_market)

        # Live: fetch from broker's get_top_gainers
        try:
            gainers = await self.broker.get_top_gainers(self.universe, limit=1)
            return gainers[0] if gainers else None
        except Exception as e:
            await self._log(f"Error fetching top gainer: {e}")
            return None

    async def _subscribe_market_data(self, symbol: str) -> None:
        """Subscribe to real-time market data for symbol."""
        # For MStock, we poll REST API since WebSocket not available for market data
        # In production, this would start a background task polling every second
        pass

    async def _wait_for_first_candle(self) -> None:
        """Wait for first 1-minute candle to form (9:15:00 - 9:16:00), then wait 30s."""
        market_open = market_open_today()
        observation_end = market_open + timedelta(seconds=self.strategy_config.observation_seconds)

        # Wait until observation period ends
        while ist_now() < observation_end and self._running:
            await asyncio.sleep(1)

        # Fetch the first candle (9:15-9:16)
        try:
            if self.broker.paper_trading:
                mock = get_mock_provider()
                candles = mock.generate_intraday_candles(
                    self.ctx.selected_symbol,
                    "1minute",
                    market_open,
                    market_open + timedelta(minutes=1),
                )
            else:
                candles = await self.broker.get_intraday_candles(
                    self.ctx.selected_symbol,
                    "NSE",
                    "1minute",
                )

            for c in candles:
                if c.timestamp >= market_open and c.timestamp < market_open + timedelta(minutes=1):
                    self._first_candle = c
                    break
        except Exception as e:
            await self._log(f"Error fetching first candle: {e}")

    async def _wait_for_break(self) -> bool:
        """Monitor for price breaking below first candle open."""
        entry_window_end = market_open_today() + timedelta(
            hours=0, minutes=15
        )  # 9:30 AM

        await self._log(f"Monitoring for break below {self._first_candle.open:.2f} until {entry_window_end.strftime('%H:%M')}")

        while ist_now() < entry_window_end and self._running:
            try:
                # Get latest tick/price
                tick = await self._get_latest_price()
                if tick and tick.last_price < self._first_candle.open:
                    await self._log(
                        f"BREAK DETECTED: Price {tick.last_price:.2f} < Open {self._first_candle.open:.2f}"
                    )
                    return True
            except Exception as e:
                await self._log(f"Error checking price: {e}")

            await asyncio.sleep(1)

        return False

    async def _get_latest_price(self) -> Optional[Tick]:
        """Get latest price for selected symbol."""
        try:
            if self.broker.paper_trading:
                mock = get_mock_provider()
                # Generate candles up to now
                now = ist_now()
                market_open = market_open_today()
                candles = mock.generate_intraday_candles(
                    self.ctx.selected_symbol,
                    "1minute",
                    market_open,
                    now,
                )
                if candles:
                    latest = candles[-1]
                    return Tick(
                        symbol=self.ctx.selected_symbol,
                        timestamp=latest.timestamp,
                        last_price=latest.close,
                        volume=latest.volume,
                    )
            else:
                candles = await self.broker.get_intraday_candles(
                    self.ctx.selected_symbol, "NSE", "1minute"
                )
                if candles:
                    latest = candles[-1]
                    return Tick(
                        symbol=self.ctx.selected_symbol,
                        timestamp=latest.timestamp,
                        last_price=latest.close,
                        volume=latest.volume,
                    )
        except Exception:
            pass
        return None

    async def _place_entry_order(self) -> Optional[Trade]:
        """Place BUY PE order at nearest ATM strike."""
        spot_price = self._current_tick.last_price if self._current_tick else self._first_candle.close
        strike = round_to_strike(spot_price, 50)
        expiry = get_current_expiry()

        option_symbol = f"{self.ctx.selected_symbol}{expiry.strftime('%y%b').upper()}{int(strike)}PE"

        await self._log(f"Entry: BUY {option_symbol} @ ~{spot_price:.2f} (Strike: {strike})")

        # Calculate quantity based on risk
        qty = self._calculate_quantity(spot_price)

        # Get realistic option premium from mock
        entry_premium = 150.0  # Default
        if self.broker.paper_trading:
            mock = get_mock_provider()
            now = ist_now()
            option_candles = mock.generate_option_candles(
                option_symbol,
                "1minute",
                now,
                now + timedelta(minutes=1),
            )
            if option_candles:
                entry_premium = option_candles[0].close

        # Place order
        try:
            if self.broker.paper_trading:
                order = await self.broker._paper_place_order(
                    symbol=option_symbol,
                    exchange="NFO",
                    side=OrderSide.BUY,
                    quantity=qty,
                    order_type=OrderType.MARKET,
                    price=0,
                    trigger_price=0,
                    product=ProductType.MIS,
                )
                # Fill immediately in paper trading with realistic premium
                trade = self.broker.paper_fill_order(order.id, entry_premium)
            else:
                order = await self.broker.place_order(
                    symbol=option_symbol,
                    exchange="NFO",
                    side=OrderSide.BUY,
                    quantity=qty,
                    order_type=OrderType.MARKET,
                    product=ProductType.MIS,
                )
                # Wait for fill
                trade = await self._wait_for_fill(order)

            if trade:
                self.ctx.position_trade = trade
                self.ctx.entry_time = trade.entry_time
                await self._log(f"ENTRY FILLED: {trade.quantity} lots @ {trade.entry_price:.2f}")
                if self.on_trade:
                    await self.on_trade(trade)
                return trade
        except Exception as e:
            await self._log(f"Entry order failed: {e}")

        return None

    def _calculate_quantity(self, entry_price: float) -> int:
        """Calculate position size based on risk."""
        risk_amount = self.risk_config.capital * (self.risk_config.risk_per_trade_pct / 100)
        lot_size = 250  # Default Nifty option lot size
        max_lots = int(risk_amount / (entry_price * lot_size))
        return max(1, min(max_lots, 10))

    async def _wait_for_fill(self, order: Order, timeout: int = 30) -> Optional[Trade]:
        """Wait for order to fill."""
        start = ist_now()
        while (ist_now() - start).total_seconds() < timeout:
            status = await self.broker.get_order_status(order.id)
            if status and status.is_complete:
                if status.status == OrderStatus.COMPLETE:
                    return Trade(
                        id=order.id,
                        symbol=order.symbol,
                        side=order.side,
                        quantity=order.filled_quantity,
                        entry_price=order.average_fill_price,
                        exit_price=0,
                        entry_time=status.updated_time or ist_now(),
                        commission=20,
                        strategy="NIFTY_TOP_GAINER_PE",
                    )
            await asyncio.sleep(1)
        return None

    async def _monitor_exit(self, entry_trade: Trade) -> None:
        """Monitor position for exit conditions."""
        max_hold_exit = self.ctx.entry_time + timedelta(minutes=self.strategy_config.max_hold_minutes)
        hard_stop = market_open_today() + timedelta(minutes=15)  # 9:30 AM
        profit_target = self.strategy_config.profit_target

        exit_time = min(max_hold_exit, hard_stop)
        await self._log(f"Monitoring exit until {exit_time.strftime('%H:%M:%S')} (Profit target: INR {profit_target:.0f})")

        # Get lot size for P&L calculation
        lot_size = 250  # Default Nifty option lot size

        while ist_now() < exit_time and self._running:
            try:
                # Get current option price
                tick = await self._get_latest_price()
                if tick and self.ctx.position_trade:
                    # Calculate unrealized P&L
                    entry_price = self.ctx.position_trade.entry_price
                    current_price = tick.last_price
                    qty = self.ctx.position_trade.quantity
                    unrealized_pnl = (current_price - entry_price) * qty * lot_size

                    if unrealized_pnl >= profit_target:
                        await self._log(f"PROFIT TARGET HIT: Unrealized P&L = INR {unrealized_pnl:.2f} >= INR {profit_target:.0f}")
                        break

                    # Log progress every 30 seconds
                    if int(ist_now().timestamp()) % 30 == 0:
                        await self._log(f"Current P&L: INR {unrealized_pnl:.2f} (Target: INR {profit_target:.0f})")
            except Exception as e:
                await self._log(f"Error checking P&L: {e}")

            await asyncio.sleep(5)  # Check every 5 seconds

    async def _place_exit_order(self) -> Optional[Trade]:
        """Place exit order to close position."""
        if not self.ctx.position_trade:
            return None

        symbol = self.ctx.position_trade.symbol

        try:
            if self.broker.paper_trading:
                # Get current price for exit
                tick = await self._get_latest_price()
                exit_price = tick.last_price if tick else self.ctx.position_trade.entry_price

                trade = self.broker.paper_close_position(symbol, exit_price)
            else:
                # Live exit
                pass

            if trade:
                await self._log(f"EXIT: {trade.quantity} lots @ {trade.exit_price:.2f} | P&L: {trade.pnl:.2f}")
                if self.on_trade:
                    await self.on_trade(trade)
                return trade
        except Exception as e:
            await self._log(f"Exit order failed: {e}")

        return None

    async def stop(self) -> None:
        """Stop the strategy."""
        self._running = False
        for task in self._tasks:
            task.cancel()
        await self._set_state(StrategyState.STOPPED)


# Factory function
async def create_strategy_engine(
    broker: MStockBroker,
    on_state_change: Optional[Callable[[StrategyState], Awaitable[None]]] = None,
    on_trade: Optional[Callable[[Trade], Awaitable[None]]] = None,
    on_log: Optional[Callable[[str], Awaitable[None]]] = None,
) -> StrategyEngine:
    """Create and initialize strategy engine."""
    engine = StrategyEngine(broker, on_state_change, on_trade, on_log)
    return engine


