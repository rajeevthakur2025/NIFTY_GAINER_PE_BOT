"""
Logging Setup
=============

Provides structured logging for the mStock SDK.
"""

import logging
import sys
from typing import Any, Optional

from .config import MStockConfig


# -------------------------------------------------------------------------
# Module-level logger cache
# -------------------------------------------------------------------------
_loggers: dict[str, logging.Logger] = {}


def setup_logger(config: MStockConfig, name: str = "mstock_client") -> logging.Logger:
    """
    Configure and return a logger instance.

    Args:
        config: MStockConfig with log_level and log_file settings
        name: Logger name (usually __name__ of calling module)

    Returns:
        Configured logging.Logger instance
    """
    logger = logging.getLogger(name)
    logger.setLevel(getattr(logging, config.log_level.upper(), logging.INFO))

    # Clear existing handlers to avoid duplicates
    logger.handlers.clear()

    # Console handler
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(getattr(logging, config.log_level.upper(), logging.INFO))
    console_format = logging.Formatter(
        "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S"
    )
    console_handler.setFormatter(console_format)
    logger.addHandler(console_handler)

    # File handler (if configured)
    if config.log_file:
        try:
            import os
            os.makedirs(os.path.dirname(config.log_file), exist_ok=True)
            file_handler = logging.FileHandler(config.log_file)
            file_handler.setLevel(logging.DEBUG)
            file_format = logging.Formatter(
                "%(asctime)s | %(levelname)-8s | %(name)s | %(funcName)s:%(lineno)d | %(message)s"
            )
            file_handler.setFormatter(file_format)
            logger.addHandler(file_handler)
        except Exception:
            # If file logging fails, continue with console only
            pass

    # Prevent propagation to root logger
    logger.propagate = False

    _loggers[name] = logger
    return logger


def get_logger(name: str = "mstock_client") -> logging.Logger:
    """
    Get a logger instance. Creates one with default settings if not exists.

    Args:
        name: Logger name (usually __name__ of calling module)

    Returns:
        logging.Logger instance
    """
    if name in _loggers:
        return _loggers[name]

    # Create with default INFO level if not configured
    logger = logging.getLogger(name)
    if not logger.handlers:
        logger.setLevel(logging.INFO)
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(logging.Formatter(
            "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S"
        ))
        logger.addHandler(handler)
        logger.propagate = False
        _loggers[name] = logger

    return logger


class LoggerMixin:
    """
    Mixin class that adds a logger property to any class.

    Usage:
        class MyClass(LoggerMixin):
            def do_something(self):
                self.logger.info("Doing something")

    The logger is created lazily on first access, using the class name.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._logger: Optional[logging.Logger] = None

    @property
    def logger(self) -> logging.Logger:
        """
        Get the logger for this instance.

        Creates a logger named after the class on first access.
        """
        if self._logger is None:
            # Use class name as logger name (e.g., "mstock_client.auth.AuthProvider")
            logger_name = f"{self.__class__.__module__}.{self.__class__.__name__}"
            self._logger = get_logger(logger_name)
        return self._logger

    @logger.setter
    def logger(self, value: logging.Logger) -> None:
        """
        Allow setting a custom logger instance.

        This is useful for tests or when injecting a pre-configured logger.
        """
        self._logger = value