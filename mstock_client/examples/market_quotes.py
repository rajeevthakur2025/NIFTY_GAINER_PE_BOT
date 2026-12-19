"""
Example: Market Quotes
======================

Demonstrates fetching live market quotes.
"""

import os
from dotenv import load_dotenv

from mstock_client import MStockClient, create_client

# Load environment
load_dotenv()


def main():
    # Create client
    client = MStockClient()

    try:
        # Login
        totp_secret = os.getenv("MSTOCK_TOTP_SECRET")
        if totp_secret:
            print("Logging in...")
            tokens = client.login(totp_secret)
            print(f"Logged in as: {tokens.client_name}")
        else:
            print("No TOTP secret - using demo mode")
            # For demo, use dummy auth
            client.auth = client.__class__.__bases__[0].__subclasses__()[0]  # Not applicable, skipping

        # Load instruments
        print("\nLoading instruments...")
        instruments = client.load_instruments()
        print(f"Loaded {len(instruments)} instruments")

        # Get NIFTY quote
        print("\nFetching NIFTY quote...")
        nifty = client.get_quote("NIFTY", "NSE")
        print(f"NIFTY: {nifty.ltp} (O:{nifty.open} H:{nifty.high} L:{nifty.low} C:{nifty.close})")

        # Get multiple quotes
        print("\nFetching multiple quotes...")
        quotes = client.find_and_quote(["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS"])
        for q in quotes:
            print(f"{q.trading_symbol}: {q.ltp}")

        # Get option chain quotes
        print("\nFetching option chain...")
        expiries = client.get_instruments_by_symbol("NIFTY", "NFO")
        # Find first expiry
        expiry = None
        for inst in expiries:
            if inst.is_option and inst.expiry:
                expiry = inst.expiry
                break

        if expiry:
            strikes = [25000, 25100, 25200, 24900, 24800]
            opt_quotes = client.get_option_chain_quotes("NIFTY", expiry, strikes)
            for q in opt_quotes:
                inst = client.get_instrument_by_token(q.symbol_token)
                if inst:
                    print(f"{inst.name}: {q.ltp}")

    except Exception as e:
        print(f"Error: {e}")
    finally:
        client.logout()


if __name__ == "__main__":
    main()