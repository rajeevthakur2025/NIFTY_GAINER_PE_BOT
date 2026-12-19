"""
Holding Endpoints
=================

Holding management endpoints.
"""

from typing import List
from .base import BaseEndpoint
from ..models import Holding
from ..constants import Endpoints


class HoldingEndpoints(BaseEndpoint):
    """Holding management endpoints."""

    def get_holdings(self) -> List[Holding]:
        """Get all holdings."""
        resp = self.client.get(Endpoints.HOLDINGS)
        holdings = []
        for item in resp.data or []:
            try:
                holdings.append(Holding.from_api_response(item))
            except Exception as e:
                self.client.logger.warning("Failed to parse holding: %s", e)
        return holdings

    def get_holding_by_symbol(self, symbol: str) -> List[Holding]:
        """Get holdings filtered by symbol."""
        all_holdings = self.get_holdings()
        return [h for h in all_holdings if h.symbol == symbol]

    def get_total_holding_value(self) -> float:
        """Get total value of all holdings."""
        holdings = self.get_holdings()
        return sum(h.ltp * h.quantity for h in holdings)

    def get_total_holding_pnl(self) -> float:
        """Get total P&L of all holdings."""
        holdings = self.get_holdings()
        return sum(h.pnl for h in holdings)