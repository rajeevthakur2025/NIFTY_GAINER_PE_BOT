"""
Custom Exceptions
=================

All mStock SDK exceptions inherit from MStockError for easy catching.
"""

from typing import Optional, Any


class MStockError(Exception):
    """Base exception for all mStock SDK errors."""

    def __init__(self, message: str, details: Optional[dict] = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}

    def __str__(self) -> str:
        if self.details:
            return f"{self.message} | Details: {self.details}"
        return self.message


class AuthenticationError(MStockError):
    """Raised when authentication fails or token is invalid/expired."""

    def __init__(self, message: str = "Authentication failed", details: Optional[dict] = None):
        super().__init__(message, details)


class APIError(MStockError):
    """Raised when API returns an error response."""

    def __init__(
        self,
        message: str = "API request failed",
        status_code: Optional[int] = None,
        error_code: Optional[str] = None,
        response_data: Optional[dict] = None,
    ):
        details = {"status_code": status_code}
        if error_code:
            details["error_code"] = error_code
        if response_data:
            details["response"] = response_data
        super().__init__(message, details)
        self.status_code = status_code
        self.error_code = error_code
        self.response_data = response_data


class NetworkError(MStockError):
    """Raised when network communication fails."""

    def __init__(self, message: str = "Network error", original_error: Optional[Exception] = None):
        details = {}
        if original_error:
            details["original_error"] = str(original_error)
            details["original_type"] = type(original_error).__name__
        super().__init__(message, details)
        self.original_error = original_error


class RateLimitError(APIError):
    """Raised when API rate limit is exceeded."""

    def __init__(
        self,
        message: str = "Rate limit exceeded",
        retry_after: Optional[int] = None,
        details: Optional[dict] = None,
    ):
        d = details or {}
        if retry_after:
            d["retry_after_seconds"] = retry_after
        super().__init__(message, status_code=429, details=d)
        self.retry_after = retry_after


class ValidationError(MStockError):
    """Raised when request validation fails."""

    def __init__(self, message: str = "Validation error", field: Optional[str] = None, value: Optional[Any] = None):
        details = {}
        if field:
            details["field"] = field
        if value is not None:
            details["value"] = value
        super().__init__(message, details)
        self.field = field
        self.value = value


class TokenExpiredError(AuthenticationError):
    """Raised when access token has expired and needs refresh."""

    def __init__(self, message: str = "Access token expired"):
        super().__init__(message)


class InstrumentNotFoundError(MStockError):
    """Raised when requested instrument is not found."""

    def __init__(self, symbol: str, exchange: Optional[str] = None):
        message = f"Instrument not found: {symbol}"
        if exchange:
            message += f" (exchange: {exchange})"
        super().__init__(message, {"symbol": symbol, "exchange": exchange})
        self.symbol = symbol
        self.exchange = exchange


class OrderError(APIError):
    """Raised when order placement/modification/cancellation fails."""

    def __init__(
        self,
        message: str = "Order operation failed",
        order_id: Optional[str] = None,
        status_code: Optional[int] = None,
        error_code: Optional[str] = None,
        response_data: Optional[dict] = None,
    ):
        details = {"status_code": status_code}
        if order_id:
            details["order_id"] = order_id
        if error_code:
            details["error_code"] = error_code
        if response_data:
            details["response"] = response_data
        super().__init__(message, details=details)
        self.order_id = order_id


class WebSocketError(MStockError):
    """Raised when WebSocket connection fails."""

    def __init__(self, message: str = "WebSocket error", code: Optional[int] = None, reason: Optional[str] = None):
        details = {}
        if code is not None:
            details["close_code"] = code
        if reason:
            details["close_reason"] = reason
        super().__init__(message, details)
        self.code = code
        self.reason = reason