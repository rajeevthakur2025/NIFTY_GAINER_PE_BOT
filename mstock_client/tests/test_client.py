"""
Unit Tests - Client
===================

Tests for MStockClient core functionality.
"""

import pytest
from unittest.mock import Mock, patch, MagicMock
from mstock_client import MStockClient, MStockConfig
from mstock_client.exceptions import AuthenticationError, ValidationError, NetworkError
from mstock_client.models import Quote, Order, Position, FundSummary


class TestMStockClient:
    """Tests for MStockClient."""

    @pytest.fixture
    def config(self):
        """Test configuration."""
        return MStockConfig(
            api_key="test_key",
            user_id="TEST123",
            password="test_password",
            totp_secret="TEST_SECRET",
            access_token="test_token",
            timeout=5,
            max_retries=1,
        )

    @pytest.fixture
    def client(self, config):
        """Client with mocked session."""
        with patch("mstock_client.client.requests.Session") as mock_session:
            client = MStockClient(config=config)
            client.session = mock_session.return_value
            yield client

    def test_init(self, config):
        """Test client initialization."""
        client = MStockClient(config=config)
        assert client.config == config
        assert client.session is not None

    def test_default_websocket_url_matches_mstock_feed(self, config):
        """The default feed URL matches the endpoint used by the app."""
        from mstock_client.utils import build_ws_url

        assert config.ws_base_url == "wss://ws.mstock.trade"
        assert build_ws_url("api-key", "access-token") == (
            "wss://ws.mstock.trade?API_KEY=api-key&ACCESS_TOKEN=access-token"
        )

    def test_login_success(self, client):
        """Test successful login."""
        # Mock password login response
        login_resp = Mock()
        login_resp.json.return_value = {
            "status": True,
            "data": {"refreshToken": "refresh_123"}
        }
        login_resp.raise_for_status = Mock()

        # Mock TOTP verification response
        totp_resp = Mock()
        totp_resp.json.return_value = {
            "status": True,
            "data": {
                "jwtToken": "jwt_123",
                "refreshToken": "refresh_456",
                "feedToken": "feed_123",
                "ClientName": "Test User",
                "ClientId": "TEST123",
                "exchanges": ["NSE", "NFO"]
            }
        }
        totp_resp.raise_for_status = Mock()

        client.session.post.side_effect = [login_resp, totp_resp]

        with patch("mstock_client.auth.generate_totp", return_value="123456"):
            tokens = client.login("TEST_SECRET")

        assert tokens.jwt_token == "jwt_123"
        assert tokens.refresh_token == "refresh_456"
        assert tokens.feed_token == "feed_123"
        assert tokens.client_name == "Test User"
        assert client.is_authenticated

    def test_login_failure(self, client):
        """Test login failure."""
        login_resp = Mock()
        login_resp.json.return_value = {
            "status": False,
            "message": "Invalid credentials"
        }
        login_resp.raise_for_status = Mock()
        client.session.post.return_value = login_resp

        with pytest.raises(AuthenticationError):
            client.login("TEST_SECRET")

    def test_get_quote_success(self, client):
        """Test getting single quote."""
        # Mock instrument cache
        from mstock_client.models import Instrument
        client._instruments_loaded = True
        client._token_to_instrument = {
            "26000": Instrument(
                token="26000",
                symbol="NIFTY",
                name="NIFTY 50",
                expiry="",
                strike="",
                lot_size="1",
                instrument_type="IDX",
                exchange_segment="NSE",
                tick_size="0.05"
            )
        }
        client._symbol_index = {"NIFTY": [client._token_to_instrument["26000"]]}

        # Mock quote response
        quote_resp = Mock()
        quote_resp.json.return_value = {
            "status": True,
            "data": {
                "fetched": [{
                    "exchange": "NSE",
                    "tradingSymbol": "NIFTY 50",
                    "symbolToken": "26000",
                    "ltp": 25607.25,
                    "open": 25500,
                    "high": 25650,
                    "low": 25480,
                    "close": 25590,
                    "volume": 125000
                }],
                "unfetched": []
            }
        }
        quote_resp.raise_for_status = Mock()
        client.session.post.return_value = quote_resp

        quote = client.get_quote("NIFTY", "NSE")

        assert isinstance(quote, Quote)
        assert quote.ltp == 25607.25
        assert quote.trading_symbol == "NIFTY 50"

    def test_get_quote_instrument_not_found(self, client):
        """Test quote for unknown instrument."""
        client._instruments_loaded = True
        client._token_to_instrument = {}
        client._symbol_index = {}

        with pytest.raises(Exception):  # InstrumentNotFoundError
            client.get_quote("UNKNOWN", "NSE")

    def test_get_orders(self, client):
        """Test getting orders."""
        orders_resp = Mock()
        orders_resp.json.return_value = {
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
                "average_price": 2500
            }]
        }
        orders_resp.raise_for_status = Mock()
        client.session.get.return_value = orders_resp

        orders = client.get_orders()

        assert len(orders) == 1
        assert orders[0].order_id == "ORD123"
        assert orders[0].trading_symbol == "RELIANCE"

    def test_get_positions(self, client):
        """Test getting positions."""
        pos_resp = Mock()
        pos_resp.json.return_value = {
            "status": True,
            "data": {
                "net": [{
                    "tradingsymbol": "NIFTY26DEC25000CE",
                    "symboltoken": "58875",
                    "exchange": "NFO",
                    "producttype": "NRML",
                    "netqty": 75,
                    "buyqty": 75,
                    "sellqty": 0,
                    "buyprice": 150,
                    "sellprice": 0,
                    "netprice": 150,
                    "ltp": 160,
                    "pnl": 750,
                    "m2m": 750,
                    "daybuyqty": 0,
                    "daysellqty": 0,
                    "daybuyprice": 0,
                    "daysellprice": 0,
                    "daypnl": 0
                }]
            }
        }
        pos_resp.raise_for_status = Mock()
        client.session.get.return_value = pos_resp

        positions = client.get_positions()

        assert len(positions) == 1
        assert positions[0].symbol == "NIFTY26DEC25000CE"
        assert positions[0].quantity == 75
        assert positions[0].pnl == 750

    def test_get_fund_summary(self, client):
        """Test getting fund summary."""
        fund_resp = Mock()
        fund_resp.json.return_value = {
            "status": True,
            "data": {
                "equity": 500000,
                "commodity": 0,
                "used_margin": 125000,
                "available_margin": 375000,
                "span_margin": 100000,
                "exposure_margin": 25000
            }
        }
        fund_resp.raise_for_status = Mock()
        client.session.get.return_value = fund_resp

        funds = client.get_fund_summary()

        assert isinstance(funds, FundSummary)
        assert funds.equity == 500000
        assert funds.available_margin == 375000

    def test_place_order(self, client):
        """Test placing order."""
        order_resp = Mock()
        order_resp.json.return_value = {
            "status": True,
            "data": {"orderid": "ORD123456"}
        }
        order_resp.raise_for_status = Mock()
        client.session.post.return_value = order_resp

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

        order_id = client.place_order(order_data)

        assert order_id == "ORD123456"

    def test_place_order_missing_field(self, client):
        """Test place order with missing required field."""
        order_data = {
            "variety": "regular",
            "tradingsymbol": "RELIANCE",
            # missing exchange, transactiontype, etc.
        }

        with pytest.raises(ValidationError):
            client.place_order(order_data)

    def test_logout(self, client):
        """Test logout."""
        client.auth._tokens = Mock()
        client.auth._tokens.jwt_token = "test_jwt"

        logout_resp = Mock()
        logout_resp.status_code = 200
        client.session.get.return_value = logout_resp

        result = client.logout()

        assert result is True
        assert client.auth._tokens is None


class TestRequestRetry:
    """Tests for request retry logic."""

    @pytest.fixture
    def config(self):
        """Test configuration."""
        return MStockConfig(
            api_key="test_key",
            user_id="TEST123",
            password="test_password",
            totp_secret="TEST_SECRET",
            access_token="test_token",
            timeout=5,
            max_retries=1,
        )

    @pytest.fixture
    def client(self, config):
        """Client with mocked session."""
        with patch("mstock_client.client.requests.Session") as mock_session:
            client = MStockClient(config=config)
            client.session = mock_session.return_value
            yield client

    def test_retry_on_timeout(self, client):
        """Test retry on timeout."""
        import requests
        client.session.request.side_effect = [
            requests.Timeout(),
            Mock(json=lambda: {"status": True, "data": {}})
        ]

        # Should retry once and succeed
        client.config.max_retries = 1
        result = client._request("GET", "/test", retry=True)

        assert result.is_success
        assert client.session.request.call_count == 2

    def test_max_retries_exceeded(self, client):
        """Test max retries exceeded."""
        import requests
        client.session.request.side_effect = requests.Timeout()
        client.config.max_retries = 2

        with pytest.raises(NetworkError):
            client._request("GET", "/test", retry=True)

        assert client.session.request.call_count == 3  # initial + 2 retries


class TestConfig:
    """Tests for configuration."""

    def test_config_validation(self):
        """Test config validation."""
        with pytest.raises(ValueError):
            MStockConfig(api_key="", user_id="TEST", password="pass", totp_secret="SECRET")

        with pytest.raises(ValueError):
            MStockConfig(api_key="key", user_id="", password="pass", totp_secret="SECRET")

        with pytest.raises(ValueError):
            MStockConfig(api_key="key", user_id="TEST", password="", totp_secret="SECRET")

        with pytest.raises(ValueError):
            MStockConfig(api_key="key", user_id="TEST", password="pass", totp_secret="")

    def test_config_headers(self):
        """Test header generation."""
        config = MStockConfig(
            api_key="test_key",
            user_id="TEST123",
            password="test_password",
            totp_secret="TEST_SECRET",
            access_token="test_token"
        )

        headers = config.headers
        assert headers["X-Mirae-Version"] == "1"
        assert headers["X-PrivateKey"] == "test_key"
        assert headers["Authorization"] == "Bearer test_token"

    def test_config_mask(self):
        """Test sensitive value masking."""
        config = MStockConfig(
            api_key="abcdefghijklmnop",
            user_id="TEST123",
            password="secret",
            totp_secret="TOTPSECRET"
        )

        masked = config.to_dict()
        assert masked["api_key"] == "abcd****"
        assert masked["password"] == "****"
        assert masked["totp_secret"] == "****"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])