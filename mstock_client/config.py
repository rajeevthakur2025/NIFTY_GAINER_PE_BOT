"""
Configuration Management
========================

Loads all configuration from environment variables using python-dotenv.
No hardcoded values - everything is configurable via .env file.

Required environment variables (matching the existing app):
- MSTOCK_API_KEY: Your mStock API key
- MSTOCK_USER_ID: Your mStock user ID (client ID)
- MSTOCK_PASSWORD: Your mStock password
- MSTOCK_TOTP_SECRET: TOTP secret for 2FA (RFC 6238)
"""

import os
from dataclasses import dataclass
from typing import Optional
from pathlib import Path

from dotenv import load_dotenv


@dataclass
class MStockConfig:
    """Configuration for mStock API client.

    All values are loaded from environment variables.
    Use .env.example as a template for required variables.
    """

    # Required credentials (matching existing app)
    api_key: str              # MSTOCK_API_KEY
    user_id: str              # MSTOCK_USER_ID (client ID)
    password: str             # MSTOCK_PASSWORD
    totp_secret: str          # MSTOCK_TOTP_SECRET
    access_token: str = ""    # Set after login

    # API settings
    base_url: str = "https://api.mstock.trade/openapi/typeb"
    version: str = "1"

    # Connection settings
    timeout: int = 10  # seconds
    max_retries: int = 3
    retry_backoff_factor: float = 0.5  # seconds

    # WebSocket settings (optional)
    ws_base_url: str = "wss://ws.mstock.trade"

    # Logging
    log_level: str = "INFO"
    log_file: Optional[str] = None
    debug: bool = False

    # Session management
    session_ttl_seconds: int = 23 * 3600  # ~23 hours (valid till midnight)

    def __post_init__(self):
        """Validate required fields after initialization."""
        if not self.api_key:
            raise ValueError("MSTOCK_API_KEY is required")
        if not self.user_id:
            raise ValueError("MSTOCK_USER_ID is required")
        if not self.password:
            raise ValueError("MSTOCK_PASSWORD is required")
        if not self.totp_secret:
            raise ValueError("MSTOCK_TOTP_SECRET is required")

    @property
    def client_id(self) -> str:
        """Alias for user_id for backward compatibility."""
        return self.user_id

    @property
    def headers(self) -> dict:
        """Build standard API headers (with stored access_token)."""
        headers = {
            "X-Mirae-Version": self.version,
            "X-PrivateKey": self.api_key,
            "Content-Type": "application/json",
        }
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        return headers

    def get_headers(self, jwt_token: Optional[str] = None) -> dict:
        """Build API headers with optional JWT token override."""
        headers = {
            "X-Mirae-Version": self.version,
            "X-PrivateKey": self.api_key,
            "Content-Type": "application/json",
        }
        token = jwt_token or self.access_token
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    @classmethod
    def from_env(cls, env_path: Optional[str] = None) -> "MStockConfig":
        """Create config from environment variables.

        Args:
            env_path: Optional path to .env file. If not provided, searches
                     in current directory and parent directories.

        Returns:
            MStockConfig instance with values from environment.
        """
        # Load .env file
        if env_path:
            load_dotenv(env_path, override=False)
        else:
            # Search for .env in current and parent directories
            current = Path.cwd()
            for parent in [current] + list(current.parents):
                env_file = parent / ".env"
                if env_file.exists():
                    load_dotenv(env_file, override=False)
                    break

        return cls(
            api_key=os.getenv("MSTOCK_API_KEY", "").strip(),
            user_id=os.getenv("MSTOCK_USER_ID", "").strip(),
            password=os.getenv("MSTOCK_PASSWORD", "").strip(),
            totp_secret=os.getenv("MSTOCK_TOTP_SECRET", "").strip(),
            access_token=os.getenv("MSTOCK_ACCESS_TOKEN", "").strip(),
            base_url=os.getenv("MSTOCK_BASE_URL", "https://api.mstock.trade/openapi/typeb").strip(),
            version=os.getenv("MSTOCK_VERSION", "1").strip(),
            timeout=int(os.getenv("MSTOCK_TIMEOUT", "10")),
            max_retries=int(os.getenv("MSTOCK_MAX_RETRIES", "3")),
            retry_backoff_factor=float(os.getenv("MSTOCK_RETRY_BACKOFF", "0.5")),
            ws_base_url=os.getenv("MSTOCK_WS_BASE_URL", "wss://ws.mstock.trade").strip(),
            log_level=os.getenv("MSTOCK_LOG_LEVEL", "INFO").strip().upper(),
            log_file=os.getenv("MSTOCK_LOG_FILE") or None,
            debug=os.getenv("MSTOCK_DEBUG", "false").strip().lower() in ("1", "true", "yes"),
            session_ttl_seconds=int(os.getenv("MSTOCK_SESSION_TTL", str(23 * 3600))),
        )

    def update_access_token(self, token: str) -> None:
        """Update the access token (e.g., after login)."""
        self.access_token = token

    def to_dict(self) -> dict:
        """Return config as dict (excluding sensitive values)."""
        return {
            "api_key": self._mask(self.api_key),
            "user_id": self.user_id,
            "password": self._mask(self.password),
            "totp_secret": self._mask(self.totp_secret),
            "access_token": self._mask(self.access_token) if self.access_token else "",
            "base_url": self.base_url,
            "version": self.version,
            "timeout": self.timeout,
            "max_retries": self.max_retries,
            "retry_backoff_factor": self.retry_backoff_factor,
            "ws_base_url": self.ws_base_url,
            "log_level": self.log_level,
            "log_file": self.log_file,
            "debug": self.debug,
            "session_ttl_seconds": self.session_ttl_seconds,
        }

    @staticmethod
    def _mask(value: str, show: int = 4) -> str:
        """Mask sensitive values for logging."""
        if not value:
            return "<empty>"
        if len(value) <= show:
            return "****"
        return value[:show] + "****"


# Global config instance (lazy initialization)
_config: Optional[MStockConfig] = None


def get_config() -> MStockConfig:
    """Get or create global config instance."""
    global _config
    if _config is None:
        _config = MStockConfig.from_env()
    return _config


def set_config(config: MStockConfig) -> None:
    """Set global config instance (useful for testing)."""
    global _config
    _config = config