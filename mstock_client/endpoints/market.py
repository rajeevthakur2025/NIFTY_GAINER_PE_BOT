"""
Market Data Endpoints
=====================

Market data endpoint wrappers.
"""

from typing import Dict, List, Optional
from .base import BaseEndpoint
from ..models import Quote, Candle, Instrument
from ..constants import Endpoints
from ..exceptions import InstrumentNotFoundError, ValidationError


class MarketEndpoints(BaseEndpoint):
    """Market data endpoints."""

    def get_quotes(
        self,
        exchange_tokens: Dict[str, List[str]],
        mode: str = "OHLC",
    ) -> List[Quote]:
        """Get live quotes for multiple instruments.

        Args:
            exchange_tokens: Dict of exchange -> list of tokens.
            mode: "OHLC", "LTP", or "FULL".

        Returns:
            List of Quote objects.
        """
        payload = {"mode": mode, "exchangeTokens": exchange_tokens}
        resp = self.client.post(Endpoints.QUOTE, json=payload)

        quotes = []
        for item in (resp.data or {}).get("fetched", []):
            try:
                quotes.append(Quote.from_api_response(item))
            except Exception as e:
                self.client.logger.warning("Failed to parse quote: %s", e)

        unfetched = (resp.data or {}).get("unfetched", [])
        if unfetched:
            self.client.logger.warning("Some instruments not fetched: %s", unfetched)

        return quotes

    def get_quote(self, symbol: str, exchange: str = "NSE", mode: str = "OHLC") -> Quote:
        """Get quote for single symbol."""
        inst = self.client.get_equity(symbol, exchange)
        if not inst:
            raise InstrumentNotFoundError(symbol, exchange)

        quotes = self.get_quotes({exchange: [inst.token]}, mode)
        if not quotes:
            raise InstrumentNotFoundError(symbol, exchange)

        return quotes[0]

    def get_ohlc(self, exchange_tokens: Dict[str, List[str]]) -> List[Quote]:
        """Get OHLC quotes."""
        return self.get_quotes(exchange_tokens, "OHLC")

    def get_ltp(self, exchange_tokens: Dict[str, List[str]]) -> List[Quote]:
        """Get LTP quotes."""
        return self.get_quotes(exchange_tokens, "LTP")

    def find_and_quote(
        self,
        symbols: List[str],
        exchange: str = "NSE",
        mode: str = "OHLC",
    ) -> List[Quote]:
        """Find instruments by symbols and get quotes."""
        exchange_tokens: Dict[str, List[str]] = {}
        for sym in symbols:
            instruments = self.client.get_instruments_by_symbol(sym, exchange)
            for inst in instruments:
                if inst.exchange_segment not in exchange_tokens:
                    exchange_tokens[inst.exchange_segment] = []
                if inst.token not in exchange_tokens[inst.exchange_segment]:
                    exchange_tokens[inst.exchange_segment].append(inst.token)

        if not any(exchange_tokens.values()):
            raise ValidationError(f"No valid instruments found for symbols: {symbols}")

        return self.get_quotes(exchange_tokens, mode)

    def get_historical_candles(
        self,
        exchange: str,
        symbol_token: str,
        interval: str,
        from_date: str,
        to_date: str,
    ) -> List[Candle]:
        """Get historical candles; dates use YYYY-MM-DD HH:MM and exchange names such as NSE."""
        payload = {
            "exchange": exchange,
            "symboltoken": symbol_token,
            "interval": interval,
            "fromdate": from_date,
            "todate": to_date,
        }
        resp = self.client.post(Endpoints.HISTORICAL, json=payload)

        candles = []
        for row in (resp.data or {}).get("candles", []):
            if len(row) >= 6:
                candles.append(Candle(
                    time=str(row[0]),
                    open=float(row[1]),
                    high=float(row[2]),
                    low=float(row[3]),
                    close=float(row[4]),
                    volume=int(row[5]),
                ))
        return candles

    def get_intraday_candles(
        self,
        exchange: str,
        symbol_token: str,
        interval: str = "FIVE_MINUTE",
    ) -> List[Candle]:
        """Get today's candles; exchange is a Type B numeric code string (for example, 1 for NSE)."""
        payload = {
            "exchange": exchange,
            "symboltoken": symbol_token,
            "interval": interval,
        }
        resp = self.client.post(Endpoints.INTRADAY, json=payload)

        candles = []
        for row in (resp.data or {}).get("candles", []):
            if len(row) >= 6:
                candles.append(Candle(
                    time=str(row[0]),
                    open=float(row[1]),
                    high=float(row[2]),
                    low=float(row[3]),
                    close=float(row[4]),
                    volume=int(row[5]),
                ))
        return candles

    def get_instrument_master(self) -> List[Instrument]:
        """Get full instrument master."""
        self.client.load_instruments(force_reload=True)
        return self.client._instruments

    def search_instruments(self, query: str, exchange: Optional[str] = None) -> List[Instrument]:
        """Search instruments by symbol/name."""
        if not self.client._instruments_loaded:
            self.client.load_instruments()

        query = query.upper()
        results = []
        for inst in self.client._instruments:
            if query in inst.symbol.upper() or query in inst.name.upper():
                if exchange is None or inst.exchange_segment == exchange:
                    results.append(inst)
        return results