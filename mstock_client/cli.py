#!/usr/bin/env python
"""
Command Line Interface
======================

CLI for mStock SDK - useful for quick testing and debugging.
"""

import sys
import argparse
from pathlib import Path

from . import MStockClient, create_client
from .config import MStockConfig
from .exceptions import MStockError


def setup_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mstock-client",
        description="mStock Python SDK CLI",
    )
    parser.add_argument(
        "--version", action="version", version="mstock-client 1.0.0"
    )

    subparsers = parser.add_subparsers(dest="command", help="Commands")

    # Login command
    login_parser = subparsers.add_parser("login", help="Login to mStock")
    login_parser.add_argument("--totp", help="TOTP secret", required=True)
    login_parser.add_argument("--api-key", help="API key")
    login_parser.add_argument("--user-id", help="User ID / Client ID")
    login_parser.add_argument("--password", help="Trading password")

    # Quote command
    quote_parser = subparsers.add_parser("quote", help="Get market quote")
    quote_parser.add_argument("symbol", help="Symbol (e.g., NIFTY, RELIANCE)")
    quote_parser.add_argument("--exchange", default="NSE", help="Exchange (default: NSE)")
    quote_parser.add_argument("--mode", default="OHLC", choices=["OHLC", "LTP", "FULL"])

    # Orders command
    orders_parser = subparsers.add_parser("orders", help="Get orders")

    # Positions command
    positions_parser = subparsers.add_parser("positions", help="Get positions")

    # Holdings command
    holdings_parser = subparsers.add_parser("holdings", help="Get holdings")

    # Funds command
    funds_parser = subparsers.add_parser("funds", help="Get fund summary")

    # Profile command
    profile_parser = subparsers.add_parser("profile", help="Get user profile")

    # Instruments command
    instruments_parser = subparsers.add_parser("instruments", help="Load instrument master")
    instruments_parser.add_argument("--search", help="Search symbol")
    instruments_parser.add_argument("--exchange", help="Filter by exchange")

    return parser


def create_client_from_args(args) -> MStockClient:
    """Create client from CLI arguments or .env."""
    if (getattr(args, "api_key", None) and getattr(args, "user_id", None)
            and getattr(args, "password", None)):
        return create_client(
            api_key=args.api_key,
            user_id=args.user_id,
            password=args.password,
            totp_secret=getattr(args, "totp", None),
        )
    return MStockClient()


def cmd_login(args):
    """Login command."""
    client = create_client_from_args(args)
    try:
        tokens = client.login(args.totp)
        print(f"✓ Logged in as: {tokens.client_name} ({tokens.client_id})")
        print(f"  Exchanges: {', '.join(tokens.exchanges or [])}")
        print(f"  Expires in: {tokens.remaining_seconds // 3600}h {(tokens.remaining_seconds % 3600) // 60}m")
    except MStockError as e:
        print(f"✗ Login failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_quote(args):
    """Quote command."""
    client = create_client_from_args(args)
    try:
        # Try to login if TOTP provided
        if hasattr(args, "totp") and args.totp:
            client.login(args.totp)

        quote = client.get_quote(args.symbol, args.exchange, args.mode)
        print(f"✓ {quote.trading_symbol} ({args.exchange})")
        print(f"  LTP: {quote.ltp}")
        if quote.open:
            print(f"  Open: {quote.open}  High: {quote.high}  Low: {quote.low}  Close: {quote.close}")
        if quote.volume:
            print(f"  Volume: {quote.volume:,}")
    except MStockError as e:
        print(f"✗ Quote failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_orders(args):
    """Orders command."""
    client = create_client_from_args(args)
    try:
        orders = client.get_orders()
        print(f"✓ Total orders: {len(orders)}")
        for o in orders[:20]:
            print(f"  {o.order_id} | {o.trading_symbol} | {o.transaction_type} | {o.quantity} @ {o.price} | {o.status}")
    except MStockError as e:
        print(f"✗ Orders failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_positions(args):
    """Positions command."""
    client = create_client_from_args(args)
    try:
        positions = client.get_positions()
        print(f"✓ Total positions: {len(positions)}")
        total_pnl = 0
        for p in positions:
            if p.quantity != 0:
                print(f"  {p.symbol} | Qty: {p.quantity} | Avg: {p.net_price:.2f} | LTP: {p.ltp:.2f} | PnL: {p.pnl:.2f} | M2M: {p.m2m:.2f}")
                total_pnl += p.pnl
        print(f"  Total PnL: {total_pnl:.2f}")
    except MStockError as e:
        print(f"✗ Positions failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_holdings(args):
    """Holdings command."""
    client = create_client_from_args(args)
    try:
        holdings = client.get_holdings()
        print(f"✓ Total holdings: {len(holdings)}")
        total_value = 0
        total_pnl = 0
        for h in holdings:
            val = h.ltp * h.quantity
            total_value += val
            total_pnl += h.pnl
            print(f"  {h.symbol} | Qty: {h.quantity} | Avg: {h.avg_price:.2f} | LTP: {h.ltp:.2f} | Val: {val:,.2f} | PnL: {h.pnl:.2f} ({h.day_change_pct:+.2f}%)")
        print(f"  Total Value: {total_value:,.2f} | Total PnL: {total_pnl:.2f}")
    except MStockError as e:
        print(f"✗ Holdings failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_funds(args):
    """Funds command."""
    client = create_client_from_args(args)
    try:
        funds = client.get_fund_summary()
        print("✓ Fund Summary")
        print(f"  Equity: {funds.equity:,.2f}")
        print(f"  Commodity: {funds.commodity:,.2f}")
        print(f"  Used Margin: {funds.used_margin:,.2f}")
        print(f"  Available Margin: {funds.available_margin:,.2f}")
        if funds.span_margin:
            print(f"  Span Margin: {funds.span_margin:,.2f}")
        if funds.exposure_margin:
            print(f"  Exposure Margin: {funds.exposure_margin:,.2f}")
    except MStockError as e:
        print(f"✗ Funds failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_profile(args):
    """Profile command."""
    client = create_client_from_args(args)
    try:
        profile = client.get_profile()
        print("✓ Profile")
        print(f"  Client ID: {profile.client_id}")
        print(f"  Name: {profile.client_name}")
        print(f"  Email: {profile.email}")
        print(f"  Mobile: {profile.mobile}")
        print(f"  Broker: {profile.broker}")
        print(f"  Exchanges: {', '.join(profile.exchanges)}")
    except MStockError as e:
        print(f"✗ Profile failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def cmd_instruments(args):
    """Instruments command."""
    client = create_client_from_args(args)
    try:
        instruments = client.load_instruments()
        print(f"✓ Loaded {len(instruments)} instruments")

        if args.search:
            results = client.get_instruments_by_symbol(args.search, args.exchange)
            print(f"  Search '{args.search}': {len(results)} results")
            for inst in results[:10]:
                print(f"    {inst.token} | {inst.symbol} | {inst.name} | {inst.exchange_segment} | {inst.instrument_type}")
        else:
            # Show sample
            print("  Sample:")
            for inst in instruments[:10]:
                print(f"    {inst.token} | {inst.symbol} | {inst.exchange_segment} | {inst.instrument_type}")
    except MStockError as e:
        print(f"✗ Instruments failed: {e}")
        sys.exit(1)
    finally:
        client.logout()


def main():
    parser = setup_parser()
    args = parser.parse_args()

    if not args.command:
        parser.print_help()
        sys.exit(0)

    commands = {
        "login": cmd_login,
        "quote": cmd_quote,
        "orders": cmd_orders,
        "positions": cmd_positions,
        "holdings": cmd_holdings,
        "funds": cmd_funds,
        "profile": cmd_profile,
        "instruments": cmd_instruments,
    }

    if args.command in commands:
        commands[args.command](args)
    else:
        parser.print_help()
        sys.exit(1)


if __name__ == "__main__":
    main()