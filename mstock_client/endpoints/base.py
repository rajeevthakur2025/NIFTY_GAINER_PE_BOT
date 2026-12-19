"""
Base Endpoint Class
===================

Base class for all endpoint modules.
"""

from typing import Any
from ..client import MStockClient


class BaseEndpoint:
    """Base class for endpoint modules."""

    def __init__(self, client: MStockClient):
        self.client = client

    def _request(self, method: str, endpoint: str, **kwargs) -> Any:
        """Delegate to client's request method."""
        return self.client._request(method, endpoint, **kwargs)