# Nifty Top Gainer PE Strategy

Algorithmic trading bot that executes a specific options strategy:
**Buy Put (PE) on the Nifty Top Gainer when its first 1-minute candle breaks below the opening price within the first 15 minutes of market open (9:15-9:30 AM IST).**

## Strategy Overview

| Parameter | Value |
|-----------|-------|
| **Market Open** | 9:15 AM IST |
| **Universe** | Nifty 50 constituents |
| **Trigger** | First 1-min candle breaks below open |
| **Action** | BUY PE nearest to spot (ATM) |
| **Entry Window** | 9:15 - 9:30 AM |
| **Exit** | 15 min from entry OR 9:30 AM hard stop |
| **Observation** | Wait 30s for first candle formation |
| **Profit Target** | INR 2,000 |

## Quick Start

### 1. Install Dependencies

```bash
cd nifty_pe_strategy
pip install -e ".[dev]"
# Or with UI extras:
pip install -e ".[ui]"
```

### 2. Configure

```bash
cp .env.example .env
cp config.local.yaml.example config.local.yaml
# Edit .env and config.local.yaml with your credentials
```

Required credentials in `.env`:
- **MStock API**: `MSTOCK_API_KEY`, `MSTOCK_USER_ID`, `MSTOCK_PASSWORD`, `MSTOCK_TOTP_SECRET`
- **Telegram** (optional): `TG_BOT_TOKEN`, `TG_CHAT_ID`

### 3. Validate Config

```bash
python -m src.main validate
```

### 4. Run Commands

```bash
# Validate configuration
python -m src.main validate

# Show Nifty 50 universe
python -m src.main universe

# Run backtest with MOCK data (no API needed)
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MOCK --capital 100000 --save-json results.json

# Run backtest with MStock historical data (requires API)
python -m src.main backtest --start 2024-01-01 --end 2024-01-31 --source MSTOCK --capital 100000 --save-json results.json

# Launch Streamlit dashboard
python -m src.main dashboard

# Fetch historical data from MStock
python scripts/fetch_mstock_historical.py --symbols RELIANCE TCS --start 2024-01-01 --end 2024-01-31

# Test broker connection
python -m src.main test-broker

# Run live/paper trading
python -m src.main run --paper
```

## Data Sources

| Source | Description | API Required |
|--------|-------------|--------------|
| **MOCK** | Synthetic realistic intraday data | No |
| **MSTOCK** | Real 1-min equity candles + synthetic options (Black-Scholes) | Yes |
| **CSV** | Local CSV files in `data/` or project root | No |
| **YAHOO** | Daily data via yfinance (not ideal for 1-min strategy) | No |

## Project Structure

```
nifty_pe_strategy/
├── config.yaml                    # Base configuration
├── config.local.yaml.example      # Local config template (gitignored)
├── config.local.yaml              # Local config with secrets (gitignored)
├── .env.example                   # Environment variables template
├── .env                           # Environment variables (gitignored)
├── USER_GUIDE.md                  # Complete user guide
├── src/
│   ├── main.py                    # CLI entry point
│   ├── runner.py                  # Strategy orchestration
│   ├── core/                      # Config, models, exceptions, utils
│   ├── strategy/                  # Strategy engine (state machine)
│   ├── broker/                    # MStock adapter (JWT + TOTP)
│   ├── risk/                      # Risk management
│   ├── data/                      # Data providers (mock, live)
│   ├── backtest/                  # Backtest engine & loaders
│   │   ├── synthetic_options.py   # Black-Scholes option pricing
│   │   └── mstock_loader.py       # MStock data integration
│   └── ui/                        # Streamlit dashboard
├── scripts/
│   └── fetch_mstock_historical.py # Historical data fetcher
├── data/                          # CSV data files
├── logs/                          # Application logs
├── pyproject.toml                 # Project config
└── README.md
```

## Development Phases

| Phase | Focus | Status |
|-------|-------|--------|
| **1** | Core Engine (Broker, Data, State Machine, Backtest) | ✅ Complete |
| **2** | Live/Paper Trading Engine | 🔄 In Progress |
| **3** | Risk Hardening & Monitoring | ⏳ Pending |
| **4** | Production Deployment | ⏳ Pending |

## Configuration

Key settings in `config.yaml`:

```yaml
strategy:
  entry_window_start: "09:15"
  entry_window_end: "09:30"
  observation_seconds: 30
  max_hold_minutes: 15
  profit_target_inr: 2000
  lot_size: 1
  strike_step: 50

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
    # ... more Nifty 50 symbols
```

## Dashboard

The Streamlit dashboard (`python -m src.main dashboard`) provides:

- **Equity Curve** - Cumulative P&L over time
- **Daily P&L Bars** - Green/red bars per trading day
- **P&L Distribution** - Histogram of trade outcomes
- **Duration vs P&L Scatter** - Wins (green) vs Losses (red) by hold time
- **Trade Log** - Searchable table with color-coded P&L, CSV download

## MStock Historical Data

Fetch real 1-minute candles:

```bash
# Fetch specific symbols
python scripts/fetch_mstock_historical.py --symbols RELIANCE TCS HDFCBANK --start 2024-01-01 --end 2024-01-31

# Fetch all universe symbols from config
python scripts/fetch_mstock_historical.py --start 2024-01-01 --end 2024-12-31
```

- Handles API 1000-candle limit with automatic chunking
- Saves CSV files: `SYMBOL_START_to_END_1min.csv`
- Uses JWT + TOTP authentication (2-step login)

## Safety Features

- **Paper trading by default** - Real trading requires explicit config change
- **Daily loss limit** - Hard stop at configured max loss (2% default)
- **Max trades per day** - Strategy discipline enforced (3 default)
- **Position sizing** - Risk-based lot calculation
- **Pre-trade checks** - Margin, market hours, existing positions
- **Profit target** - Auto-exit at INR 2,000 profit
- **Time-based exit** - Hard stop at 9:30 AM or 15 min max hold

## Requirements

- Python 3.11+
- MStock API account (for live/paper trading and historical data)
- NSE market data access (via broker)

## Disclaimer

> **This is educational software. Trading options involves substantial risk of loss and is not suitable for every investor. Past performance is not indicative of future results. Use at your own risk.**

## License

MIT License - See LICENSE file for details.