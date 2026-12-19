"""
Account Endpoints
=================

Account information endpoints.
"""

from .base import BaseEndpoint
from ..models import FundSummary, Profile
from ..constants import Endpoints


class AccountEndpoints(BaseEndpoint):
    """Account information endpoints."""

    def get_fund_summary(self) -> FundSummary:
        """Get fund summary."""
        resp = self.client.get(Endpoints.FUND_SUMMARY)
        return FundSummary.from_api_response(resp.data or {})

    def get_profile(self) -> Profile:
        """Get user profile."""
        resp = self.client.get(Endpoints.PROFILE)
        return Profile.from_api_response(resp.data or {})

    def get_available_margin(self) -> float:
        """Get available margin."""
        funds = self.get_fund_summary()
        return funds.available_margin

    def get_used_margin(self) -> float:
        """Get used margin."""
        funds = self.get_fund_summary()
        return funds.used_margin

    def get_total_equity(self) -> float:
        """Get total equity."""
        funds = self.get_fund_summary()
        return funds.equity + funds.commodity