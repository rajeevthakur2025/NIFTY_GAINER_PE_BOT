"""
Configuration loader with support for:
- Base config.yaml
- Local overrides (config.local.yaml)
- Environment variable substitution
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from functools import lru_cache

import yaml
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class StrategyConfig(BaseModel):
    name: str = "Nifty Top Gainer PE Break"
    universe: str = "NIFTY_50"
    market_open: str = "09:15"
    observation_seconds: int = 30
    entry_window_end: str = "09:30"
    max_hold_minutes: int = 15
    profit_target: float = 2000  # Target profit in INR
    timezone: str = "Asia/Kolkata"


class OptionSelectionConfig(BaseModel):
    type: str = "PE"
    strike_rule: str = "NEAREST_ATM"
    expiry_rule: str = "CURRENT_WEEKLY"
    min_oi: int = 10000
    max_spread_pct: float = 0.5
    min_volume: int = 1000


class RiskConfig(BaseModel):
    capital: float = 100000
    risk_per_trade_pct: float = 3.0
    max_daily_loss: float = 10000
    max_trades_per_day: int = 1
    lot_size_override: int | None = None
    max_position_value: float = 50000


class BrokerConfig(BaseModel):
    name: str = "MSTOCK"
    api_key: str = ""
    api_secret: str = ""
    access_token: str = ""
    totp_secret: str = ""
    paper_trading: bool = True
    paper_initial_capital: float = 100000


class DataConfig(BaseModel):
    primary: str = "KITE_WEBSOCKET"
    fallback: list[str] = Field(default_factory=lambda: ["KITE_REST", "YAHOO"])
    candle_interval: str = "1minute"
    poll_interval_seconds: int = 1
    historical_source: str = "KITE_REST"
    historical_data_path: str = "data/historical"


class UniverseConfig(BaseModel):
    nifty_50: list[str] = Field(default_factory=list)


class NotificationsConfig(BaseModel):
    enabled: bool = False
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    on_entry: bool = True
    on_exit: bool = True
    on_error: bool = True
    on_daily_summary: bool = True


class LoggingConfig(BaseModel):
    level: str = "INFO"
    file: str = "logs/strategy.log"
    max_size_mb: int = 10
    backup_count: int = 5
    console: bool = True


class BacktestConfig(BaseModel):
    enabled: bool = False
    start_date: str = "2024-01-01"
    end_date: str = "2024-12-31"
    initial_capital: float = 100000
    commission_per_order: float = 20
    slippage_pct: float = 0.05
    data_frequency: str = "1minute"


class AppConfig(BaseModel):
    strategy: StrategyConfig = Field(default_factory=StrategyConfig)
    option_selection: OptionSelectionConfig = Field(default_factory=OptionSelectionConfig)
    risk: RiskConfig = Field(default_factory=RiskConfig)
    broker: BrokerConfig = Field(default_factory=BrokerConfig)
    data: DataConfig = Field(default_factory=DataConfig)
    universe: UniverseConfig = Field(default_factory=UniverseConfig)
    notifications: NotificationsConfig = Field(default_factory=NotificationsConfig)
    logging: LoggingConfig = Field(default_factory=LoggingConfig)
    backtest: BacktestConfig = Field(default_factory=BacktestConfig)


class Settings(BaseSettings):
    """Settings loaded from environment variables"""
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Zerodha Kite
    KITE_API_KEY: str = ""
    KITE_API_SECRET: str = ""
    KITE_ACCESS_TOKEN: str = ""
    # MStock
    MSTOCK_API_KEY: str = ""
    MSTOCK_USER_ID: str = ""
    MSTOCK_PASSWORD: str = ""
    MSTOCK_TOTP_SECRET: str = ""
    # Notifications
    TG_BOT_TOKEN: str = ""
    TG_CHAT_ID: str = ""


def _substitute_env_vars(obj: Any, env: dict[str, str]) -> Any:
    """Recursively substitute ${VAR} placeholders with environment values."""
    if isinstance(obj, str):
        for key, value in env.items():
            placeholder = f"${{{key}}}"
            if placeholder in obj:
                obj = obj.replace(placeholder, value)
        return obj
    elif isinstance(obj, dict):
        return {k: _substitute_env_vars(v, env) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_substitute_env_vars(item, env) for item in obj]
    return obj


def _load_yaml(path: Path) -> dict:
    """Load YAML file safely."""
    if not path.exists():
        return {}
    with open(path, "r") as f:
        return yaml.safe_load(f) or {}


def _merge_dicts(base: dict, override: dict) -> dict:
    """Deep merge two dictionaries."""
    result = base.copy()
    for key, value in override.items():
        if key in result and isinstance(result[key], dict) and isinstance(value, dict):
            result[key] = _merge_dicts(result[key], value)
        else:
            result[key] = value
    return result


@lru_cache(maxsize=1)
def load_config(config_dir: str | Path = "config") -> AppConfig:
    """
    Load configuration from:
    1. config.yaml (base)
    2. config.local.yaml (local overrides, gitignored)
    3. Environment variables (${VAR} substitution)
    """
    config_path = Path(config_dir)
    base_config = _load_yaml(config_path / "config.yaml")
    local_config = _load_yaml(config_path / "config.local.yaml")

    # Merge configs
    merged = _merge_dicts(base_config, local_config)

    # Substitute environment variables
    env_vars = {**os.environ, **Settings().model_dump()}
    merged = _substitute_env_vars(merged, env_vars)

    # Parse with Pydantic for validation
    return AppConfig(**merged)


def get_config() -> AppConfig:
    """Get cached config instance."""
    return load_config()


# Convenience accessors
def get_strategy_config() -> StrategyConfig:
    return get_config().strategy


def get_risk_config() -> RiskConfig:
    return get_config().risk


def get_broker_config() -> BrokerConfig:
    return get_config().broker


def get_data_config() -> DataConfig:
    return get_config().data


def get_universe() -> list[str]:
    return get_config().universe.nifty_50


