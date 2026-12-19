"""
Example: Place Order
====================

Demonstrates placing, modifying, and cancelling orders.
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
            print("TOTP secret required for order operations")
            return

        print("Logging in...")
        tokens = client.login(totp_secret)
        print(f"Logged in as: {tokens.client_name}")

        # Load instruments
        client.load_instruments()

        # Get NIFTY quote for reference
        nifty = client.get_quote("NIFTY", "NSE")
        print(f"\nNIFTY Spot: {nifty.ltp}")

        # Example: Place a limit buy order for NIFTY 25000 CE (paper trading)
        # WARNING: This will place a REAL order if uncommented!
        print("\n--- ORDER EXAMPLE (COMMENTED OUT FOR SAFETY) ---")
        print("Uncomment the code below to place a real order")

        # order_data = {
        #     "variety": "regular",
        #     "tradingsymbol": "NIFTY26DEC25000CE",
        #     "exchange": "NFO",
        #     "transactiontype": "BUY",
        #     "ordertype": "LIMIT",
        #     "quantity": "75",
        #     "producttype": "NRML",
        #     "duration": "DAY",
        #     "price": "100",
        #     "triggerprice": "0",
        # }
        #
        # print("Placing order...")
        # order_id = client.place_order(order_data)
        # print(f"Order placed: {order_id}")
        #
        # # Get orders
        # orders = client.get_orders()
        # print(f"Total orders: {len(orders)}")
        #
        # # Modify order (example)
        # # modify_data = {"price": "105", "quantity": "75"}
        # # new_id = client.modify_order(order_id, modify_data)
        # # print(f"Order modified: {new_id}")
        #
        # # Cancel order (example)
        # # cancelled = client.cancel_order(order_id)
        # # print(f"Order cancelled: {cancelled}")

        # Get existing orders
        print("\nFetching existing orders...")
        orders = client.get_orders()
        for order in orders[:5]:
            print(f"  {order.order_id} | {order.trading_symbol} | {order.transaction_type} | {order.quantity} @ {order.price} | {order.status}")

        # Get positions
        print("\nFetching positions...")
        positions = client.get_positions()
        for pos in positions:
            print(f"  {pos.symbol} | Qty: {pos.quantity} | PnL: {pos.pnl:.2f} | M2M: {pos.m2m:.2f}")

        # Get holdings
        print("\nFetching holdings...")
        holdings = client.get_holdings()
        for holding in holdings[:5]:
            print(f"  {holding.symbol} | Qty: {holding.quantity} | Avg: {holding.avg_price:.2f} | LTP: {holding.ltp:.2f} | PnL: {holding.pnl:.2f}")

    except Exception as e:
        print(f"Error: {e}")
        import traceback
        traceback.print_exc()
    finally:
        client.logout()


if __name__ == "__main__":
    main()