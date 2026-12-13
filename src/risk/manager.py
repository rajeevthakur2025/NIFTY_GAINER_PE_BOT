"""
Risk Manager - Pre-trade checks, position sizing, daily limits.
"""
from __future__ import annotations

from datetime import datetime, date
from typing import Optional
from decimal import Decimal

from src.core import (
    Order,
    OrderSide,
    ProductType,
    Position,
    Trade,
    RiskConfig,
    DailyLossLimitExceededError,
    PositionLimitExceededError,
    InsufficientMarginError,
    MarketClosedError,
    is_market_open,
    market_open_today,
    ist_now,
)
from src.core.config import get_risk_config, get_config


class RiskManager:
    """
    Manages all risk controls for the strategy.
    """

    def __init__(self):
        self.config = get_config()
        self.risk_config = get_risk_config()

        # Daily tracking
        self._daily_pnl: float = 0.0
        self._daily_trades: int = 0
        self._daily_date: date = ist_now().date()
        self._positions: dict[str, Position] = {}

    def reset_daily(self) -> None:
        """Reset daily counters (call at start of each trading day)."""
        today = ist_now().date()
        if today != self._daily_date:
            self._daily_pnl = 0.0
            self._daily_trades = 0
            self._daily_date = today

    # ==================== PRE-TRADE CHECKS ====================

    def can_place_trade(self, order: Order) -> tuple[bool, Optional[str]]:
        """
        Check if a new trade can be placed.
        Returns (allowed, reason_if_blocked).
        """
        self.reset_daily()

        # 1. Market hours check
        if not is_market_open():
            return False, "Market is closed"

        # 2. Entry window check (must be before 9:30 AM for this strategy)
        entry_cutoff = market_open_today().replace(hour=9, minute=30)
        if ist_now() > entry_cutoff:
            return False, "Past entry window (9:30 AM)"

        # 3. Daily trade limit
        if self._daily_trades >= self.risk_config.max_trades_per_day:
            return False, f"Daily trade limit reached ({self.risk_config.max_trades_per_day})"

        # 4. Daily loss limit
        if self._daily_pnl <= -self.risk_config.max_daily_loss:
            return False, f"Daily loss limit exceeded: {self._daily_pnl:.2f}"

        # 5. No existing position for this strategy
        if self._has_open_position():
            return False, "Already have an open position"

        # 6. Position size check
        estimated_value = self._estimate_position_value(order)
        if estimated_value > self.risk_config.max_position_value:
            return False, f"Position value {estimated_value:.0f} exceeds max {self.risk_config.max_position_value:.0f}"

        # 7. Margin check (for live trading)
        # This would check broker margins in real implementation

        return True, None

    def _has_open_position(self) -> bool:
        """Check if strategy has any open position."""
        for pos in self._positions.values():
            if pos.quantity != 0:
                return True
        return False

    def _estimate_position_value(self, order: Order) -> float:
        """Estimate position value for an order."""
        return order.price * order.quantity if order.price > 0 else 0

    # ==================== POSITION SIZING ====================

    def calculate_quantity(
        self,
        entry_price: float,
        stop_loss_price: Optional[float] = None,
    ) -> int:
        """
        Calculate position size based on risk parameters.

        Uses fixed fractional position sizing:
        - Risk per trade = capital * risk_pct%
        - If stop loss provided: qty = risk_amount / (entry - stop_loss) * lot_size
        - If no stop loss: qty = risk_amount / (entry_price * lot_size)
        """
        risk_amount = self.risk_config.capital * (self.risk_config.risk_per_trade_pct / 100)

        if stop_loss_price and stop_loss_price < entry_price:
            risk_per_lot = (entry_price - stop_loss_price) * 250  # Default lot size
        else:
            risk_per_lot = entry_price * 250 * 0.05  # Assume 5% risk per lot

        if risk_per_lot <= 0:
            return 1

        qty = int(risk_amount / risk_per_lot)
        return max(1, min(qty, 10))  # Cap at 10 lots

    # ==================== POST-TRADE UPDATES ====================

    def on_trade_filled(self, trade: Trade) -> None:
        """Update risk metrics when a trade is filled."""
        if trade.side == OrderSide.BUY:
            self._daily_trades += 1

        # Update position tracking
        pos_key = f"{trade.symbol}_MIS"
        if pos_key not in self._positions:
            self._positions[pos_key] = Position(
                symbol=trade.symbol,
                quantity=0,
                average_price=0,
                product=ProductType.MIS,
                side=trade.side,
            )

        pos = self._positions[pos_key]
        if trade.side == OrderSide.BUY:
            pos.quantity += trade.quantity
            pos.average_price = trade.entry_price
            pos.entry_time = trade.entry_time
        else:
            pos.quantity -= trade.quantity
            if pos.quantity == 0:
                pos.average_price = 0

    def on_trade_closed(self, trade: Trade) -> None:
        """Update risk metrics when a trade is closed."""
        self._daily_pnl += trade.pnl

        # Clear position
        pos_key = f"{trade.symbol}_MIS"
        if pos_key in self._positions:
            self._positions[pos_key].quantity = 0
            self._positions[pos_key].average_price = 0

    def update_unrealized_pnl(self, symbol: str, current_price: float) -> float:
        """Update and return unrealized P&L for a position."""
        pos_key = f"{symbol}_MIS"
        pos = self._positions.get(pos_key)

        if not pos or pos.quantity == 0:
            return 0.0

        if pos.side == OrderSide.BUY:
            unrealized = (current_price - pos.average_price) * pos.quantity
        else:
            unrealized = (pos.average_price - current_price) * pos.quantity

        pos.unrealized_pnl = unrealized
        return unrealized

    # ==================== GETTERS ====================

    @property
    def daily_pnl(self) -> float:
        return self._daily_pnl

    @property
    def daily_trades(self) -> int:
        return self._daily_trades

    @property
    def remaining_daily_loss(self) -> float:
        return self.risk_config.max_daily_loss + self._daily_pnl

    @property
    def remaining_trades(self) -> int:
        return max(0, self.risk_config.max_trades_per_day - self._daily_trades)

    def get_position(self, symbol: str) -> Optional[Position]:
        return self._positions.get(f"{symbol}_MIS")

    def get_all_positions(self) -> list[Position]:
        return [p for p in self._positions.values() if p.quantity != 0]

    def can_open_new_position(self) -> tuple[bool, str]:
        """Quick check if a new position can be opened."""
        self.reset_daily()

        if self._daily_trades >= self.risk_config.max_trades_per_day:
            return False, f"Daily trade limit reached ({self._daily_trades}/{self.risk_config.max_trades_per_day})"

        if self._daily_pnl <= -self.risk_config.max_daily_loss:
            return False, f"Daily loss limit hit: {self._daily_pnl:.2f}"

        if not is_market_open():
            return False, "Market closed"

        if self._has_open_position():
            return False, "Existing open position"

        return True, "OK"

    def get_risk_summary(self) -> dict:
        """Get current risk status summary."""
        return {
            "daily_pnl": self._daily_pnl,
            "daily_trades": self._daily_trades,
            "max_daily_loss": self.risk_config.max_daily_loss,
            "max_trades_per_day": self.risk_config.max_trades_per_day,
            "remaining_loss_capacity": self.remaining_daily_loss,
            "remaining_trades": self.remaining_trades,
            "open_positions": len(self.get_all_positions()),
            "can_trade": self.can_open_new_position()[0],
        }


# Singleton instance
_risk_manager: Optional[RiskManager] = None


def get_risk_manager() -> RiskManager:
    """Get singleton risk manager instance."""
    global _risk_manager
    if _risk_manager is None:
        _risk_manager = RiskManager()
    return _risk_manager


def reset_risk_manager() -> None:
    """Reset risk manager (for testing or new day)."""
    global _risk_manager
    _risk_manager = RiskManager()


