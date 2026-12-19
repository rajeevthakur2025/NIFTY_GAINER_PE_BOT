# SDK Examples

Run these from the repository root after configuring `.env`:

```bash
python -m mstock_client.examples.account_details
python -m mstock_client.examples.market_quotes
python -m mstock_client.examples.option_chain
python -m mstock_client.examples.verify_endpoints
```

| Example | Purpose | Writes/orders? |
|---|---|---|
| `account_details.py` | Login, profile, funds, positions, holdings, orders | Read-only |
| `market_quotes.py` | Instrument lookup, LTP/OHLC, historical and intraday candles | Read-only |
| `option_chain.py` | Option discovery and option-chain quotes | Read-only |
| `verify_endpoints.py` | Full live REST + WebSocket smoke test | Read-only; logs out |
| `place_order.py` | Shows the order payload and placement API | **Do not run without review** |

The examples intentionally read credentials from `.env` through `MStockConfig`; they do not contain credentials. `place_order.py` is included as a developer reference only and must not be used against a live account without explicit safeguards.

For a complete import guide and coverage of every public `MStockClient` method, see [`../GUIDE.md`](../GUIDE.md).
