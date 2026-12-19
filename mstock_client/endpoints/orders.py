"""
Order Endpoints
===============

Order management endpoints.
"""

from typing import Dict, List, Optional
from urllib.parse import quote
from .base import BaseEndpoint
from ..models import Order
from ..constants import Endpoints
from ..exceptions import OrderError, ValidationError


class OrderEndpoints(BaseEndpoint):
    """Order management endpoints."""

    def place_order(self, order_data: Dict) -> str:
        """Place a new order.

        Args:
            order_data: Order parameters with required fields:
                - variety: regular, co, bo, amo
                - tradingsymbol: Trading symbol
                - exchange: NSE, NFO, etc.
                - transactiontype: BUY, SELL
                - ordertype: MARKET, LIMIT, SL, SLM
                - quantity: Order quantity
                - producttype: CNC, MIS, NRML, CO, BO
                - duration: DAY, IOC
                - price: Order price
                - triggerprice: Trigger price (for SL/SLM)

        Returns:
            Order ID.
        """
        required = [
            "variety", "tradingsymbol", "exchange", "transactiontype", "ordertype",
            "quantity", "producttype", "duration", "price", "triggerprice"
        ]
        for field in required:
            if field not in order_data:
                raise ValidationError(f"Missing required field: {field}", field=field)

        resp = self.client.post(Endpoints.PLACE_ORDER, json=order_data)
        order_id = (resp.data or {}).get("orderid")
        if not order_id:
            raise OrderError("No order ID in response", response_data=resp.raw_response)
        return str(order_id)

    def modify_order(self, order_id: str, order_data: Dict) -> str:
        """Modify an existing regular order by its broker order ID."""
        endpoint = f"{Endpoints.MODIFY_ORDER}/{quote(str(order_id), safe='')}"
        resp = self.client.put(endpoint, json=order_data)
        new_order_id = (resp.data or {}).get("orderid")
        if not new_order_id:
            raise OrderError("No order ID in modify response", order_id=order_id, response_data=resp.raw_response)
        return str(new_order_id)

    def cancel_order(self, order_id: str, variety: str = "NORMAL") -> bool:
        """Cancel an existing regular order using its broker order ID."""
        endpoint = f"{Endpoints.CANCEL_ORDER}/{quote(str(order_id), safe='')}"
        payload = {"variety": variety, "orderid": order_id}
        resp = self.client.delete(endpoint, json=payload)
        return resp.is_success

    def get_orders(self) -> List[Order]:
        """Get all orders."""
        resp = self.client.get(Endpoints.ORDER_BOOK)
        orders = []
        for item in resp.data or []:
            try:
                orders.append(Order.from_api_response(item))
            except Exception as e:
                self.client.logger.warning("Failed to parse order: %s", e)
        return orders

    def get_order(self, order_id: str) -> Optional[Order]:
        """Get specific order."""
        orders = self.get_orders()
        for order in orders:
            if order.order_id == order_id:
                return order
        return None

    def get_trades(self, from_date: str = "", to_date: str = "") -> List[Dict]:
        """Get trade book for a date range."""
        from datetime import date

        today = date.today().isoformat()
        payload = {
            "fromdate": from_date or today,
            "todate": to_date or today,
        }
        resp = self.client.post(Endpoints.TRADE_BOOK, json=payload)
        return resp.data or []