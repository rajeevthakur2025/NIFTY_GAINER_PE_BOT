"""
Unit Tests - Order Endpoints
============================

Tests for order management endpoints.
"""

import pytest
from unittest.mock import Mock, patch
from mstock_client.endpoints.orders import OrderEndpoints
from mstock_client.client import MStockClient
from mstock_client.config import MStockConfig
from mstock_client.exceptions import OrderError, ValidationError


class TestOrderEndpoints:
    """Tests for OrderEndpoints."""

    @pytest.fixture
    def config(self):
        return MStockConfig(
            api_key="test_key",
            user_id="TEST123",
            password="test_password",
            totp_secret="TEST_SECRET",
        )

    @pytest.fixture
    def client(self, config):
        with patch("mstock_client.client.requests.Session"):
            client = MStockClient(config=config)
            client.session = Mock()
            yield client

    @pytest.fixture
    def orders(self, client):
        return OrderEndpoints(client)

    def test_place_order_success(self, orders, client):
        """Test successful order placement."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {"orderid": "ORD123456"}
        }
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        order_data = {
            "variety": "regular",
            "tradingsymbol": "RELIANCE",
            "exchange": "NSE",
            "transactiontype": "BUY",
            "ordertype": "LIMIT",
            "quantity": "10",
            "producttype": "CNC",
            "duration": "DAY",
            "price": "2500",
            "triggerprice": "0",
        }

        order_id = orders.place_order(order_data)

        assert order_id == "ORD123456"

    def test_place_order_missing_field(self, orders):
        """Test place order with missing required field."""
        order_data = {
            "variety": "regular",
            "tradingsymbol": "RELIANCE",
            # Missing exchange, transactiontype, etc.
        }

        with pytest.raises(ValidationError) as exc_info:
            orders.place_order(order_data)

        assert "exchange" in str(exc_info.value.field) or "Missing required" in str(exc_info.value)

    def test_place_order_no_order_id(self, orders, client):
        """Test place order with no order ID in response."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {}
        }
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        order_data = {
            "variety": "regular", "tradingsymbol": "RELIANCE", "exchange": "NSE",
            "transactiontype": "BUY", "ordertype": "LIMIT", "quantity": "10",
            "producttype": "CNC", "duration": "DAY", "price": "2500", "triggerprice": "0",
        }

        with pytest.raises(OrderError):
            orders.place_order(order_data)

    def test_modify_order(self, orders, client):
        """Test order modification."""
        client.put = Mock(return_value=Mock(data={"orderid": "ORD123456"}))

        new_id = orders.modify_order("ORD123", {"price": "2550"})

        assert new_id == "ORD123456"
        client.put.assert_called_once_with("/orders/regular/ORD123", json={"price": "2550"})

    def test_cancel_order(self, orders, client):
        """Test order cancellation."""
        client.delete = Mock(return_value=Mock(is_success=True))

        result = orders.cancel_order("ORD123")

        assert result is True
        client.delete.assert_called_once_with(
            "/orders/regular/ORD123",
            json={"variety": "NORMAL", "orderid": "ORD123"},
        )

    def test_get_orders(self, orders, client):
        """Test getting all orders."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": [{
                "orderid": "ORD123",
                "exchange": "NSE",
                "tradingsymbol": "RELIANCE",
                "symboltoken": "2885",
                "transactiontype": "BUY",
                "ordertype": "LIMIT",
                "producttype": "CNC",
                "variety": "regular",
                "quantity": 10,
                "price": 2500,
                "triggerprice": 0,
                "status": "COMPLETE",
                "filled_quantity": 10,
                "pending_quantity": 0,
                "average_price": 2500,
            }]
        }
        resp.raise_for_status = Mock()
        client.get.return_value = resp

        order_list = orders.get_orders()

        assert len(order_list) == 1
        assert order_list[0].order_id == "ORD123"

    def test_get_order(self, orders, client):
        """Test getting specific order."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": [{
                "orderid": "ORD123",
                "exchange": "NSE",
                "tradingsymbol": "RELIANCE",
                "symboltoken": "2885",
                "transactiontype": "BUY",
                "ordertype": "LIMIT",
                "producttype": "CNC",
                "variety": "regular",
                "quantity": 10,
                "price": 2500,
                "triggerprice": 0,
                "status": "COMPLETE",
                "filled_quantity": 10,
                "pending_quantity": 0,
                "average_price": 2500,
            }, {
                "orderid": "ORD124",
                "exchange": "NSE",
                "tradingsymbol": "TCS",
                "symboltoken": "11536",
                "transactiontype": "SELL",
                "ordertype": "MARKET",
                "producttype": "CNC",
                "variety": "regular",
                "quantity": 5,
                "price": 0,
                "triggerprice": 0,
                "status": "OPEN",
                "filled_quantity": 0,
                "pending_quantity": 5,
                "average_price": 0,
            }]
        }
        resp.raise_for_status = Mock()
        client.get.return_value = resp

        order = orders.get_order("ORD123")

        assert order is not None
        assert order.order_id == "ORD123"
        assert order.trading_symbol == "RELIANCE"

    def test_get_order_not_found(self, orders, client):
        """Test getting non-existent order."""
        resp = Mock()
        resp.json.return_value = {"status": True, "data": []}
        resp.raise_for_status = Mock()
        client.get.return_value = resp

        order = orders.get_order("ORD999")

        assert order is None

    def test_get_trades(self, orders, client):
        """Test getting trade book."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": [{
                "tradeid": "TRD123",
                "orderid": "ORD123",
                "tradingsymbol": "RELIANCE",
                "exchange": "NSE",
                "transactiontype": "BUY",
                "quantity": 10,
                "price": 2500,
                "tradetime": "2026-12-09 10:30:00",
            }]
        }
        resp.raise_for_status = Mock()
        client.get.return_value = resp

        trades = orders.get_trades()

        assert len(trades) == 1
        assert trades[0]["tradeid"] == "TRD123"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])