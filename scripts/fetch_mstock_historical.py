#!/usr/bin/env python
"""
Fetch Historical 1-Minute Candle Data from MStock Type-B API

Requirements:
- MStock Type-B API credentials
- tradingapi_b package (pip install mStock-TradingApi-B)

Usage:
    python fetch_mstock_historical.py \
        --api-key YOUR_API_KEY \
        --user-id YOUR_USER_ID \
        --password YOUR_PASSWORD \
        --totp-secret YOUR_TOTP_SECRET \
        --symbol RELIANCE-EQ \
        --from-date 01-12-2026 \
        --to-date 05-12-2026 \
        --output reliance_1min.csv

Or set environment variables:
    export MSTOCK_API_KEY=...
    export MSTOCK_USER_ID=...
    export MSTOCK_PASSWORD=...
    export MSTOCK_TOTP_SECRET=...

Can also be imported as a module:
    from scripts.fetch_mstock_historical import MStockHistoricalFetcher
    fetcher = MStockHistoricalFetcher(api_key, user_id, password, totp_secret)
    fetcher.authenticate()
    df = fetcher.fetch_historical_candles_chunked("NSE", "2885", "ONE_MINUTE", "2024-01-01", "2024-01-05")
"""

import argparse
import logging
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Optional

import pandas as pd
import pyotp
from dotenv import load_dotenv

# Import MStock Type-B API
try:
    from tradingapi_b.mconnect import MConnectB
except ImportError:
    print("ERROR: tradingapi_b not installed. Run: pip install mStock-TradingApi-B")
    sys.exit(1)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(message)s",
    datefmt="%H:%M:%S"
)
logger = logging.getLogger(__name__)


class MStockHistoricalFetcher:
    """Fetch historical 1-minute candle data from MStock Type-B API."""

    def __init__(
        self,
        api_key: str,
        user_id: str,
        password: str,
        totp_secret: str,
    ):
        self.api_key = api_key
        self.user_id = user_id
        self.password = password
        self.totp_secret = totp_secret
        self.mconnect = MConnectB()
        self.mconnect.set_api_key(api_key)
        self.session_active = False

    def _convert_date_format(self, date_str: str, time_str: str) -> str:
        """Convert DD-MM-YYYY to YYYY-MM-DD HH:MM format."""
        try:
            day, month, year = date_str.split("-")
            return f"{year}-{month}-{day} {time_str}"
        except Exception:
            return date_str  # Return as-is if already in correct format

    def authenticate(self) -> bool:
        """Authenticate with MStock Type-B API using TOTP.

        Type-B auth flow:
        1. login(user_id, password) -> returns jwtToken AND refreshToken
        2. verify_totp(api_key, refreshToken_from_login, totp) -> returns new jwtToken
        3. Set the new jwtToken as access_token for API calls
        """
        try:
            logger.info("Step 1: Logging in with user_id and password...")
            login_response = self.mconnect.login(self.user_id, self.password)
            logger.debug(f"Login response type: {type(login_response)}")

            # Parse login response
            if hasattr(login_response, 'json'):
                login_data = login_response.json()
            elif isinstance(login_response, dict):
                login_data = login_response
            else:
                logger.error(f"Unexpected login response type: {type(login_response)}")
                return False

            logger.debug(f"Login JSON: {login_data}")

            if not login_data.get("status"):
                logger.error(f"Login failed: {login_data.get('message')}")
                return False

            # Extract refreshToken from login response (not request_token!)
            refresh_token = (
                login_data.get("data", {}).get("refreshToken")
                or login_data.get("refreshToken")
            )

            if not refresh_token:
                logger.error(f"Could not extract refreshToken from login response: {login_data}")
                return False

            logger.info(f"Got refresh_token: {refresh_token[:20]}...")

            # Generate TOTP
            totp = pyotp.TOTP(self.totp_secret).now()
            logger.info(f"Step 2: Verifying TOTP: {totp}")

            # Verify TOTP to get auth token (use refresh_token from login)
            verify_response = self.mconnect.verify_totp(
                self.api_key, refresh_token, totp
            )
            logger.debug(f"TOTP verify response type: {type(verify_response)}")

            if hasattr(verify_response, 'json'):
                verify_data = verify_response.json()
            elif isinstance(verify_response, dict):
                verify_data = verify_response
            else:
                logger.error(f"Unexpected verify response type: {type(verify_response)}")
                return False

            logger.debug(f"TOTP verify JSON: {verify_data}")

            if not verify_data.get("status"):
                logger.error(f"TOTP verification failed: {verify_data.get('message')}")
                return False

            # Extract new jwtToken from verify_totp response
            jwt_token = (
                verify_data.get("data", {}).get("jwtToken")
                or verify_data.get("jwtToken")
            )

            if not jwt_token:
                logger.error(f"Could not extract jwtToken from verify response: {verify_data}")
                return False

            logger.info(f"Got jwtToken: {jwt_token[:20]}...")

            # Set access token for subsequent API calls
            self.mconnect.set_access_token(jwt_token)
            self.session_active = True
            logger.info("Authentication successful!")
            return True

        except Exception as e:
            logger.error(f"Authentication failed: {e}")
            import traceback
            traceback.print_exc()
            return False

    def get_instrument_token(
        self,
        symbol: str,
        exchange: str = "NSE",
    ) -> Optional[str]:
        """
        Get instrument token for a trading symbol from the instrument master.

        Args:
            symbol: Trading symbol (e.g., "RELIANCE-EQ", "TCS-EQ")
            exchange: Exchange (NSE, BSE, NFO, etc.)

        Returns:
            Symbol token as string, or None if not found
        """
        try:
            logger.info(f"Fetching instrument master for {exchange}...")
            instruments_response = self.mconnect.get_instruments()

            if not instruments_response:
                logger.error("Empty instruments response")
                return None

            # Parse instruments - could be list of dicts or CSV string
            instruments = self._parse_instruments(instruments_response)

            # Search for symbol - MStock uses "symbol" field for base symbol (e.g., "RELIANCE")
            # and "name" field for full symbol (e.g., "RELIANCE-EQ")
            for inst in instruments:
                inst_symbol = inst.get("symbol") or inst.get("tradingsymbol") or ""
                inst_name = inst.get("name", "")
                inst_exchange = inst.get("exch_seg") or inst.get("exchange")

                # Match against symbol or name
                if (inst_symbol == symbol or inst_name == symbol or
                    inst_symbol == symbol.replace("-EQ", "") or inst_name == symbol.replace("-EQ", "")) \
                   and inst_exchange == exchange:
                    token = str(inst.get("token") or inst.get("instrument_token") or inst.get("symbol_token"))
                    logger.info(f"Found token for {symbol}: {token}")
                    return token

            # Try partial match
            for inst in instruments:
                inst_symbol = inst.get("symbol") or inst.get("tradingsymbol") or ""
                inst_name = inst.get("name", "")
                inst_exchange = inst.get("exch_seg") or inst.get("exchange")

                search_term = symbol.replace("-EQ", "")
                if (search_term in inst_symbol or search_term in inst_name) and inst_exchange == exchange:
                    token = str(inst.get("token") or inst.get("instrument_token") or inst.get("symbol_token"))
                    logger.info(f"Found token for {symbol} (partial match): {token}")
                    return token

            logger.error(f"Symbol {symbol} not found in {exchange} instruments")
            return None

        except Exception as e:
            logger.error(f"Error fetching instrument token: {e}")
            import traceback
            traceback.print_exc()
            return None

    def _parse_instruments(self, response) -> list:
        """Parse instruments response into list of dicts."""
        # Handle requests.Response object
        if hasattr(response, 'json'):
            try:
                response = response.json()
            except Exception as e:
                logger.warning(f"Could not parse response as JSON: {e}")
                return []

        if isinstance(response, list):
            return response
        elif isinstance(response, dict):
            return response.get("data", response.get("instruments", []))
        elif isinstance(response, str):
            # Could be CSV string
            import io
            try:
                df = pd.read_csv(io.StringIO(response))
                return df.to_dict("records")
            except Exception:
                logger.warning("Could not parse instruments as CSV")
                return []
        return []

    def fetch_historical_candles(
        self,
        exchange: str,
        symbol_token: str,
        interval: str,
        from_date: str,
        to_date: str,
    ) -> Optional[pd.DataFrame]:
        """
        Fetch historical OHLCV candles.

        Args:
            exchange: Exchange (NSE, NFO, BSE, etc.)
            symbol_token: Instrument token (e.g., "3045" for RELIANCE)
            interval: Candle interval ("ONE_MINUTE", "FIVE_MINUTE", etc.)
            from_date: Start date in YYYY-MM-DD HH:MM format (e.g., "2024-01-02 09:15")
            to_date: End date in YYYY-MM-DD HH:MM format (e.g., "2024-01-02 15:30")

        Returns:
            DataFrame with columns: datetime, open, high, low, close, volume
        """
        try:
            logger.info(
                f"Fetching historical candles: {exchange} {symbol_token} "
                f"{interval} {from_date} to {to_date}"
            )

            # Ensure date format is YYYY-MM-DD HH:MM
            # If input is DD-MM-YYYY, convert it
            if "-" in from_date and len(from_date.split("-")[0]) == 2:
                # DD-MM-YYYY format, convert to YYYY-MM-DD 09:15
                from_date = self._convert_date_format(from_date, "09:15")
            if "-" in to_date and len(to_date.split("-")[0]) == 2:
                to_date = self._convert_date_format(to_date, "15:30")

            logger.info(f"Using dates: {from_date} to {to_date}")

            response = self.mconnect.get_historical_chart(
                exchange,
                symbol_token,
                interval,
                from_date,
                to_date,
            )

            if not response:
                logger.warning("Empty response from historical chart API")
                return None

            logger.debug(f"Response type: {type(response)}, keys: {response.keys() if isinstance(response, dict) else 'N/A'}")

            # Parse response into DataFrame
            df = self._parse_historical_response(response)

            if df is not None and not df.empty:
                logger.info(f"Fetched {len(df)} candles from {df['datetime'].min()} to {df['datetime'].max()}")
            else:
                logger.warning("No data returned")

            return df

        except Exception as e:
            logger.error(f"Error fetching historical candles: {e}")
            import traceback
            traceback.print_exc()
            return None

    def fetch_historical_candles_chunked(
        self,
        exchange: str,
        symbol_token: str,
        interval: str,
        from_date: str,
        to_date: str,
        max_candles_per_request: int = 900,
    ) -> Optional[pd.DataFrame]:
        """
        Fetch historical candles with automatic chunking to handle API limit (1000 candles/request).

        Args:
            exchange: Exchange (NSE, NFO, BSE, etc.)
            symbol_token: Instrument token
            interval: Candle interval ("ONE_MINUTE", "FIVE_MINUTE", etc.)
            from_date: Start date in DD-MM-YYYY or YYYY-MM-DD HH:MM format
            to_date: End date in DD-MM-YYYY or YYYY-MM-DD HH:MM format
            max_candles_per_request: Max candles per API call (default 900 for safety)

        Returns:
            Combined DataFrame with all candles
        """
        import pandas as pd
        from datetime import datetime, timedelta

        # Ensure date format is YYYY-MM-DD HH:MM
        if "-" in from_date and len(from_date.split("-")[0]) == 2:
            from_date = self._convert_date_format(from_date, "09:15")
        if "-" in to_date and len(to_date.split("-")[0]) == 2:
            to_date = self._convert_date_format(to_date, "15:30")

        logger.info(f"Fetching historical candles (chunked): {exchange} {symbol_token} {interval} {from_date} to {to_date}")

        # Parse dates
        start_dt = datetime.strptime(from_date, "%Y-%m-%d %H:%M")
        end_dt = datetime.strptime(to_date, "%Y-%m-%d %H:%M")

        # Calculate minutes per candle based on interval
        interval_minutes = {
            "ONE_MINUTE": 1,
            "FIVE_MINUTE": 5,
            "TEN_MINUTE": 10,
            "FIFTEEN_MINUTE": 15,
            "THIRTY_MINUTE": 30,
            "ONE_HOUR": 60,
            "ONE_DAY": 1440,
        }
        minutes_per_candle = interval_minutes.get(interval, 1)

        # Estimate candles per day (market hours: 9:15-15:30 = 375 minutes)
        market_minutes_per_day = 375
        candles_per_day = market_minutes_per_day // minutes_per_candle

        # Calculate how many days per chunk to stay under max_candles_per_request
        days_per_chunk = max(1, max_candles_per_request // candles_per_day)

        all_dfs = []
        current_start = start_dt

        while current_start < end_dt:
            chunk_end = min(current_start + timedelta(days=days_per_chunk), end_dt)

            chunk_from = current_start.strftime("%Y-%m-%d %H:%M")
            chunk_to = chunk_end.strftime("%Y-%m-%d %H:%M")

            logger.info(f"Fetching chunk: {chunk_from} to {chunk_to}")
            df = self.fetch_historical_candles(exchange, symbol_token, interval, chunk_from, chunk_to)

            if df is not None and not df.empty:
                all_dfs.append(df)

            current_start = chunk_end + timedelta(minutes=1)

        if not all_dfs:
            logger.warning("No data returned from any chunk")
            return None

        # Combine all chunks
        combined = pd.concat(all_dfs, ignore_index=True)
        combined = combined.drop_duplicates(subset=["datetime"]).sort_values("datetime").reset_index(drop=True)

        logger.info(f"Combined {len(combined)} candles from {combined['datetime'].min()} to {combined['datetime'].max()}")
        return combined

    def _parse_historical_response(self, response) -> Optional[pd.DataFrame]:
        """Parse historical chart API response into DataFrame."""
        try:
            # Handle requests.Response object
            if hasattr(response, 'json'):
                try:
                    response = response.json()
                except Exception as e:
                    logger.warning(f"Could not parse response as JSON: {e}")
                    return None

            # Response could be list of lists, list of dicts, or dict with data key
            data = None

            if isinstance(response, list):
                data = response
            elif isinstance(response, dict):
                # MStock returns: {"status": True, "data": {"candles": [...]}}
                # or {"status": True, "candles": [...]}
                data = response.get("data", response.get("candles", []))
                # If data is a dict with "candles" key, extract the list
                if isinstance(data, dict):
                    data = data.get("candles", [])
            else:
                logger.warning(f"Unexpected response type: {type(response)}")
                return None

            if not data:
                return pd.DataFrame()

            # Expected format: [timestamp, open, high, low, close, volume]
            # or list of dicts with keys: t, o, h, l, c, v
            df = pd.DataFrame(data)

            if df.empty:
                return df

            # Handle different column formats
            if len(df.columns) >= 6:
                # Assume list of lists: [t, o, h, l, c, v]
                df.columns = ["datetime", "open", "high", "low", "close", "volume"] + list(df.columns[6:])
            elif set(["t", "o", "h", "l", "c", "v"]).issubset(set(df.columns)):
                df = df.rename(columns={"t": "datetime", "o": "open", "h": "high", "l": "low", "c": "close", "v": "volume"})

            # Ensure required columns exist
            required = ["datetime", "open", "high", "low", "close", "volume"]
            for col in required:
                if col not in df.columns:
                    logger.warning(f"Missing column: {col}")
                    return None

            # Convert datetime - handle both Unix timestamp and YYYY-MM-DD HH:MM format
            # MStock returns datetime as string in "YYYY-MM-DD HH:MM" format (IST)
            df["datetime"] = pd.to_datetime(df["datetime"], format="%Y-%m-%d %H:%M")
            # Localize to IST (Asia/Kolkata)
            df["datetime"] = df["datetime"].dt.tz_localize("Asia/Kolkata")

            # Convert numeric columns
            for col in ["open", "high", "low", "close", "volume"]:
                df[col] = pd.to_numeric(df[col], errors="coerce")

            # Drop rows with NaN
            df = df.dropna(subset=["open", "high", "low", "close"])

            # Sort by datetime
            df = df.sort_values("datetime").reset_index(drop=True)

            return df[required]

        except Exception as e:
            logger.error(f"Error parsing historical response: {e}")
            import traceback
            traceback.print_exc()
            return None

    def fetch_intraday_candles(
        self,
        exchange: str,
        symbol_token: str,
        interval: str,
    ) -> Optional[pd.DataFrame]:
        """
        Fetch current-day intraday candles (for today's data).

        Args:
            exchange: Exchange (NSE, NFO, etc.)
            symbol_token: Instrument token
            interval: Candle interval ("ONE_MINUTE", "FIVE_MINUTE", etc.)

        Returns:
            DataFrame with columns: datetime, open, high, low, close, volume
        """
        try:
            logger.info(f"Fetching intraday candles: {exchange} {symbol_token} {interval}")

            response = self.mconnect.get_intraday_chart(
                exchange,
                symbol_token,
                interval,
            )

            if not response:
                logger.warning("Empty intraday response")
                return None

            df = self._parse_historical_response(response)
            return df

        except Exception as e:
            logger.error(f"Error fetching intraday candles: {e}")
            import traceback
            traceback.print_exc()
            return None


def main():
    # Load .env file
    load_dotenv()

    parser = argparse.ArgumentParser(
        description="Fetch historical 1-minute candle data from MStock Type-B API",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # Using command line arguments
  python fetch_mstock_historical.py \\
      --api-key YOUR_API_KEY \\
      --user-id YOUR_USER_ID \\
      --password YOUR_PASSWORD \\
      --totp-secret YOUR_TOTP_SECRET \\
      --symbol RELIANCE-EQ \\
      --from-date 01-12-2026 \\
      --to-date 05-12-2026 \\
      --output reliance_1min.csv

  # Using environment variables
  export MSTOCK_API_KEY=...
  export MSTOCK_USER_ID=...
  export MSTOCK_PASSWORD=...
  export MSTOCK_TOTP_SECRET=...
  python fetch_mstock_historical.py --symbol RELIANCE-EQ --from-date 01-12-2026 --to-date 05-12-2026
        """
    )

    # Credentials
    parser.add_argument("--api-key", default=os.getenv("MSTOCK_API_KEY"), help="MStock API Key")
    parser.add_argument("--user-id", default=os.getenv("MSTOCK_USER_ID"), help="MStock User ID")
    parser.add_argument("--password", default=os.getenv("MSTOCK_PASSWORD"), help="MStock Password")
    parser.add_argument("--totp-secret", default=os.getenv("MSTOCK_TOTP_SECRET"), help="MStock TOTP Secret")

    # Query parameters
    parser.add_argument("--symbol", required=True, help="Trading symbol (e.g., RELIANCE-EQ, TCS-EQ)")
    parser.add_argument("--exchange", default="NSE", help="Exchange (default: NSE)")
    parser.add_argument("--interval", default="ONE_MINUTE", help="Candle interval (default: ONE_MINUTE)")
    parser.add_argument("--from-date", required=True, help="Start date (DD-MM-YYYY)")
    parser.add_argument("--to-date", required=True, help="End date (DD-MM-YYYY)")

    # Output
    parser.add_argument("--output", "-o", help="Output CSV file path")
    parser.add_argument("--auto-token", action="store_true", help="Auto-fetch symbol token from instrument master")

    # Debug
    parser.add_argument("--debug", action="store_true", help="Enable debug logging")

    args = parser.parse_args()

    # Validate credentials
    creds = {
        "api_key": args.api_key,
        "user_id": args.user_id,
        "password": args.password,
        "totp_secret": args.totp_secret,
    }
    missing = [k for k, v in creds.items() if not v]
    if missing:
        logger.error(f"Missing credentials: {missing}. Provide via args or env vars (MSTOCK_API_KEY, etc.)")
        sys.exit(1)

    if args.debug:
        logger.setLevel(logging.DEBUG)

    # Initialize fetcher
    fetcher = MStockHistoricalFetcher(**creds)

    # Authenticate
    if not fetcher.authenticate():
        logger.error("Authentication failed. Check credentials and TOTP secret.")
        sys.exit(1)

    # Get symbol token
    symbol_token = None
    if args.auto_token:
        logger.info(f"Auto-fetching token for {args.symbol}...")
        symbol_token = fetcher.get_instrument_token(args.symbol, args.exchange)
        if not symbol_token:
            logger.error(f"Could not find token for {args.symbol}. Try providing manually.")
            sys.exit(1)
    else:
        # Try to get from instrument master anyway
        symbol_token = fetcher.get_instrument_token(args.symbol, args.exchange)
        if not symbol_token:
            logger.warning("Could not auto-fetch token. You may need to provide it manually.")

    if not symbol_token:
        logger.error("Symbol token is required. Use --auto-token or provide manually.")
        sys.exit(1)

    # Fetch historical data - use chunked method for multi-day ranges
    from datetime import datetime
    # Check if date range spans multiple days
    from_dt = args.from_date
    to_dt = args.to_date
    if "-" in from_dt and len(from_dt.split("-")[0]) == 2:
        from_dt = fetcher._convert_date_format(from_dt, "09:15")
    if "-" in to_dt and len(to_dt.split("-")[0]) == 2:
        to_dt = fetcher._convert_date_format(to_dt, "15:30")

    from_parsed = datetime.strptime(from_dt, "%Y-%m-%d %H:%M")
    to_parsed = datetime.strptime(to_dt, "%Y-%m-%d %H:%M")
    days_diff = (to_parsed - from_parsed).days

    if days_diff >= 1:
        logger.info(f"Date range spans {days_diff} days, using chunked fetch...")
        df = fetcher.fetch_historical_candles_chunked(
            exchange=args.exchange,
            symbol_token=symbol_token,
            interval=args.interval,
            from_date=args.from_date,
            to_date=args.to_date,
        )
    else:
        df = fetcher.fetch_historical_candles(
            exchange=args.exchange,
            symbol_token=symbol_token,
            interval=args.interval,
            from_date=args.from_date,
            to_date=args.to_date,
        )

    if df is None or df.empty:
        logger.error("No data fetched")
        sys.exit(1)

    # Display sample
    print("\n" + "=" * 80)
    print(f"SAMPLE DATA ({len(df)} rows)")
    print("=" * 80)
    print(df.head(10).to_string(index=False))
    print("...")
    print(df.tail(5).to_string(index=False))
    print("=" * 80)

    # Save to CSV
    if args.output:
        output_path = Path(args.output)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(output_path, index=False)
        logger.info(f"Saved {len(df)} candles to {output_path}")
    else:
        # Default output name
        default_name = f"{args.symbol.replace('-EQ', '')}_{args.from_date}_to_{args.to_date}_1min.csv"
        df.to_csv(default_name, index=False)
        logger.info(f"Saved {len(df)} candles to {default_name}")

    logger.info("Done!")


if __name__ == "__main__":
    main()