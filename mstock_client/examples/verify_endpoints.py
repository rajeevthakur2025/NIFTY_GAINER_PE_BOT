"""Live connectivity checks for mStock REST and WebSocket APIs.

This checks transport/API reachability only. It never places, modifies, or
cancels an order. Credentials are loaded from the project's .env file.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Callable

# Allow `python examples/verify_endpoints.py` from a source checkout.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mstock_client import MStockClient
from mstock_client.constants import Endpoints


def check(name: str, call: Callable[[], object]) -> bool:
    try:
        call()
    except Exception as exc:
        print(f"FAIL  {name}: {type(exc).__name__}: {exc}")
        return False
    print(f"PASS  {name}")
    return True


def request(client: MStockClient, method: str, endpoint: str, **kwargs):
    """Call the API without decoding its response into SDK models."""
    response = client.session.request(
        method, f"{client.config.base_url}{endpoint}",
        headers=client.auth.get_headers(), timeout=client.config.timeout, **kwargs
    )
    if response.status_code >= 400:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:200]}")
    return response.json()


def instrument_token(client: MStockClient) -> str:
    """Read a token without assuming the API returns an object-shaped payload."""
    data = request(client, "GET", Endpoints.INSTRUMENT_MASTER)
    rows = data.get("data", data) if isinstance(data, dict) else data
    rows = rows if isinstance(rows, list) else []
    for row in rows:
        if str(row.get("exch_seg", row.get("exchange", ""))).upper() == "NSE":
            return str(row.get("token") or row.get("symboltoken"))
    raise RuntimeError("No NSE instrument token returned")


def websocket_check(client: MStockClient) -> None:
    """Check the documented query-string/login/subscription WebSocket flow."""
    try:
        from websocket import WebSocketTimeoutException, create_connection
    except ImportError as exc:
        raise RuntimeError("install websocket-client to test WebSocket connectivity") from exc

    from mstock_client.utils import build_subscription_payload, build_ws_url

    access_token = client.tokens.jwt_token if client.tokens else ""
    if not access_token:
        raise RuntimeError("No JWT access token available")

    token = instrument_token(client)
    ws = create_connection(
        build_ws_url(client.config.api_key, access_token, client.config.ws_base_url),
        timeout=client.config.timeout,
    )
    try:
        ws.send(f"LOGIN:{access_token}")
        ws.send(json.dumps(build_subscription_payload(1, 1, 1, token, correlation_id="")))
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            ws.settimeout(max(0.1, deadline - time.monotonic()))
            try:
                message = ws.recv()
            except WebSocketTimeoutException:
                break
            if isinstance(message, bytes):
                return
        raise RuntimeError("No binary market-data packet received within 15 seconds")
    finally:
        ws.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()

    try:
        client = MStockClient()
        client.ensure_authenticated()
    except Exception as exc:
        print(f"AUTH FAIL: {exc}", file=sys.stderr)
        return 2

    passed = failed = 0

    def run(name: str, call: Callable[[], object]) -> None:
        nonlocal passed, failed
        if check(name, call):
            passed += 1
        else:
            failed += 1

    # Use the generic request path so connectivity checks do not fail merely
    # because a response shape differs from the SDK model's expected shape.
    run("instrument master", lambda: request(client, "GET", Endpoints.INSTRUMENT_MASTER))
    run("orders", lambda: request(client,"GET", Endpoints.ORDER_BOOK))
    run("trades", lambda: request(client, "POST", Endpoints.TRADE_BOOK, json={
        "fromdate": datetime.now().strftime("%d-%b-%Y"),
        "todate": datetime.now().strftime("%d-%b-%Y"),
    }))
    run("positions", lambda: request(client,"GET", Endpoints.POSITIONS))
    run("holdings", lambda: request(client,"GET", Endpoints.HOLDINGS))
    run("fund summary", lambda: request(client,"GET", Endpoints.FUND_SUMMARY))
    run("profile", lambda: request(client,"GET", Endpoints.PROFILE))

    try:
        token = instrument_token(client)
        run("quote", lambda: request(client,
            "POST", Endpoints.QUOTE,
            json={"mode": "LTP", "exchangeTokens": {"NSE": [token]}},
        ))
        run("historical candles", lambda: request(client,
            "POST", Endpoints.HISTORICAL,
            json={"exchange": "NSE", "symboltoken": token, "interval": "FIVE_MINUTE",
                  "fromdate": "11-Dec-2026 09:15", "todate": "11-Dec-2026 15:30"},
        ))
        run("intraday candles", lambda: request(client,
            "POST", Endpoints.INTRADAY,
            json={"exchange": "1", "symboltoken": token, "interval": "FIVE_MINUTE"},
        ))
    except Exception as exc:
        print(f"FAIL  market data setup: {type(exc).__name__}: {exc}")
        failed += 1

    run("websocket", lambda: websocket_check(client))
    run("logout", client.logout)
    print(f"\n{passed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
