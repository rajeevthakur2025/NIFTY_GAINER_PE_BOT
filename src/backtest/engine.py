"""
Backtest engine - Simulates strategy on historical data.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, time
from decimal import Decimal
from typing import Optional
import asyncio
from collections import defaultdict

import pandas as pd

from src.core import (
    Candle,
    Trade,
    Order,
    OrderSide,
    OrderType,
    OrderStatus,
    ProductType,
    InstrumentType,
    StrategyState,
    OptionContract,
    TopGainer,
    get_current_expiry,
    market_open_today,
    ist_now,
    round_to_strike,
)
from src.core.config import get_config, get_risk_config, get_strategy_config
from .data_loader import HistoricalDataLoader, create_data_loader


@dataclass
class BacktestResult:
    """Results of a backtest run."""
    trades: list[Trade] = field(default_factory=list)
    initial_capital: float = 100000
    final_capital: float = 100000
    total_pnl: float = 0.0
    total_return_pct: float = 0.0
    max_drawdown: float = 0.0
    max_drawdown_pct: float = 0.0
    win_rate: float = 0.0
    avg_win: float = 0.0
    avg_loss: float = 0.0
    profit_factor: float = 0.0
    total_trades: int = 0
    winning_trades: int = 0
    losing_trades: int = 0
    avg_trade_duration_min: float = 0.0
    sharpe_ratio: float = 0.0
    daily_pnl: dict[str, float] = field(default_factory=dict)
    equity_curve: list[tuple[datetime, float]] = field(default_factory=list)

    def calculate_metrics(self) -> None:
        """Calculate all metrics from trades. Call after trades are populated."""
        if not self.trades:
            return

        self.total_trades = len(self.trades)
        self.winning_trades = sum(1 for t in self.trades if t.pnl > 0)
        self.losing_trades = sum(1 for t in self.trades if t.pnl < 0)

        if self.total_trades > 0:
            self.win_rate = self.winning_trades / self.total_trades * 100

        wins = [t.pnl for t in self.trades if t.pnl > 0]
        losses = [t.pnl for t in self.trades if t.pnl < 0]

        self.avg_win = sum(wins) / len(wins) if wins else 0
        self.avg_loss = sum(losses) / len(losses) if losses else 0

        gross_profit = sum(wins)
        gross_loss = abs(sum(losses))
        self.profit_factor = gross_profit / gross_loss if gross_loss > 0 else float('inf')

        durations = [t.duration_minutes for t in self.trades if t.duration_minutes > 0]
        self.avg_trade_duration_min = sum(durations) / len(durations) if durations else 0

        # Equity curve and drawdown
        equity = self.initial_capital
        peak = equity
        max_dd = 0

        for trade in self.trades:
            equity += trade.pnl
            self.equity_curve.append((trade.exit_time or trade.entry_time, equity))
            if equity > peak:
                peak = equity
            dd = peak - equity
            if dd > max_dd:
                max_dd = dd

        self.max_drawdown = max_dd
        self.max_drawdown_pct = (max_dd / peak * 100) if peak > 0 else 0
        self.final_capital = equity
        self.total_pnl = equity - self.initial_capital
        self.total_return_pct = (self.total_pnl / self.initial_capital) * 100

        # Daily P&L
        for trade in self.trades:
            if trade.exit_time:
                day_key = trade.exit_time.strftime("%Y-%m-%d")
                self.daily_pnl[day_key] = self.daily_pnl.get(day_key, 0) + trade.pnl

        # Sharpe ratio (simplified, daily returns)
        if len(self.daily_pnl) > 1:
            daily_returns = list(self.daily_pnl.values())
            mean_return = sum(daily_returns) / len(daily_returns)
            std_return = (sum((r - mean_return) ** 2 for r in daily_returns) / len(daily_returns)) ** 0.5
            if std_return > 0:
                self.sharpe_ratio = (mean_return / std_return) * (252 ** 0.5)  # Annualized


class SimulatedBroker:
    """Simulated broker for backtesting."""

    def __init__(self, initial_capital: float, commission: float = 20, slippage_pct: float = 0.05):
        self.initial_capital = initial_capital
        self.cash = initial_capital
        self.commission = commission
        self.slippage_pct = slippage_pct / 100  # Convert to decimal
        self.positions: dict[str, dict] = {}
        self.orders: dict[str, Order] = {}
        self.trades: list[Trade] = []
        self.order_counter = 0

    def _apply_slippage(self, price: float, side: OrderSide) -> float:
        """Apply slippage to price."""
        if side == OrderSide.BUY:
            return price * (1 + self.slippage_pct)
        else:
            return price * (1 - self.slippage_pct)

    def place_order(
        self,
        symbol: str,
        side: OrderSide,
        quantity: int,
        order_type: OrderType = OrderType.MARKET,
        price: float = 0,
        product: ProductType = ProductType.MIS,
    ) -> Order:
        """Place a simulated order."""
        self.order_counter += 1
        order_id = f"BT{self.order_counter:06d}"

        order = Order(
            id=order_id,
            symbol=symbol,
            side=side,
            quantity=quantity,
            order_type=order_type,
            price=price,
            product=product,
            status=OrderStatus.PENDING,
            placed_time=ist_now(),
        )

        self.orders[order_id] = order

        # For market orders, fill immediately at current price (with slippage)
        if order_type == OrderType.MARKET:
            # In backtest, we'll fill at the next available candle close
            order.status = OrderStatus.OPEN

        return order

    def fill_order(self, order: Order, fill_price: float, fill_time: datetime) -> Trade:
        """Fill an order at given price."""
        fill_price = self._apply_slippage(fill_price, order.side)
        commission = self.commission

        order.status = OrderStatus.COMPLETE
        order.filled_quantity = order.quantity
        order.average_fill_price = fill_price
        order.updated_time = fill_time

        # Update cash
        trade_value = fill_price * order.quantity
        if order.side == OrderSide.BUY:
            self.cash -= trade_value + commission
        else:
            self.cash += trade_value - commission

        # Create trade record
        trade = Trade(
            id=order.id,
            symbol=order.symbol,
            side=order.side,
            quantity=order.quantity,
            entry_price=fill_price,
            exit_price=0,  # Will be set on exit
            entry_time=fill_time,
            commission=commission,
            strategy="NIFTY_TOP_GAINER_PE",
        )

        return trade

    def close_position(self, symbol: str, exit_price: float, exit_time: datetime) -> Optional[Trade]:
        """Close a position."""
        # Find open trade for this symbol
        open_trade = None
        for trade in self.trades:
            if trade.symbol == symbol and trade.exit_price == 0:
                open_trade = trade
                break

        if not open_trade:
            return None

        exit_price = self._apply_slippage(exit_price, OrderSide.SELL if open_trade.side == OrderSide.BUY else OrderSide.BUY)
        commission = self.commission

        # Get lot size from trade (default 250)
        lot_size = getattr(open_trade, 'lot_size', 250)

        trade_value = exit_price * open_trade.quantity * lot_size
        if open_trade.side == OrderSide.BUY:
            self.cash += trade_value - commission
            pnl = (exit_price - open_trade.entry_price) * open_trade.quantity * lot_size - open_trade.commission - commission
        else:
            self.cash -= trade_value + commission
            pnl = (open_trade.entry_price - exit_price) * open_trade.quantity * lot_size - open_trade.commission - commission

        open_trade.exit_price = exit_price
        open_trade.exit_time = exit_time
        open_trade.pnl = pnl
        open_trade.pnl_pct = (pnl / (open_trade.entry_price * open_trade.quantity * lot_size)) * 100 if open_trade.entry_price > 0 else 0
        open_trade.commission += commission

        return open_trade

    def get_position_value(self, symbol: str, current_price: float) -> float:
        """Get current position value."""
        for trade in self.trades:
            if trade.symbol == symbol and trade.exit_price == 0:
                if trade.side == OrderSide.BUY:
                    return (current_price - trade.entry_price) * trade.quantity
                else:
                    return (trade.entry_price - current_price) * trade.quantity
        return 0


class BacktestEngine:
    """
    Backtest engine for Nifty Top Gainer PE Strategy.
    """

    def __init__(
        self,
        data_loader: HistoricalDataLoader,
        initial_capital: float = 100000,
        commission: float = 20,
        slippage_pct: float = 0.05,
    ):
        self.data_loader = data_loader
        self.broker = SimulatedBroker(initial_capital, commission, slippage_pct)
        self.config = get_config()
        self.strategy_config = get_strategy_config()
        self.risk_config = get_risk_config()
        self.universe = self.config.universe.nifty_50

        # Strategy state
        self.state = StrategyState.INITIALIZING
        self.selected_symbol: str = ""
        self.first_candle: Optional[Candle] = None
        self.entry_order: Optional[Order] = None
        self.position_trade: Optional[Trade] = None
        self.entry_time: Optional[datetime] = None

        # Results
        self.result = BacktestResult(initial_capital=initial_capital)

    async def run(
        self,
        start_date: datetime,
        end_date: datetime,
    ) -> BacktestResult:
        """Run backtest from start_date to end_date."""
        print(f"[BACKTEST] Running from {start_date.date()} to {end_date.date()}")

        current_date = start_date
        while current_date <= end_date:
            if current_date.weekday() >= 5:  # Skip weekends
                current_date += timedelta(days=1)
                continue

            try:
                await self._run_day(current_date)
            except Exception as e:
                print(f"[BACKTEST] Error on {current_date.date()}: {e}")

            current_date += timedelta(days=1)

        self.result.trades = self.broker.trades
        self.result.calculate_metrics()
        return self.result

    async def _run_day(self, date: datetime) -> None:
        """Run strategy for a single day."""
        # 1. Get top gainer at pre-market (9:00 AM)
        pre_market_time = date.replace(hour=9, minute=0, second=0, microsecond=0)
        top_gainer = await self.data_loader.get_top_gainer(self.universe, pre_market_time)

        if not top_gainer:
            print(f"[BACKTEST] {date.date()}: No top gainer found")
            return

        self.selected_symbol = top_gainer.symbol
        print(f"[BACKTEST] {date.date()}: Top Gainer = {self.selected_symbol} ({top_gainer.change_pct:.2f}%)")

        # 2. Load 1-minute candles for the day (9:15 - 9:30 for signal, full day for exit)
        market_open = date.replace(hour=9, minute=15, second=0, microsecond=0)
        market_close = date.replace(hour=15, minute=30, second=0, microsecond=0)
        entry_window_end = date.replace(hour=9, minute=30, second=0, microsecond=0)

        candles = await self.data_loader.load_equity_candles(
            self.selected_symbol,
            "1minute",
            market_open,
            market_close,
        )

        if not candles:
            print(f"[BACKTEST] {date.date()}: No candle data")
            return

        # 3. Simulate the strategy
        await self._simulate_day(candles, market_open, entry_window_end, market_close)

    async def _simulate_day(
        self,
        candles: list[Candle],
        market_open: datetime,
        entry_window_end: datetime,
        market_close: datetime,
    ) -> None:
        """Simulate intraday strategy execution."""
        observation_end = market_open + timedelta(seconds=self.strategy_config.observation_seconds)
        max_hold_exit = None

        # Find first candle (9:15-9:16)
        first_candle = None
        for c in candles:
            if c.timestamp >= market_open and c.timestamp < market_open + timedelta(minutes=1):
                first_candle = c
                break

        if not first_candle:
            return

        self.first_candle = first_candle
        print(f"  First Candle: O={first_candle.open:.2f} H={first_candle.high:.2f} L={first_candle.low:.2f} C={first_candle.close:.2f}")

        # Wait for observation period (30 seconds)
        # Then monitor for break below open
        break_detected = False
        break_candle = None
        break_time = None

        for candle in candles:
            # Only consider candles after observation period and before entry window end
            if candle.timestamp < observation_end:
                continue
            if candle.timestamp > entry_window_end:
                break

            # Check if price broke below first candle open
            if candle.low < first_candle.open:
                break_detected = True
                break_candle = candle
                break_time = candle.timestamp
                print(f"  BREAK DETECTED at {break_time.strftime('%H:%M:%S')}: Low={candle.low:.2f} < Open={first_candle.open:.2f}")
                break

        if not break_detected:
            print(f"  No break detected by {entry_window_end.strftime('%H:%M')}")
            return

        # 4. Select option strike (nearest ATM PE)
        spot_price = break_candle.close  # Use break candle close as spot reference
        strike = round_to_strike(spot_price, 50)  # Nifty stocks typically 50 step
        expiry = get_current_expiry(break_time)
        option_symbol = f"{self.selected_symbol}{expiry.strftime('%y%b').upper()}{int(strike)}PE"

        print(f"  Entry: BUY {option_symbol} @ ~{spot_price:.2f} (Strike: {strike})")

        # Load option candles for the day
        option_candles = await self.data_loader.load_option_candles(
            option_symbol,
            "1minute",
            break_time,
            market_close,
        )

        if not option_candles:
            print(f"  No option data for {option_symbol}")
            return

        # 5. Enter position at next candle open after break
        entry_candle = None
        for oc in option_candles:
            if oc.timestamp >= break_time:
                entry_candle = oc
                break

        if not entry_candle:
            return

        entry_price = entry_candle.open
        qty = self._calculate_quantity(entry_price)

        # Get lot size for this stock (from config or default 250)
        lot_size = self.risk_config.lot_size_override or 250

        # Place entry order
        entry_order = self.broker.place_order(
            symbol=option_symbol,
            side=OrderSide.BUY,
            quantity=qty,
            order_type=OrderType.MARKET,
            product=ProductType.MIS,
        )

        entry_trade = self.broker.fill_order(entry_order, entry_price, entry_candle.timestamp)
        # Store lot_size on trade for P&L calculation
        entry_trade.lot_size = lot_size
        self.broker.trades.append(entry_trade)
        self.position_trade = entry_trade
        self.entry_time = entry_candle.timestamp
        max_hold_exit = self.entry_time + timedelta(minutes=self.strategy_config.max_hold_minutes)

        print(f"  ENTRY FILLED: {qty} lots @ {entry_price:.2f} at {self.entry_time.strftime('%H:%M:%S')}")

        # 6. Monitor for exit (profit target, 15 min, or 9:30 AM hard stop)
        profit_target = self.strategy_config.profit_target
        exit_time = min(max_hold_exit, entry_window_end)
        exit_candle = None
        profit_target_hit = False

        # Check each option candle for profit target
        for oc in option_candles:
            # Check profit target first
            if self.position_trade:
                current_price = oc.close
                entry_price = self.position_trade.entry_price
                qty = self.position_trade.quantity
                lot_size = getattr(self.position_trade, 'lot_size', 250)
                unrealized_pnl = (current_price - entry_price) * qty * lot_size

                if unrealized_pnl >= profit_target:
                    profit_target_hit = True
                    exit_candle = oc
                    print(f"  PROFIT TARGET HIT at {oc.timestamp.strftime('%H:%M:%S')}: Unrealized P&L = INR {unrealized_pnl:.2f} >= INR {profit_target:.0f}")
                    break

            # Check time-based exit
            if oc.timestamp >= exit_time:
                exit_candle = oc
                break

        # If no candle exactly at exit time, use the last available before market close
        if not exit_candle and option_candles:
            exit_candle = option_candles[-1]

        if exit_candle:
            exit_price = exit_candle.close
            closed_trade = self.broker.close_position(option_symbol, exit_price, exit_candle.timestamp)

            if closed_trade:
                exit_reason = "PROFIT TARGET" if profit_target_hit else ("TIME EXIT" if exit_candle.timestamp >= max_hold_exit else "HARD STOP 9:30")
                print(f"  EXIT ({exit_reason}): {closed_trade.quantity} lots @ {exit_price:.2f} at {exit_candle.timestamp.strftime('%H:%M:%S')} | P&L: {closed_trade.pnl:.2f}")

    def _calculate_quantity(self, entry_price: float) -> int:
        """Calculate position size based on risk."""
        risk_amount = self.risk_config.capital * (self.risk_config.risk_per_trade_pct / 100)
        # For options, approximate lot size
        lot_size = 250  # Default for Nifty options, stock options vary
        max_lots = int(risk_amount / (entry_price * lot_size))
        return max(1, min(max_lots, 10))  # Cap at 10 lots

    def print_summary(self) -> None:
        """Print backtest summary."""
        r = self.result
        print("\n" + "=" * 60)
        print("BACKTEST RESULTS")
        print("=" * 60)
        print(f"Period: {self.config.backtest.start_date} to {self.config.backtest.end_date}")
        print(f"Initial Capital: INR {r.initial_capital:,.0f}")
        print(f"Final Capital:   INR {r.final_capital:,.0f}")
        print(f"Total P&L:       INR {r.total_pnl:,.2f} ({r.total_return_pct:.2f}%)")
        print(f"Max Drawdown:    INR {r.max_drawdown:,.2f} ({r.max_drawdown_pct:.2f}%)")
        print(f"Win Rate:        {r.win_rate:.1f}% ({r.winning_trades}/{r.total_trades})")
        print(f"Avg Win:         INR {r.avg_win:,.2f}")
        print(f"Avg Loss:        INR {r.avg_loss:,.2f}")
        print(f"Profit Factor:   {r.profit_factor:.2f}")
        print(f"Sharpe Ratio:    {r.sharpe_ratio:.2f}")
        print(f"Avg Duration:    {r.avg_trade_duration_min:.1f} min")
        print("=" * 60)

        if r.trades:
            print("\nTRADE LOG:")
            print("-" * 100)
            print(f"{'Date':<12} {'Symbol':<25} {'Side':<4} {'Qty':>4} {'Entry':>8} {'Exit':>8} {'P&L':>10} {'Duration':>8}")
            print("-" * 100)
            for t in r.trades:
                date_str = t.entry_time.strftime("%Y-%m-%d") if t.entry_time else "N/A"
                print(f"{date_str:<12} {t.symbol:<25} {t.side.value:<4} {t.quantity:>4} {t.entry_price:>8.2f} {t.exit_price:>8.2f} {t.pnl:>10.2f} {t.duration_minutes:>7.1f}m")
            print("-" * 100)


async def run_backtest(
    start_date: str,
    end_date: str,
    initial_capital: float = 100000,
    data_source: str = "MOCK",
    commission: float = 20,
    slippage_pct: float = 0.05,
    save_json: str = None,
) -> BacktestResult:
    """Run backtest with given parameters."""
    start = datetime.strptime(start_date, "%Y-%m-%d")
    end = datetime.strptime(end_date, "%Y-%m-%d")

    loader = create_data_loader(data_source)
    engine = BacktestEngine(loader, initial_capital, commission, slippage_pct)

    result = await engine.run(start, end)
    engine.print_summary()

    if save_json:
        import json
        from pathlib import Path
        output = {
            "start_date": start_date,
            "end_date": end_date,
            "initial_capital": result.initial_capital,
            "final_capital": result.final_capital,
            "total_pnl": result.total_pnl,
            "total_pnl_pct": result.total_return_pct,
            "max_drawdown": result.max_drawdown,
            "max_drawdown_pct": result.max_drawdown_pct,
            "win_rate": result.win_rate,
            "profit_factor": result.profit_factor,
            "total_trades": result.total_trades,
            "sharpe_ratio": result.sharpe_ratio,
            "avg_trade_duration_min": result.avg_trade_duration_min,
            "daily_pnl": result.daily_pnl,
            "trades": [
                {
                    "id": t.id,
                    "symbol": t.symbol,
                    "side": t.side.value,
                    "quantity": t.quantity,
                    "entry_price": t.entry_price,
                    "exit_price": t.exit_price,
                    "entry_time": t.entry_time.isoformat() if t.entry_time else None,
                    "exit_time": t.exit_time.isoformat() if t.exit_time else None,
                    "pnl": t.pnl,
                    "pnl_pct": t.pnl_pct,
                    "commission": t.commission,
                    "duration_minutes": t.duration_minutes,
                    "strategy": t.strategy,
                    "Date": t.entry_time.strftime("%Y-%m-%d") if t.entry_time else "",
                    "Exit Time": t.exit_time.strftime("%H:%M:%S") if t.exit_time else "",
                    "Duration": f"{t.duration_minutes:.1f}m",
                }
                for t in result.trades
            ],
        }
        Path(save_json).write_text(json.dumps(output, indent=2))
        print(f"[BACKTEST] Results saved to {save_json}")

    return result


