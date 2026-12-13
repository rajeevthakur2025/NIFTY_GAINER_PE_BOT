# Nifty Top Gainer PE Strategy - User Guide

## Overview
This is an algorithmic trading bot that implements the strategy:
> **Buy PE on Nifty Top Gainer when first 1-min candle breaks below open within first 15 minutes (9:15-9:30 AM IST)**

### Key Parameters
- **Entry Window**: 9:15 - 9:30 AM IST
- **Signal**: First 1-min candle low < open (breakdown)
- **Instrument**: ATM Put Option (PE) of the day's top gainer
- **Max Hold**: 15 minutes (hard stop at 9:30 AM)
- **Profit Target**: INR 2,000
- **Position Size**: 1 lot (configurable)

---

## Quick Start

### 1. Install Dependencies
```bash
pip install -e .
# Or with backtest extras:
pip install -e ".[backtest]"
```

### 2. Configure Environment
Copy the example files and fill in your credentials:
```bash
cp .env.example .env
cp config.local.yaml.example config.local.yaml
```

Edit `.env` with your MStock credentials:
```env
MSTOCK_API_KEY=your_api_key
MSTOCK_USER_ID=your_user_id
MSTOCK_PASSWORD=your_password
MSTOCK_TOTP_SECRET=your_totp_secret
```

### 3. Run Commands
```bash
# Validate configuration
python -m src.main validate

# List available universe symbols
python -m src.main universe

# Run backtest with mock data (no API needed)
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MOCK --capital 100000 --save-json results.json

# Run backtest with MStock historical data (requires API)
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MSTOCK --capital 100000 --save-json results.json

# Launch Streamlit dashboard
python -m src.main dashboard

# Fetch historical data from MStock
python scripts/fetch_mstock_historical.py --symbols RELIANCE TCS --start 2024-01-01 --end 2024-01-31

# Run live/paper trading
python -m src.main run --paper

# Test broker connection
python -m src.main test-broker
```

---

## CLI Commands Reference

| Command | Description | Key Options |
|---------|-------------|-------------|
| `validate` | Validate config.yaml and config.local.yaml | `--config-dir` |
| `universe` | List tradable symbols from config | `--config-dir` |
| `backtest` | Run historical backtest | `--start`, `--end`, `--source`, `--capital`, `--commission`, `--slippage`, `--save-json` |
| `dashboard` | Launch Streamlit web dashboard | None |
| `run` | Run live strategy (paper or real) | `--config-dir`, `--paper` |
| `test-broker` | Test MStock API connection | `--config-dir` |

### Backtest Options
```bash
python -m src.main backtest \
  --start 2024-01-01 \
  --end 2024-12-31 \
  --source MSTOCK \          # MOCK | MSTOCK | CSV | YAHOO
  --capital 100000 \         # Initial capital (INR)
  --commission 20 \          # Per-trade commission (INR)
  --slippage 0.05 \          # Slippage percentage (0.05 = 5%)
  --save-json results.json   # Save results to JSON for dashboard
```

### Dashboard
Launch the Streamlit web dashboard to visualize backtest results:
```bash
python -m src.main dashboard
```

**Dashboard Features:**
- **Equity Curve** - Cumulative P&L over time with initial capital baseline
- **Daily P&L Bars** - Green/red bars showing profit/loss per trading day
- **P&L Distribution** - Histogram of trade outcomes
- **Duration vs P&L Scatter** - Wins (green circles) vs Losses (red X) by holding time
- **Trade Log** - Searchable table with color-coded P&L, CSV download button
- **Configuration View** - Current strategy, risk, broker, and universe settings
- **Data Fetch Interface** - UI to fetch historical data from MStock

---

## Data Sources

### 1. MOCK (Default - No API Required)
Generates synthetic but realistic intraday data for testing.
```bash
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MOCK
```

### 2. MStock (Real Historical Data)
Fetches real 1-minute equity candles from MStock API, then generates synthetic option prices using Black-Scholes.

**Prerequisites:**
- Valid MStock API credentials in `.env`
- API access to historical data endpoint

```bash
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MSTOCK
```

### 3. CSV (Local Files)
Place CSV files in project root or `data/` folder:
```
SYMBOL_YYYY-MM-DD_to_YYYY-MM-DD_1min.csv
```
Example: `RELIANCE_2024-01-01_to_2024-01-31_1min.csv`

CSV format required:
```csv
timestamp,open,high,low,close,volume
2024-01-01 09:15:00+05:30,2500.0,2510.0,2495.0,2505.0,10000
```

```bash
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source CSV
```

### 4. Yahoo Finance (Fallback)
Uses yfinance for daily data (not recommended for 1-min strategy):
```bash
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source YAHOO
```

---

## Fetching Historical Data from MStock

### Using the Fetch Script
```bash
# Fetch for specific symbols and date range
python scripts/fetch_mstock_historical.py \
  --symbols RELIANCE TCS INFY \
  --start 2024-01-01 \
  --end 2024-01-31 \
  --interval 1minute \
  --output data/

# Fetch for all universe symbols (from config)
python scripts/fetch_mstock_historical.py \
  --start 2024-01-01 \
  --end 2024-12-31 \
  --interval 1minute
```

### Script Options
| Option | Description | Default |
|--------|-------------|---------|
| `--symbols` | Space-separated symbol list | All from config |
| `--start` | Start date (YYYY-MM-DD) | Required |
| `--end` | End date (YYYY-MM-DD) | Required |
| `--interval` | Candle interval | `1minute` |
| `--output` | Output directory | `data/` |
| `--config` | Config file path | `config.yaml` |

### How It Works
1. **Authentication**: Uses JWT + TOTP (2-step login)
2. **Token Lookup**: Finds instrument tokens for symbols
3. **Chunked Fetching**: API returns max 1000 candles per request; script automatically chunks by date
4. **Saves CSV**: One file per symbol: `SYMBOL_START_to_END_1min.csv`

### Rate Limits & Limits
- **1000 candles per request** → Script handles chunking automatically
- **Historical data availability**: Typically 6+ months for 1-minute
- **Daily candles**: Longer history available

---

## Configuration

### Main Config (`config.yaml`)
```yaml
strategy:
  entry_window_start: "09:15"
  entry_window_end: "09:30"
  observation_seconds: 30
  max_hold_minutes: 15
  profit_target_inr: 2000
  lot_size: 1
  strike_step: 50  # Nifty=50, BankNifty=100

risk:
  daily_loss_limit_pct: 2.0
  max_trades_per_day: 3
  max_position_size_pct: 10.0
  pre_trade_checks: true

broker:
  paper_trading: true
  mstock:
    base_url: "https://api.mstock.trade"
    timeout: 30

universe:
  symbols:
    - RELIANCE
    - TCS
    - HDFCBANK
    - INFY
    - ICICIBANK
    # ... add more Nifty 50 symbols
```

### Local Overrides (`config.local.yaml`) - Gitignored
```yaml
broker:
  mstock:
    api_key: "your_key"
    user_id: "your_id"
    password: "your_pass"
    totp_secret: "your_totp"
  paper_trading: true

strategy:
  profit_target_inr: 2000
  lot_size: 1
```

---

## Running Live / Paper Trading

### Paper Trading (Safe - Simulated)
```bash
python -m src.main run --paper
```
- Uses MStock API for market data
- Simulates order execution locally
- No real money at risk

### Live Trading (Real Money)
```bash
# Ensure config.local.yaml has paper_trading: false
python -m src.main run
```
⚠️ **WARNING**: Real orders will be placed. Verify thoroughly first.

### Strategy State Machine
```
INITIALIZING → WAITING_FOR_MARKET_OPEN → SCANNING_TOP_GAINER
    → MONITORING_ENTRY → POSITION_OPEN → MONITORING_EXIT
    → COMPLETED (or ERROR)
```

---

## Understanding Backtest Output

### Key Metrics
| Metric | Description |
|--------|-------------|
| **Total P&L** | Net profit/loss in INR |
| **Win Rate** | % of winning trades |
| **Profit Factor** | Gross profit / Gross loss |
| **Max Drawdown** | Largest peak-to-trough decline |
| **Sharpe Ratio** | Risk-adjusted return |
| **Avg Duration** | Average trade holding time |

### Trade Log Columns
- **Date**: Entry date
- **Symbol**: Option symbol (e.g., `NESTLEIND24JAN1850PE`)
- **Side**: BUY (always for this strategy)
- **Qty**: Number of lots
- **Entry/Exit**: Option premium prices
- **P&L**: Profit/loss in INR
- **Duration**: Holding time

---

## Troubleshooting

### Common Issues

| Error | Solution |
|-------|----------|
| `ModuleNotFoundError: No module named 'src.core'` | Run from project root: `python -m src.main ...` |
| `ImportError: cannot import name 'round_to_strike'` | Fixed in latest code - pull updates |
| `AuthenticationError` | Check `.env` credentials, ensure TOTP secret is correct |
| `DataUnavailableError` | Date range may exceed API limits; try smaller chunks |
| `MarketClosedError` | Backtest dates include weekends/holidays; script skips automatically |
| `can't compare offset-naive and offset-aware datetimes` | Fixed in latest code |

### MStock API Issues
1. **Invalid credentials**: Verify API key, user ID, password in `.env`
2. **TOTP failing**: Ensure `MSTOCK_TOTP_SECRET` matches authenticator app
3. **Rate limited**: Add delays between requests (script has built-in retry)
4. **Symbol not found**: Check symbol spelling in config (use NSE format: `RELIANCE`, not `RELIANCE.NS`)

### Missing Data for Dates
1. **Weekends/holidays**: Market closed - no data expected
2. **Before API limit**: MStock 1-min data typically 6+ months back
3. **Symbol delisted**: Remove from universe
4. **Fetch manually**: Use `scripts/fetch_mstock_historical.py` for specific gaps

---

## Project Structure
```
nifty_pe_strategy/
├── config.yaml              # Main configuration
├── config.local.yaml        # Local secrets (gitignored)
├── .env                     # Environment variables
├── pyproject.toml           # Dependencies
├── src/
│   ├── main.py              # CLI entry point
│   ├── runner.py            # Strategy orchestration
│   ├── core/                # Config, models, exceptions, utils
│   ├── strategy/            # Strategy engine (state machine)
│   ├── broker/              # MStock adapter
│   ├── risk/                # Risk management
│   ├── data/                # Data providers (mock, live)
│   ├── backtest/            # Backtest engine & loaders
│   │   ├── synthetic_options.py  # Black-Scholes option pricing
│   │   └── mstock_loader.py      # MStock data integration
│   └── ui/                  # Dashboard (future)
├── scripts/
│   └── fetch_mstock_historical.py  # Historical data fetcher
├── data/                    # CSV data files
└── logs/                    # Strategy logs
```

---

## Development

### Run Tests
```bash
pip install -e ".[dev]"
pytest tests/ -v
```

### Code Quality
```bash
ruff check src/
black src/
mypy src/
```

### Add New Symbols to Universe
Edit `config.yaml`:
```yaml
universe:
  symbols:
    - RELIANCE
    - TCS
    - YOUR_NEW_SYMBOL  # Add here
```

---

## Disclaimer
⚠️ **This is educational/trading software. Use at your own risk.**
- Past performance ≠ future results
- Options trading carries substantial risk
- Test thoroughly in paper mode before live
- No financial advice provided