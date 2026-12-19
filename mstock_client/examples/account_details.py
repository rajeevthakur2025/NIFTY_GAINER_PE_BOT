"""
Example: Account Details
========================

Demonstrates fetching account information.
"""

import os
from dotenv import load_dotenv

from mstock_client import MStockClient

load_dotenv()


def main():
    client = MStockClient()

    try:
        totp_secret = os.getenv("MSTOCK_TOTP_SECRET")
        if not totp_secret:
            print("TOTP secret required for account operations")
            return

        print("Logging in...")
        tokens = client.login(totp_secret)
        print(f"Logged in as: {tokens.client_name}")

        # Get profile
        print("\n--- Profile ---")
        profile = client.get_profile()
        print(f"Client ID: {profile.client_id}")
        print(f"Name: {profile.client_name}")
        print(f"Email: {profile.email}")
        print(f"Mobile: {profile.mobile}")
        print(f"Broker: {profile.broker}")
        print(f"Exchanges: {', '.join(profile.exchanges)}")

        # Get fund summary
        print("\n--- Fund Summary ---")
        funds = client.get_fund_summary()
        print(f"Equity: {funds.equity:,.2f}")
        print(f"Commodity: {funds.commodity:,.2f}")
        print(f"Used Margin: {funds.used_margin:,.2f}")
        print(f"Available Margin: {funds.available_margin:,.2f}")
        if funds.span_margin:
            print(f"Span Margin: {funds.span_margin:,.2f}")
        if funds.exposure_margin:
            print(f"Exposure Margin: {funds.exposure_margin:,.2f}")
        if funds.option_premium:
            print(f"Option Premium: {funds.option_premium:,.2f}")

        # Quick margin checks
        print("\n--- Quick Margin Checks ---")
        print(f"Available Margin: {client.get_available_margin():,.2f}")
        print(f"Used Margin: {client.get_used_margin():,.2f}")
        print(f"Total Equity: {client.get_total_equity():,.2f}")

        # Get positions
        print("\n--- Positions ---")
        positions = client.get_positions()
        total_pnl = sum(p.pnl for p in positions)
        total_m2m = sum(p.m2m for p in positions)
        print(f"Total Positions: {len(positions)}")
        print(f"Total PnL: {total_pnl:,.2f}")
        print(f"Total M2M: {total_m2m:,.2f}")
        for pos in positions:
            if pos.quantity != 0:
                print(f"  {pos.symbol}: {pos.quantity} @ {pos.net_price:.2f} | LTP: {pos.ltp:.2f} | PnL: {pos.pnl:.2f} | M2M: {pos.m2m:.2f}")

        # Get holdings
        print("\n--- Holdings ---")
        holdings = client.get_holdings()
        total_value = sum(h.ltp * h.quantity for h in holdings)
        total_pnl = sum(h.pnl for h in holdings)
        print(f"Total Holdings: {len(holdings)}")
        print(f"Total Value: {total_value:,.2f}")
        print(f"Total PnL: {total_pnl:,.2f}")
        for h in holdings[:10]:
            print(f"  {h.symbol}: {h.quantity} @ {h.avg_price:.2f} | LTP: {h.ltp:.2f} | PnL: {h.pnl:.2f} ({h.day_change_pct:+.2f}%)")

    except Exception as e:
        print(f"Error: {e}")
        import traceback
        traceback.print_exc()
    finally:
        client.logout()


if __name__ == "__main__":
    main()