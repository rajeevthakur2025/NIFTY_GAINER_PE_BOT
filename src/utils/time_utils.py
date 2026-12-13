"""
Time utilities for Indian market hours.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Optional
import pytz


IST = pytz.timezone("Asia/Kolkata")


def ist_now() -> datetime:
    """Get current time in IST."""
    return datetime.now(IST)


def market_open_today(date: Optional[datetime] = None) -> datetime:
    """Get market open time (9:15 AM) for given date (or today)."""
    if date is None:
        date = ist_now()
    if date.tzinfo is None:
        date = IST.localize(date)
    return date.replace(hour=9, minute=15, second=0, microsecond=0)


def market_close_today(date: Optional[datetime] = None) -> datetime:
    """Get market close time (3:30 PM) for given date (or today)."""
    if date is None:
        date = ist_now()
    if date.tzinfo is None:
        date = IST.localize(date)
    return date.replace(hour=15, minute=30, second=0, microsecond=0)


def pre_market_open_today(date: Optional[datetime] = None) -> datetime:
    """Get pre-market open time (9:00 AM) for given date."""
    if date is None:
        date = ist_now()
    if date.tzinfo is None:
        date = IST.localize(date)
    return date.replace(hour=9, minute=0, second=0, microsecond=0)


def is_market_open(dt: Optional[datetime] = None) -> bool:
    """Check if market is open at given time (or now)."""
    if dt is None:
        dt = ist_now()
    if dt.tzinfo is None:
        dt = IST.localize(dt)

    # Check weekday (Mon-Fri = 0-4)
    if dt.weekday() >= 5:
        return False

    market_open = market_open_today(dt)
    market_close = market_close_today(dt)

    return market_open <= dt <= market_close


def is_pre_market(dt: Optional[datetime] = None) -> bool:
    """Check if in pre-market session (9:00-9:15)."""
    if dt is None:
        dt = ist_now()
    if dt.tzinfo is None:
        dt = IST.localize(dt)

    if dt.weekday() >= 5:
        return False

    pre_open = pre_market_open_today(dt)
    market_open = market_open_today(dt)

    return pre_open <= dt < market_open


def seconds_until_market_open(dt: Optional[datetime] = None) -> float:
    """Seconds until next market open."""
    if dt is None:
        dt = ist_now()
    if dt.tzinfo is None:
        dt = IST.localize(dt)

    next_open = market_open_today(dt)

    # If already past today's open, get next weekday
    if dt >= next_open:
        days_ahead = 1
        while True:
            next_day = dt + timedelta(days=days_ahead)
            if next_day.weekday() < 5:  # Mon-Fri
                next_open = market_open_today(next_day)
                break
            days_ahead += 1

    return (next_open - dt).total_seconds()


def seconds_until_market_close(dt: Optional[datetime] = None) -> float:
    """Seconds until market close today."""
    if dt is None:
        dt = ist_now()
    if dt.tzinfo is None:
        dt = IST.localize(dt)

    close = market_close_today(dt)
    if dt >= close:
        return 0

    return (close - dt).total_seconds()


def round_to_strike(price: float, step: float = 50) -> float:
    """Round price to nearest strike interval."""
    return round(price / step) * step


def get_current_expiry(reference: Optional[datetime] = None) -> datetime:
    """
    Get current weekly expiry (Thursday).
    Returns the Thursday of current week, or next Thursday if today is past Thursday.
    """
    if reference is None:
        reference = ist_now()
    if reference.tzinfo is None:
        reference = IST.localize(reference)

    # Thursday = 3
    days_ahead = 3 - reference.weekday()
    if days_ahead < 0:  # Past Thursday
        days_ahead += 7
    elif days_ahead == 0 and reference.time() >= time(15, 30):  # Past close on Thursday
        days_ahead += 7

    expiry_date = reference + timedelta(days=days_ahead)
    return expiry_date.replace(hour=15, minute=30, second=0, microsecond=0)


def get_next_weekly_expiry(reference: Optional[datetime] = None) -> datetime:
    """Get next weekly expiry (Thursday after current)."""
    current = get_current_expiry(reference)
    return current + timedelta(days=7)


def format_ist(dt: datetime) -> str:
    """Format datetime as IST string."""
    if dt.tzinfo is None:
        dt = IST.localize(dt)
    return dt.strftime("%Y-%m-%d %H:%M:%S IST")


