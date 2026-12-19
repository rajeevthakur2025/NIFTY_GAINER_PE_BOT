"""
Position Endpoints
==================

Position management endpoints.
"""

from typing import List
from .base import BaseEndpoint
from ..models import Position
from ..constants import Endpoints


class PositionEndpoints(BaseEndpoint):
    """Position management endpoints."""

    def get_positions(self) -> List[Position]:
        """Get current positions."""
        resp = self.client.get(Endpoints.POSITIONS)
        positions = []
        for item in (resp.data or {}).get("net", []):
            try:
                positions.append(Position.from_api_response(item))
            except Exception as e:
                self.client.logger.warning("Failed to parse position: %s", e)
        return positions

    def get_day_positions(self) -> List[Position]:
        """Get day positions."""
        resp = self.client.get(Endpoints.POSITIONS)
        positions = []
        for item in (resp.data or {}).get("day", []):
            try:
                positions.append(Position.from_api_response(item))
            except Exception as e:
                self.client.logger.warning("Failed to parse day position: %s", e)
        return positions

    def get_position_by_symbol(self, symbol: str) -> List[Position]:
        """Get positions filtered by symbol."""
        all_positions = self.get_positions()
        return [p for p in all_positions if p.symbol == symbol]

    def get_total_pnl(self) -> float:
        """Get total P&L across all positions."""
        positions = self.get_positions()
        return sum(p.pnl for p in positions)

    def get_total_m2m(self) -> float:
        """Get total M2M across all positions."""
        positions = self.get_positions()
        return sum(p.m2m for p in positions)