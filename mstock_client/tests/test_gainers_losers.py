"""
Tests for Gainers/Losers API functionality.
"""

import unittest
from unittest.mock import Mock, patch, MagicMock
import sys
import os

# Add parent directory to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from mstock_client.models import GainerLoser
from mstock_client.client import MStockClient
from mstock_client.exceptions import AuthenticationError


class TestGainerLoserModel(unittest.TestCase):
    """Test the GainerLoser data model."""

    def test_from_api_response(self):
        """Test creating GainerLoser from API response dict."""
        api_data = {
            "exchange": "NSE",
            "segment": "E",
            "security_id": 5258,
            "ltp": 732.2,
            "per_change": 6.19,
            "change": 42.7,
            "volume": 6227379,
            "symbol_name": "INDUSIND BANK LIMITED",
            "symbol": "INDUSINDBK",
            "isin": "INE095A01012",
            "instrument": "EQUITY",
            "series": "EQ"
        }

        gainer = GainerLoser.from_api_response(api_data)

        self.assertEqual(gainer.exchange, "NSE")
        self.assertEqual(gainer.segment, "E")
        self.assertEqual(gainer.security_id, 5258)
        self.assertEqual(gainer.ltp, 732.2)
        self.assertEqual(gainer.per_change, 6.19)
        self.assertEqual(gainer.change, 42.7)
        self.assertEqual(gainer.volume, 6227379)
        self.assertEqual(gainer.symbol_name, "INDUSIND BANK LIMITED")
        self.assertEqual(gainer.symbol, "INDUSINDBK")
        self.assertEqual(gainer.isin, "INE095A01012")
        self.assertEqual(gainer.instrument, "EQUITY")
        self.assertEqual(gainer.series, "EQ")

    def test_from_api_response_missing_fields(self):
        """Test creating GainerLoser with missing optional fields."""
        api_data = {
            "exchange": "NSE",
            "symbol": "TEST",
        }

        gainer = GainerLoser.from_api_response(api_data)

        self.assertEqual(gainer.exchange, "NSE")
        self.assertEqual(gainer.symbol, "TEST")
        self.assertEqual(gainer.segment, "")
        self.assertEqual(gainer.security_id, 0)
        self.assertEqual(gainer.ltp, 0.0)
        self.assertEqual(gainer.per_change, 0.0)


class TestGainersLosersAPI(unittest.TestCase):
    """Test the gainers/losers API methods."""

    def setUp(self):
        """Set up test client with mocked auth."""
        self.client = MStockClient()
        self.client.auth = Mock()
        self.client.auth.ensure_authenticated = Mock(return_value=Mock(jwt_token="test_token"))
        self.client.auth.tokens = Mock(return_value=Mock(jwt_token="test_token"))
        self.client.session = Mock()

    def test_get_gainers_losers_default_params(self):
        """Test get_gainers_losers with default parameters."""
        # Mock response
        mock_response = Mock()
        mock_response.data = {
            "status": True,
            "message": "SUCCESS",
            "data": [
                {
                    "exchange": "NSE",
                    "segment": "E",
                    "security_id": 5258,
                    "ltp": 732.2,
                    "per_change": 6.19,
                    "change": 42.7,
                    "volume": 6227379,
                    "symbol_name": "INDUSIND BANK LIMITED",
                    "symbol": "INDUSINDBK",
                    "isin": "INE095A01012",
                    "instrument": "EQUITY",
                    "series": "EQ"
                }
            ]
        }
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_gainers_losers()

        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].symbol, "INDUSINDBK")
        self.assertEqual(result[0].per_change, 6.19)

        # Verify the call was made with correct payload
        self.client.post.assert_called_once()
        call_args = self.client.post.call_args
        self.assertEqual(call_args[0][0], "/losergainer")
        payload = call_args[1]["json"]
        self.assertEqual(payload["Exchange"], 1)
        self.assertEqual(payload["SecurityIdCode"], 0)
        self.assertEqual(payload["segment"], 1)
        self.assertEqual(payload["TypeFlag"], "G")

    def test_get_gainers_losers_custom_params(self):
        """Test get_gainers_losers with custom parameters."""
        mock_response = Mock()
        mock_response.data = {"status": True, "data": []}
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_gainers_losers(
            exchange=4,  # BSE
            security_id_code=8,  # NIFTY 50
            segment=2,  # BSE
            type_flag="L"  # Losers
        )

        self.client.post.assert_called_once()
        call_args = self.client.post.call_args
        payload = call_args[1]["json"]
        self.assertEqual(payload["Exchange"], 4)
        self.assertEqual(payload["SecurityIdCode"], 8)
        self.assertEqual(payload["segment"], 2)
        self.assertEqual(payload["TypeFlag"], "L")

    def test_get_top_gainers(self):
        """Test get_top_gainers convenience method."""
        mock_response = Mock()
        mock_response.data = {
            "status": True,
            "data": [
                {"exchange": "NSE", "symbol": "STOCK1", "per_change": 10.0},
                {"exchange": "NSE", "symbol": "STOCK2", "per_change": 8.0},
                {"exchange": "NSE", "symbol": "STOCK3", "per_change": 5.0},
            ]
        }
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_top_gainers(limit=2)

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0].symbol, "STOCK1")
        self.assertEqual(result[1].symbol, "STOCK2")

    def test_get_top_losers(self):
        """Test get_top_losers convenience method."""
        mock_response = Mock()
        mock_response.data = {
            "status": True,
            "data": [
                {"exchange": "NSE", "symbol": "STOCK1", "per_change": -10.0},
                {"exchange": "NSE", "symbol": "STOCK2", "per_change": -8.0},
                {"exchange": "NSE", "symbol": "STOCK3", "per_change": -5.0},
            ]
        }
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_top_losers(limit=2)

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0].symbol, "STOCK1")
        self.assertEqual(result[1].symbol, "STOCK2")

    def test_get_gainers_losers_empty_response(self):
        """Test handling of empty response."""
        mock_response = Mock()
        mock_response.data = {"status": True, "data": []}
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_gainers_losers()

        self.assertEqual(result, [])

    def test_get_gainers_losers_no_data_field(self):
        """Test handling when data field is missing."""
        mock_response = Mock()
        mock_response.data = {"status": True}
        self.client.post = Mock(return_value=mock_response)

        result = self.client.get_gainers_losers()

        self.assertEqual(result, [])


if __name__ == "__main__":
    unittest.main()