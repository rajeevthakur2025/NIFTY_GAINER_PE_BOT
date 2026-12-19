"""
Authentication Layer
====================

Handles login, token management, validation, and session creation.
Isolated from other modules for reusability and testing.

FLOW FOR NON-TECHNICAL USERS:
-----------------------------
1. You provide: API Key, User ID, Password, TOTP Secret (from authenticator app)
2. We call mStock's /connect/login with your credentials
3. mStock returns a "refresh token" (long-lived)
4. We generate a 6-digit TOTP code from your TOTP secret (like Google Authenticator)
5. We call /session/verifytotp with refresh token + TOTP code
6. mStock returns a "JWT access token" (short-lived, ~23 hours)
7. We use this JWT token for all subsequent API calls
8. When JWT expires, we automatically repeat steps 4-6 using the refresh token
"""

import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Optional, Dict, Any

import requests

# Import from parent package (mstock_client)
from ..config import MStockConfig
from ..constants import Endpoints, HTTPConstants, ErrorCodes
from ..exceptions import AuthenticationError, APIError, NetworkError, TokenExpiredError
from ..logger import LoggerMixin, get_logger
from ..utils import generate_totp, mask_sensitive


@dataclass
class AuthTokens:
    """
    Holds authentication tokens after successful login.

    jwt_token: The Bearer token used for API calls (expires ~23 hours)
    refresh_token: Long-lived token used to get new JWT tokens
    expires_at: Unix timestamp when JWT expires
    client_name: Your name as returned by mStock
    """
    jwt_token: str = ""
    refresh_token: str = ""
    expires_at: float = 0
    client_name: str = ""

    def is_expired(self, buffer_seconds: int = 60) -> bool:
        """
        Check if JWT token is expired or about to expire.

        Args:
            buffer_seconds: Consider expired this many seconds before actual expiry.
                          Default 60 seconds gives a safety margin.

        Returns:
            True if token is expired or will expire within buffer_seconds.
        """
        if not self.jwt_token or self.expires_at == 0:
            return True
        return time.time() >= (self.expires_at - buffer_seconds)


class AuthProvider(LoggerMixin):
    """
    Handles the complete mStock authentication flow.

    RESPONSIBILITIES:
    - Password login (/connect/login)
    - TOTP/OTP verification (/session/verifytotp or /session/token)
    - Token storage and expiry tracking
    - Automatic re-authentication when token expires
    - Logout (/logout)

    This class is designed to be:
    - Testable: Use DummyAuthProvider in unit tests
    - Reusable: Can be used independently of MStockClient
    - Stateless-ish: Only stores tokens, no business logic
    """

    def __init__(self, config: MStockConfig, session: Optional[requests.Session] = None):
        """
        Initialize the authentication provider.

        Args:
            config: MStockConfig with credentials (API key, user ID, password, TOTP secret)
            session: Optional requests.Session for connection pooling
        """
        # Call parent LoggerMixin __init__ to initialize logger
        super().__init__()

        self.config = config
        self.session = session or requests.Session()
        self.session.headers.update(config.headers)

        # Token state - persisted across API calls
        self._tokens: Optional[AuthTokens] = None

    # -------------------------------------------------------------------------
    # PUBLIC API
    # -------------------------------------------------------------------------

    def login(self, password: str, totp_secret: str) -> AuthTokens:
        """
        Perform complete login: password + TOTP.

        This is a TWO-STEP process required by mStock Type B API:

        STEP 1 - Password Login:
        POST /connect/login
        Body: {clientcode, password, totp: "", state: ""}
        Returns: refreshToken (long-lived, used for step 2)

        STEP 2 - TOTP Verification:
        POST /session/verifytotp
        Body: {refreshToken, totp: "123456"}  <- 6-digit code from authenticator app
        Returns: jwtToken (access token for API calls), new refreshToken

        Args:
            password: Your mStock login password
            totp_secret: Base32 TOTP secret (e.g., "JBSWY3DPEHPK3PXP")

        Returns:
            AuthTokens with jwt_token, refresh_token, expiry, and client name

        Raises:
            AuthenticationError: If credentials invalid, TOTP wrong, or API error
        """
        # ---- STEP 1: Password Login ----
        self.logger.info("Step 1: Password login")
        login_payload = {
            "clientcode": self.config.user_id,
            "password": password,
            "totp": "",           # Empty for step 1
            "state": "",          # Optional state parameter
        }

        try:
            resp = self.session.post(
                f"{self.config.base_url}{Endpoints.LOGIN}",
                json=login_payload,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as exc:
            raise AuthenticationError(f"Login request failed: {exc}") from exc

        # Check response
        if not data.get("status"):
            error_code = data.get("errorcode", "UNKNOWN")
            message = data.get("message", "Login failed")
            raise AuthenticationError(f"Login failed ({error_code}): {message}")

        refresh_token = data.get("data", {}).get("refreshToken")
        if not refresh_token:
            raise AuthenticationError("Login succeeded but no refresh token received")

        self.logger.info("Step 1 complete: Got refresh token")

        # ---- STEP 2: TOTP Verification ----
        # Generate 6-digit TOTP code from Base32 secret (RFC 6238)
        # This is what your authenticator app (Google Auth, Authy, etc.) shows
        totp_code = generate_totp(totp_secret)

        self.logger.info("Step 2: TOTP verification")
        totp_payload = {
            "refreshToken": refresh_token,
            "totp": totp_code,
        }

        try:
            resp = self.session.post(
                f"{self.config.base_url}{Endpoints.VERIFY_TOTP}",
                json=totp_payload,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as exc:
            raise AuthenticationError(f"TOTP verification request failed: {exc}") from exc

        # Check response
        if not data.get("status"):
            error_code = data.get("errorcode", "UNKNOWN")
            message = data.get("message", "TOTP verification failed")
            raise AuthenticationError(f"TOTP verification failed ({error_code}): {message}")

        # Extract tokens from response
        jwt_token = data.get("data", {}).get("jwtToken")
        new_refresh_token = data.get("data", {}).get("refreshToken", refresh_token)
        client_name = data.get("data", {}).get("clientName", "")

        if not jwt_token:
            raise AuthenticationError("TOTP verification succeeded but no JWT token received")

        # Calculate expiry from JWT payload (decode the middle part of JWT)
        expires_at = self._extract_jwt_expiry(jwt_token)

        # Store tokens
        self._tokens = AuthTokens(
            jwt_token=jwt_token,
            refresh_token=new_refresh_token,
            expires_at=expires_at,
            client_name=client_name,
        )

        self.logger.info(f"Login complete for {client_name or 'unknown user'}")
        return self._tokens

    def login_with_otp(self, password: str, otp: str) -> AuthTokens:
        """
        Login using OTP (SMS/email) instead of TOTP.

        Some accounts may not have TOTP enabled. This uses the /session/token endpoint.

        Args:
            password: Your mStock login password
            otp: 6-digit OTP received via SMS/email

        Returns:
            AuthTokens with jwt_token, refresh_token, expiry, and client name
        """
        # Step 1: Password login (same as TOTP flow)
        login_payload = {
            "clientcode": self.config.user_id,
            "password": password,
            "totp": "",
            "state": "",
        }

        try:
            resp = self.session.post(
                f"{self.config.base_url}{Endpoints.LOGIN}",
                json=login_payload,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as exc:
            raise AuthenticationError(f"Login request failed: {exc}") from exc

        if not data.get("status"):
            raise AuthenticationError(f"Login failed: {data.get('message', 'Unknown error')}")

        refresh_token = data.get("data", {}).get("refreshToken")
        if not refresh_token:
            raise AuthenticationError("No refresh token received")

        # Step 2: OTP verification (different endpoint from TOTP)
        otp_payload = {
            "refreshToken": refresh_token,
            "otp": otp,
        }

        try:
            resp = self.session.post(
                f"{self.config.base_url}{Endpoints.VERIFY_OTP}",
                json=otp_payload,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as exc:
            raise AuthenticationError(f"OTP verification request failed: {exc}") from exc

        if not data.get("status"):
            raise AuthenticationError(f"OTP verification failed: {data.get('message', 'Unknown error')}")

        jwt_token = data.get("data", {}).get("jwtToken")
        new_refresh_token = data.get("data", {}).get("refreshToken", refresh_token)
        client_name = data.get("data", {}).get("clientName", "")

        if not jwt_token:
            raise AuthenticationError("No JWT token received")

        expires_at = self._extract_jwt_expiry(jwt_token)

        self._tokens = AuthTokens(
            jwt_token=jwt_token,
            refresh_token=new_refresh_token,
            expires_at=expires_at,
            client_name=client_name,
        )

        return self._tokens

    def ensure_authenticated(self, totp_secret: Optional[str] = None) -> AuthTokens:
        """
        Ensure we have a valid access token. Re-authenticate if expired.

        This is the MAIN method callers should use. It handles:
        1. If we have a valid token -> return it immediately (fast path)
        2. If token expired but we have refresh token + TOTP secret -> re-authenticate
        3. If no token at all -> full login

        Args:
            totp_secret: TOTP secret for re-authentication. If not provided,
                        uses the one from config.

        Returns:
            AuthTokens with a valid (non-expired) jwt_token

        Raises:
            AuthenticationError: If no credentials or re-auth fails
        """
        # Fast path: already have valid token
        if self._tokens and not self._tokens.is_expired():
            return self._tokens

        # Need to authenticate
        secret = totp_secret or self.config.totp_secret

        # If we have a refresh token, try TOTP re-auth (faster than full login)
        if self._tokens and self._tokens.refresh_token and secret:
            self.logger.info("Token expired, attempting re-authentication with TOTP...")
            try:
                return self._reauth_with_totp(secret)
            except AuthenticationError as exc:
                self.logger.warning(f"Re-auth failed, will try full login: {exc}")

        # Full login required
        if not self.config.password:
            raise AuthenticationError("Password not configured. Set MSTOCK_PASSWORD in .env")

        if not secret:
            raise AuthenticationError(
                "TOTP secret not configured. Set MSTOCK_TOTP_SECRET in .env "
                "or pass totp_secret to ensure_authenticated()"
            )

        self.logger.info("Performing full login...")
        return self.login(password=self.config.password, totp_secret=secret)

    def _reauth_with_totp(self, totp_secret: str) -> AuthTokens:
        """
        Re-authenticate using stored refresh token + TOTP.

        This skips the password login step and goes straight to TOTP verification.
        Much faster than full login.

        Args:
            totp_secret: Base32 TOTP secret

        Returns:
            New AuthTokens with fresh JWT
        """
        if not self._tokens or not self._tokens.refresh_token:
            raise AuthenticationError("No refresh token available for re-auth")

        totp_code = generate_totp(totp_secret)

        totp_payload = {
            "refreshToken": self._tokens.refresh_token,
            "totp": totp_code,
        }

        try:
            resp = self.session.post(
                f"{self.config.base_url}{Endpoints.VERIFY_TOTP}",
                json=totp_payload,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except requests.exceptions.RequestException as exc:
            raise AuthenticationError(f"Re-auth request failed: {exc}") from exc

        if not data.get("status"):
            error_code = data.get("errorcode", "UNKNOWN")
            message = data.get("message", "Re-auth failed")
            raise AuthenticationError(f"Re-auth failed ({error_code}): {message}")

        jwt_token = data.get("data", {}).get("jwtToken")
        new_refresh_token = data.get("data", {}).get("refreshToken", self._tokens.refresh_token)
        client_name = data.get("data", {}).get("clientName", self._tokens.client_name)

        if not jwt_token:
            raise AuthenticationError("Re-auth succeeded but no JWT token received")

        expires_at = self._extract_jwt_expiry(jwt_token)

        self._tokens = AuthTokens(
            jwt_token=jwt_token,
            refresh_token=new_refresh_token,
            expires_at=expires_at,
            client_name=client_name,
        )

        self.logger.info("Re-authentication successful")
        return self._tokens

    def logout(self) -> bool:
        """
        Log out from mStock: invalidate the access token on the server.

        Calls GET /logout with Bearer token.
        Clears local token state regardless of server response.

        Returns:
            True if server acknowledged logout, False otherwise.
        """
        if not self._tokens or not self._tokens.jwt_token:
            self.logger.debug("Already logged out (no token)")
            return True

        try:
            headers = {"Authorization": f"Bearer {self._tokens.jwt_token}"}
            resp = self.session.get(
                f"{self.config.base_url}{Endpoints.LOGOUT}",
                headers=headers,
                timeout=self.config.timeout,
            )
            success = resp.ok
        except Exception as exc:
            self.logger.warning(f"Logout request failed: {exc}")
            success = False
        finally:
            # Always clear local state
            self._tokens = None

        if success:
            self.logger.info("Logged out successfully")
        return success

    def is_authenticated(self) -> bool:
        """Check if we currently have a valid (non-expired) access token."""
        return self._tokens is not None and not self._tokens.is_expired()

    def tokens(self) -> Optional[AuthTokens]:
        """Get current authentication tokens."""
        return self._tokens

    def get_headers(self) -> Dict[str, str]:
        """
        Get HTTP headers with current JWT token for authenticated requests.

        Returns:
            Dictionary of headers including Authorization: Bearer <jwt_token>
        """
        headers = self.config.headers  # Base headers (property, not method) (X-Mirae-Version, X-PrivateKey, etc.)
        if self._tokens and self._tokens.jwt_token:
            headers["Authorization"] = f"Bearer {self._tokens.jwt_token}"
        return headers

    def set_tokens(self, tokens: AuthTokens) -> None:
        """Manually set tokens (useful for restoring from persistence)."""
        self._tokens = tokens

    # -------------------------------------------------------------------------
    # HELPER METHODS
    # -------------------------------------------------------------------------

    def _extract_jwt_expiry(self, jwt_token: str) -> float:
        """
        Extract expiry timestamp from JWT token.

        JWT format: header.payload.signature (base64url encoded)
        The payload contains 'exp' claim (Unix timestamp).

        Args:
            jwt_token: Full JWT string

        Returns:
            Expiry as Unix timestamp, or 0 if parsing fails
        """
        try:
            # JWT has 3 parts separated by dots
            parts = jwt_token.split(".")
            if len(parts) != 3:
                return 0

            # Decode payload (middle part)
            import base64
            import json

            payload_b64 = parts[1]
            # Add padding if needed
            padding = 4 - (len(payload_b64) % 4)
            if padding != 4:
                payload_b64 += "=" * padding

            payload_json = base64.urlsafe_b64decode(payload_b64).decode("utf-8")
            payload = json.loads(payload_json)

            exp = payload.get("exp")
            if isinstance(exp, (int, float)) and exp > 0:
                return float(exp)
        except Exception:
            pass
        return 0


class DummyAuthProvider(AuthProvider):
    """
    Test double for AuthProvider - skips all network calls.

    USAGE IN TESTS:
        auth = DummyAuthProvider(config)
        auth.set_tokens(AuthTokens(jwt_token="test-token", expires_at=time.time() + 3600))
        client = MStockClient(auth_provider=auth)

    This allows testing MStockClient without real mStock credentials or network.
    """

    def __init__(self, config: MStockConfig, session: Optional[requests.Session] = None):
        super().__init__(config, session)
        # Pre-populate with a fake valid token
        self._tokens = AuthTokens(
            jwt_token="dummy-jwt-token-for-testing",
            refresh_token="dummy-refresh-token",
            expires_at=time.time() + 3600,  # 1 hour from now
            client_name="Test User",
        )

    def login(self, password: str, totp_secret: str) -> AuthTokens:
        """Fake login - returns dummy tokens immediately."""
        self.logger.info("DummyAuthProvider: fake login")
        return self._tokens

    def login_with_otp(self, password: str, otp: str) -> AuthTokens:
        """Fake OTP login."""
        return self.login(password, otp)

    def ensure_authenticated(self, totp_secret: Optional[str] = None) -> AuthTokens:
        """Always returns the dummy token."""
        return self._tokens

    def logout(self) -> bool:
        """Fake logout."""
        self._tokens = None
        return True