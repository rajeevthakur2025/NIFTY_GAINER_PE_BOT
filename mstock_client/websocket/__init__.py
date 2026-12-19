"""
WebSocket Package
=================

Exports the WebSocket client for real-time market data.
"""

from .client import MStockWebSocket, create_websocket

__all__ = [
    "MStockWebSocket",
    "create_websocket",
]