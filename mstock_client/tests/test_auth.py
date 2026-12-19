"""
Unit Tests - Authentication
===========================

Tests for authentication module.
"""

import pytest
import time
from unittest.mock import Mock, patch, MagicMock
from mstock_client.auth import AuthProvider, AuthTokens, DummyAuthProvider
from mstock_client.config import MStockConfig
from mstock_client.exceptions import AuthenticationError, NetworkError, TokenExpiredError


class TestAuthProvider:
    """Tests for AuthProvider."""

    @pytest.fixture
    def config(self):
        return MStockConfig(
            api_key="test_key",
            user_id="TEST123",
            password="test_password",
            totp_secret="TEST_SECRET",
            access_token="",
        )

    @pytest.fixture
    def auth(self, config):
        with patch("mstock_client.auth.requests.Session") as mock_session:
            auth = AuthProvider(config)
            auth.session = mock_session.return_value
            yield auth

    def test_password_login_success(self, auth):
        """Test successful password login."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {"refreshToken": "refresh_123"}
        }
        resp.raise_for_status = Mock()
        auth.session.post.return_value = resp

        token = auth._password_login()

        assert token == "refresh_123"

    def test_password_login_failure(self, auth):
        """Test failed password login."""
        resp = Mock()
        resp.json.return_value = {
            "status": False,
            "message": "Invalid password"
        }
        resp.raise_for_status = Mock()
        auth.session.post.return_value = resp

        with pytest.raises(AuthenticationError):
            auth._password_login()

    def test_verify_totp_success(self, auth):
        """Test successful TOTP verification."""
        resp = Mock()
        resp.json.return_value = {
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
        resp.raise_for_status = Mock()
        auth.session.post.return_value = resp

        with patch("mstock_client.auth.generate_totp", return_value="123456"):
            tokens = auth._verify_totp("refresh_123", "SECRET")

        assert tokens.jwt_token == "jwt_123"
        assert tokens.refresh_token == "refresh_456"
        assert tokens.feed_token == "feed_123"
        assert tokens.client_name == "Test User"
        assert not tokens.is_expired()

    def test_verify_totp_failure(self, auth):
        """Test failed TOTP verification."""
        resp = Mock()
        resp.json.return_value = {
            "status": False,
            "message": "Invalid TOTP"
        }
        resp.raise_for_status = Mock()
        auth.session.post.return_value = resp

        with patch("mstock_client.auth.generate_totp", return_value="123456"):
            with pytest.raises(AuthenticationError):
                auth._verify_totp("refresh_123", "SECRET")

    def test_verify_otp_success(self, auth):
        """Test successful OTP verification."""
        resp = Mock()
        resp.json.return_value = {
            "status": True,
            "data": {
                "jwtToken": "jwt_123",
                "refreshToken": "refresh_456",
                "feedToken": "feed_123"
            }
        }
        resp.raise_for_status = Mock()
        auth.session.post.return_value = resp

        tokens = auth._verify_otp("refresh_123", "123456")

        assert tokens.jwt_token == "jwt_123"

    def test_ensure_authenticated_valid(self, auth):
        """Test ensure_authenticated with valid token."""
        auth._tokens = AuthTokens(
            jwt_token="jwt_123",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() + 3600,
        )

        tokens = auth.ensure_authenticated()

        assert tokens.jwt_token == "jwt_123"

    def test_ensure_authenticated_expired(self, auth):
        """Test ensure_authenticated with expired token."""
        auth._tokens = AuthTokens(
            jwt_token="jwt_123",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() - 100,  # Expired
        )

        with pytest.raises(TokenExpiredError):
            auth.ensure_authenticated()

    def test_ensure_authenticated_none(self, auth):
        """Test ensure_authenticated with no token."""
        auth._tokens = None

        with pytest.raises(TokenExpiredError):
            auth.ensure_authenticated()

    def test_logout(self, auth):
        """Test logout."""
        auth._tokens = AuthTokens(
            jwt_token="jwt_123",
            refresh_token="refresh",
            feed_token="feed",
        )

        resp = Mock()
        resp.status_code = 200
        auth.session.get.return_value = resp

        result = auth.logout()

        assert result is True
        assert auth._tokens is None

    def test_get_headers(self, auth):
        """Test get_headers."""
        auth._tokens = AuthTokens(
            jwt_token="jwt_123",
            refresh_token="refresh",
            feed_token="feed",
        )

        headers = auth.get_headers()

        assert headers["Authorization"] == "Bearer jwt_123"
        assert headers["X-PrivateKey"] == "test_key"


class TestAuthTokens:
    """Tests for AuthTokens dataclass."""

    def test_is_expired(self):
        """Test token expiry check."""
        # Valid token
        tokens = AuthTokens(
            jwt_token="jwt",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() + 3600,
        )
        assert not tokens.is_expired()

        # Expired token
        tokens = AuthTokens(
            jwt_token="jwt",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() - 100,
        )
        assert tokens.is_expired()

        # Buffer
        tokens = AuthTokens(
            jwt_token="jwt",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() + 200,
        )
        assert tokens.is_expired(buffer_seconds=300)

    def test_remaining_seconds(self):
        """Test remaining seconds calculation."""
        tokens = AuthTokens(
            jwt_token="jwt",
            refresh_token="refresh",
            feed_token="feed",
            expires_at=time.time() + 100,
        )
        assert 95 <= tokens.remaining_seconds <= 100


class TestDummyAuthProvider:
    """Tests for DummyAuthProvider."""

    def test_dummy_provider(self):
        """Test dummy provider works without credentials."""
        config = MStockConfig(api_key="test_key", user_id="TEST", password="pass", totp_secret="SECRET")
        provider = DummyAuthProvider(config)

        assert provider.is_authenticated
        tokens = provider.ensure_authenticated()
        assert tokens.jwt_token == "dummy_jwt"
        assert tokens.client_name == "Test User"

        headers = provider.get_headers()
        assert headers["Authorization"] == "Bearer dummy_jwt"

    def test_dummy_logout(self):
        """Test dummy logout."""
        config = MStockConfig(api_key="test_key", user_id="TEST", password="pass", totp_secret="SECRET")
        provider = DummyAuthProvider(config)

        result = provider.logout()
        assert result is True


if __name__ == "__main__":
    pytest.main([__file__, "-v"])