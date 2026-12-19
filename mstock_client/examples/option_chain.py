"""
Example: Option Chain
=====================

Demonstrates fetching option chain data.
"""

import os
from dotenv import load_dotenv

from mstock_client import MStockClient

load_dotenv()


def main():
    client = MStockClient()

    try:
        totp_secret = os.getenv("MSTOCK_TOTP_SECRET")
        if totp_secret:
            print("Logging in...")
            tokens = client.login(totp_secret)
            print(f"Logged in as: {tokens.client_name}")
        else:
            print("No TOTP secret - demo mode only")
            return

        # Load instruments
        print("\nLoading instruments...")
        client.load_instruments()

        # Get expiries
        expiries = client.get_instruments_by_symbol("NIFTY", "NFO")
        option_expiries = sorted(set(inst.expiry for inst in expiries if inst.is_option and inst.expiry))
        print(f"Available expiries: {option_expiries[:5]}")

        if option_expiries:
            expiry = option_expiries[0]
            print(f"\nUsing expiry: {expiry}")

            # Get strikes
            strikes = client.get_instruments_by_symbol("NIFTY", "NFO")
            unique_strikes = sorted(set(
                float(inst.strike) for inst in strikes
                if inst.is_option and inst.expiry == expiry and inst.strike
            ))
            print(f"Available strikes (sample): {unique_strikes[:10]}")

            # Get ATM strikes
            nifty_quote = client.get_quote("NIFTY", "NSE")
            spot = nifty_quote.ltp
            atm = round(spot / 50) * 50
            print(f"Spot: {spot}, ATM: {atm}")

            # Fetch option chain around ATM
            chain_strikes = [atm - 200, atm - 100, atm, atm + 100, atm + 200]
            print(f"\nFetching quotes for strikes: {chain_strikes}")

            opt_quotes = client.get_option_chain_quotes("NIFTY", expiry, chain_strikes)

            print("\nOption Chain:")
            print(f"{'Strike':>10} | {'CE LTP':>10} | {'PE LTP':>10} | {'CE OI':>12} | {'PE OI':>12}")
            print("-" * 70)

            for strike in chain_strikes:
                ce_quote = None
                pe_quote = None
                for q in opt_quotes:
                    inst = client.get_instrument_by_token(q.symbol_token)
                    if inst and float(inst.strike) == strike:
                        if "CE" in inst.name.upper():
                            ce_quote = q
                        elif "PE" in inst.name.upper():
                            pe_quote = q

                ce_ltp = ce_quote.ltp if ce_quote else "N/A"
                pe_ltp = pe_quote.ltp if pe_quote else "N/A"
                ce_oi = ce_quote.oi if ce_quote and ce_quote.oi else "N/A"
                pe_oi = pe_quote.oi if pe_quote and pe_quote.oi else "N/A"

                print(f"{strike:>10.0f} | {str(ce_ltp):>10} | {str(pe_ltp):>10} | {str(ce_oi):>12} | {str(pe_oi):>12}")

    except Exception as e:
        print(f"Error: {e}")
        import traceback
        traceback.print_exc()
    finally:
        client.logout()


if __name__ == "__main__":
    main()