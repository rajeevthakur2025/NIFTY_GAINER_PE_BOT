"""
Custom exceptions for the strategy.
"""


class StrategyError(Exception):
    """Base exception for strategy errors."""
    pass


class ConfigurationError(StrategyError):
    """Configuration related errors."""
    pass


class BrokerError(StrategyError):
    """Broker API related errors."""
    pass


class AuthenticationError(BrokerError):
    """Authentication/authorization errors."""
    pass


class InsufficientMarginError(BrokerError):
    """Insufficient margin for order."""
    pass


class OrderError(BrokerError):
    """Order placement/execution errors."""
    pass


class OrderRejectedError(OrderError):
    """Order rejected by exchange/broker."""
    pass


class OrderTimeoutError(OrderError):
    """Order not filled within timeout."""
    pass


class DataError(StrategyError):
    """Market data related errors."""
    pass


class DataUnavailableError(DataError):
    """Requested data not available."""
    pass


class WebSocketError(DataError):
    """WebSocket connection errors."""
    pass


class RiskLimitExceededError(StrategyError):
    """Risk management limit exceeded."""
    pass


class DailyLossLimitExceededError(RiskLimitExceededError):
    """Daily loss limit exceeded."""
    pass


class PositionLimitExceededError(RiskLimitExceededError):
    """Position size limit exceeded."""
    pass


class MarketClosedError(StrategyError):
    """Market is closed."""
    pass


class InvalidSymbolError(StrategyError):
    """Invalid trading symbol."""
    pass


class NoLiquidityError(StrategyError):
    """Insufficient liquidity for instrument."""
    pass


