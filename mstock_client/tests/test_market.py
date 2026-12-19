"""
Unit Tests - Market Endpoints
=============================

Tests for market data endpoints.
"""

import pytest
from unittest.mock import Mock, patch
from mstock_client.endpoints.market import MarketEndpoints
from mstock_client.client import MStockClient
from mstock_client.config import MStockConfig
from mstock_client.exceptions import InstrumentNotFoundError, ValidationError


class TestMarketEndpoints:
    """Tests for MarketEndpoints."""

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
    def market(self, client):
        return MarketEndpoints(client)

    def test_get_quotes_success(self, market, client):
        """Test successful quotes fetch."""
        resp = Mock()
        resp.json.return_value = {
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
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        quotes = market.get_quotes({"NSE": ["26000"]}, "OHLC")

        assert len(quotes) == 1
        assert quotes[0].ltp == 25607.25

    def test_get_quote_success(self, market, client):
        """Test single quote fetch."""
        # Mock instrument cache
        from mstock_client.models import Instrument
        client._instruments_loaded = True
        client._token_to_instrument = {
            "26000": Instrument(
                token="26000", symbol="NIFTY", name="NIFTY 50",
                expiry="", strike="", lot_size="1",
                instrument_type="IDX", exchange_segment="NSE", tick_size="0.05"
            )
        }

        resp = Mock()
        resp.json.return_value = {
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
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        quote = market.get_quote("NIFTY", "NSE")

        assert quote.ltp == 25607.25

    def test_get_quote_not_found(self, market, client):
        """Test quote for unknown symbol."""
        client._instruments_loaded = True
        client._token_to_instrument = {}
        client._symbol_index = {}

        with pytest.raises(InstrumentNotFoundError):
            market.get_quote("UNKNOWN", "NSE")

    def test_find_and_quote(self, market, client):
        """Test find and quote multiple symbols."""
        from mstock_client.models import Instrument
        client._instruments_loaded = True
        client._token_to_instrument = {
            "2885": Instrument(
                token="2885", symbol="RELIANCE", name="RELIANCE INDUSTRIES",
                expiry="", strike="", lot_size="1",
                instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"
            ),
            "11536": Instrument(
                token="11536", symbol="HDFCBANK", name="HDFC BANK",
                expiry="", strike="", lot_size="1",
                instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"
            )
        }
        client._symbol_index = {
            "RELIANCE": [client._token_to_instrument["2885"]],
            "HDFCBANK": [client._token_to_instrument["11536"]],
        }

        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {
                "fetched": [
                    {"exchange": "NSE", "tradingSymbol": "RELIANCE", "symbolToken": "2885", "ltp": 2500, "open": 2490, "high": 2510, "low": 2485, "close": 2495, "volume": 100000},
                    {"exchange": "NSE", "tradingSymbol": "HDFCBANK", "symbolToken": "11536", "ltp": 1650, "open": 1640, "high": 1660, "low": 1635, "close": 1645, "volume": 80000},
                ],
                "unfetched": []
            }
        }
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        quotes = market.find_and_quote(["RELIANCE", "HDFCBANK"])

        assert len(quotes) == 2

    def test_find_and_quote_not_found(self, market, client):
        """Test find and quote with no matches."""
        client._instruments_loaded = True
        client._symbol_index = {}

        with pytest.raises(ValidationError):
            market.find_and_quote(["UNKNOWN"])

    def test_get_historical_candles(self, market, client):
        """Test historical candles fetch."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {
                "candles": [
                    ["2026-12-09 09:15", 25500, 25520, 25490, 25510, 50000],
                    ["2026-12-09 09:20", 25510, 25530, 25505, 25525, 48000],
                ]
            }
        }
        resp.raise_for_status = Mock()
        client.post.return_value = resp

        candles = market.get_historical_candles("NSE", "26000", "FIVE_MINUTE", "2026-12-09", "2026-12-09")

        assert len(candles) == 2
        assert candles[0].open == 25500
        assert candles[0].close == 25510

    def test_search_instruments(self, market, client):
        """Test instrument search."""
        from mstock_client.models import Instrument
        client._instruments_loaded = True
        client._instruments = [
            Instrument(token="2885", symbol="RELIANCE", name="RELIANCE INDUSTRIES", expiry="", strike="", lot_size="1", instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"),
            Instrument(token="11536", symbol="HDFCBANK", name="HDFC BANK", expiry="", strike="", lot_size="1", instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"),
            Instrument(token="3045", symbol="RELIANCEPP", name="RELIANCE PP", expiry="", strike="", lot_size="1", instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"),
        ]

        results = market.search_instruments("RELIANCE")
        assert len(results) == 2
        assert all("RELIANCE" in r.symbol for r in results)

    def test_search_instruments_with_exchange(self, market, client):
        """Test instrument search with exchange filter."""
        from mstock_client.models import Instrument
        client._instruments_loaded = True
        client._instruments = [
            Instrument(token="2885", symbol="RELIANCE", name="RELIANCE INDUSTRIES", expiry="", strike="", lot_size="1", instrument_type="EQ", exchange_segment="NSE", tick_size="0.01"),
            Instrument(token="2886", symbol="RELIANCE", name="RELIANCE INDUSTRIES", expiry="", strike="", lot_size="1", instrument_type="EQ", exchange_segment="BSE", tick_size="0.01"),
        ]

        results = market.search_instruments("RELIANCE", exchange="NSE")
        assert len(results) == 1
        assert results[0].exchange_segment == "NSE"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])