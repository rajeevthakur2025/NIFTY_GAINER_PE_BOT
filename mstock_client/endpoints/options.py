"""
Option Endpoints
================

Option chain and contract endpoints.
"""

from typing import List, Dict, Optional
from .base import BaseEndpoint
from ..models import Quote, OptionContract, OptionChain
from ..constants import Endpoints
from ..exceptions import ValidationError


class OptionEndpoints(BaseEndpoint):
    """Option chain and contract endpoints."""

    def get_option_chain_quotes(
        self,
        symbol: str,
        expiry: str,
        strikes: List[float],
        option_types: List[str] = None,
        exchange: str = "NFO",
        mode: str = "OHLC",
    ) -> List[Quote]:
        """Get quotes for option chain strikes."""
        if option_types is None:
            option_types = ["CE", "PE"]

        exchange_tokens: Dict[str, List[str]] = {}
        for strike in strikes:
            strike_str = str(int(strike)) if isinstance(strike, float) and strike.is_integer() else str(strike)
            for opt_type in option_types:
                inst = self.client.find_option(symbol, expiry, strike_str, opt_type, exchange)
                if inst:
                    if inst.exchange_segment not in exchange_tokens:
                        exchange_tokens[inst.exchange_segment] = []
                    if inst.token not in exchange_tokens[inst.exchange_segment]:
                        exchange_tokens[inst.exchange_segment].append(inst.token)

        if not any(exchange_tokens.values()):
            raise ValidationError(f"No valid options found for {symbol} {expiry}")

        return self.client.get_quotes(exchange_tokens, mode)

    def get_option_contract(
        self,
        symbol: str,
        expiry: str,
        strike: float,
        option_type: str,
        exchange: str = "NFO",
    ) -> Optional[OptionContract]:
        """Get specific option contract."""
        strike_str = str(int(strike)) if isinstance(strike, float) and strike.is_integer() else str(strike)
        inst = self.client.find_option(symbol, expiry, strike_str, option_type, exchange)
        if inst:
            return OptionContract.from_instrument(inst)
        return None

    def get_atm_strike(self, symbol: str, expiry: str, spot_price: float) -> float:
        """Get ATM strike for given spot price."""
        # Find nearest strike (assuming 50-point intervals for NIFTY)
        return round(spot_price / 50) * 50

    def get_expiry_dates(self, symbol: str = "NIFTY") -> List[str]:
        """Get available expiry dates for symbol."""
        if not self.client._instruments_loaded:
            self.client.load_instruments()

        expiries = set()
        for inst in self.client._instruments:
            if inst.symbol.upper() == symbol.upper() and inst.is_option and inst.expiry:
                expiries.add(inst.expiry)

        return sorted(list(expiries))

    def get_strikes_for_expiry(self, symbol: str, expiry: str, exchange: str = "NFO") -> List[float]:
        """Get all available strikes for an expiry."""
        if not self.client._instruments_loaded:
            self.client.load_instruments()

        strikes = set()
        for inst in self.client._instruments:
            if (inst.symbol.upper() == symbol.upper()
                and inst.expiry.upper() == expiry.upper()
                and inst.exchange_segment == exchange
                and inst.is_option
                and inst.strike):
                try:
                    strikes.add(float(inst.strike))
                except ValueError:
                    pass

        return sorted(list(strikes))

    def build_option_chain(
        self,
        symbol: str,
        expiry: str,
        spot_price: float,
        exchange: str = "NFO",
    ) -> OptionChain:
        """Build complete option chain for an expiry."""
        strikes = self.get_strikes_for_expiry(symbol, expiry, exchange)
        if not strikes:
            raise ValidationError(f"No strikes found for {symbol} {expiry}")

        quotes = self.get_option_chain_quotes(symbol, expiry, strikes, ["CE", "PE"], exchange)

        calls = {}
        puts = {}
        for quote in quotes:
            inst = self.client.get_instrument_by_token(quote.symbol_token)
            if inst and inst.is_option:
                strike = float(inst.strike) if inst.strike else 0
                if "CE" in inst.name.upper():
                    calls[strike] = quote
                elif "PE" in inst.name.upper():
                    puts[strike] = quote

        return OptionChain(
            symbol=symbol,
            expiry=expiry,
            spot_price=spot_price,
            strikes=strikes,
            calls=calls,
            puts=puts,
        )