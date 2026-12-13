"""
Main entry point for the Nifty Top Gainer PE Strategy.
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from typing import Optional

import click
from loguru import logger
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

# Add project root to path
sys.path.insert(0, str(Path(__file__).parent.parent))

from src.core import (
    load_config,
    get_config,
    get_strategy_config,
    get_risk_config,
    get_broker_config,
    get_universe,
    StrategyState,
)
from core.exceptions import StrategyError, ConfigurationError


console = Console()


def setup_logging(config_path: str = "config") -> None:
    """Configure logging based on config."""
    try:
        cfg = load_config(config_path)
        log_cfg = cfg.logging

        # Remove default handler
        logger.remove()

        # Console handler
        if log_cfg.console:
            logger.add(
                sys.stderr,
                level=log_cfg.level,
                format="<green>{time:YYYY-MM-DD HH:mm:ss}</green> | <level>{level: <8}</level> | <cyan>{name}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - <level>{message}</level>",
                colorize=True,
            )

        # File handler
        log_file = Path(log_cfg.file)
        log_file.parent.mkdir(parents=True, exist_ok=True)
        logger.add(
            log_file,
            level=log_cfg.level,
            format="{time:YYYY-MM-DD HH:mm:ss} | {level: <8} | {name}:{function}:{line} - {message}",
            rotation=f"{log_cfg.max_size_mb} MB",
            retention=f"{log_cfg.backup_count} days",
            compression="zip",
        )

    except Exception as e:
        # Fallback logging
        logger.remove()
        logger.add(sys.stderr, level="INFO")
        logger.warning(f"Could not load logging config: {e}")


def print_banner() -> None:
    """Print startup banner."""
    banner = Panel.fit(
        "[bold cyan]Nifty Top Gainer PE Strategy[/bold cyan]\n"
        "[dim]Buy PE on First Candle Break Below Open[/dim]\n\n"
        f"Version: 0.1.0\n"
        f"Strategy: Intraday Options (9:15-9:30 IST)",
        border_style="cyan",
        padding=(1, 2),
    )
    console.print(banner)


def print_config_summary() -> None:
    """Print configuration summary."""
    try:
        cfg = get_config()
        strat = cfg.strategy
        risk = cfg.risk
        broker = cfg.broker

        table = Table(title="Configuration Summary", show_header=True, header_style="bold magenta")
        table.add_column("Parameter", style="cyan")
        table.add_column("Value", style="white")

        table.add_row("Strategy", strat.name)
        table.add_row("Universe", strat.universe)
        table.add_row("Market Open", strat.market_open)
        table.add_row("Observation Period", f"{strat.observation_seconds}s")
        table.add_row("Entry Window End", strat.entry_window_end)
        table.add_row("Max Hold", f"{strat.max_hold_minutes} min")
        table.add_row("Capital", f"INR {risk.capital:,.0f}")
        table.add_row("Risk/Trade", f"{risk.risk_per_trade_pct}%")
        table.add_row("Max Daily Loss", f"INR {risk.max_daily_loss:,.0f}")
        table.add_row("Broker", broker.name)
        table.add_row("Paper Trading", "[green]Yes[/green]" if broker.paper_trading else "[red]No (LIVE)[/red]")

        console.print(table)
    except Exception as e:
        logger.error(f"Failed to print config: {e}")


@click.group()
@click.option("--config-dir", default="config", help="Configuration directory")
@click.pass_context
def cli(ctx: click.Context, config_dir: str) -> None:
    """Nifty Top Gainer PE Strategy CLI."""
    ctx.ensure_object(dict)
    ctx.obj["config_dir"] = config_dir
    setup_logging(config_dir)


@cli.command()
@click.pass_context
def validate(ctx: click.Context) -> None:
    """Validate configuration."""
    try:
        cfg = load_config(ctx.obj["config_dir"])
        console.print("[green][OK] Configuration is valid[/green]")
        print_config_summary()
    except ConfigurationError as e:
        console.print(f"[red][ERROR] Configuration error: {e}[/red]")
        sys.exit(1)
    except Exception as e:
        console.print(f"[red][ERROR] Unexpected error: {e}[/red]")
        sys.exit(1)


@cli.command()
@click.pass_context
def universe(ctx: click.Context) -> None:
    """Show Nifty 50 universe."""
    symbols = get_universe()
    table = Table(title=f"Nifty 50 Universe ({len(symbols)} symbols)", show_header=True)
    table.add_column("#", style="dim", width=4)
    table.add_column("Symbol", style="cyan")

    for i, sym in enumerate(symbols, 1):
        table.add_row(str(i), sym)

    console.print(table)


@cli.command()
@click.option("--paper", is_flag=True, default=False, help="Run in paper trading mode (overrides config)")
@click.pass_context
def run(ctx: click.Context, paper: bool) -> None:
    """Run the strategy (live/paper trading)."""
    print_banner()
    print_config_summary()

    broker_cfg = get_broker_config()
    if paper:
        broker_cfg.paper_trading = True
    if not broker_cfg.paper_trading:
        console.print("[bold red][WARNING] LIVE TRADING MODE - REAL MONEY AT RISK[/bold red]")
        if not click.confirm("Continue with LIVE trading?"):
            console.print("Aborted.")
            return

    console.print("\n[bold green]Starting strategy...[/bold green]")

    import asyncio
    from runner import run_strategy

    config_dir = ctx.obj["config_dir"]
    asyncio.run(run_strategy(config_dir))


@cli.command()
@click.option("--start", default="2024-01-01", help="Start date (YYYY-MM-DD)")
@click.option("--end", default="2024-12-31", help="End date (YYYY-MM-DD)")
@click.option("--capital", default=100000, help="Initial capital")
@click.option("--source", default="MOCK", help="Data source: MOCK, CSV, YAHOO, MSTOCK")
@click.option("--commission", default=20, help="Commission per order")
@click.option("--slippage", default=0.05, help="Slippage percentage")
@click.option("--save-json", default=None, help="Save results to JSON file")
@click.pass_context
def backtest(ctx: click.Context, start: str, end: str, capital: int, source: str, commission: int, slippage: float, save_json: str = None) -> None:
    """Run backtest on historical data."""
    print_banner()
    console.print(f"[cyan]Backtest Period:[/cyan] {start} to {end}")
    console.print(f"[cyan]Initial Capital:[/cyan] INR {capital:,.0f}")
    console.print(f"[cyan]Data Source:[/cyan] {source}")
    console.print()

    import asyncio
    from backtest.engine import run_backtest

    asyncio.run(run_backtest(
        start_date=start,
        end_date=end,
        initial_capital=capital,
        data_source=source,
        commission=commission,
        slippage_pct=slippage,
        save_json=save_json,
    ))


@cli.command()
@click.pass_context
def dashboard(ctx: click.Context) -> None:
    """Launch Streamlit web dashboard."""
    import subprocess
    import sys
    from pathlib import Path

    dashboard_path = Path(__file__).parent / "ui" / "dashboard.py"
    console.print(f"[cyan]Launching dashboard at {dashboard_path}[/cyan]")
    subprocess.run([sys.executable, "-m", "streamlit", "run", str(dashboard_path)])


@cli.command()
@click.pass_context
def test_broker(ctx: click.Context) -> None:
    """Test broker connection."""
    console.print("[cyan]Testing broker connection...[/cyan]")

    import asyncio
    from broker import create_mstock_broker

    async def test():
        broker = create_mstock_broker(paper_trading=True)
        await broker.connect()

        console.print(f"[green]Broker connected: {broker.is_connected}[/green]")

        # Test paper order
        from src.core import OrderSide, OrderType, ProductType
        order = await broker._paper_place_order(
            symbol='TEST24JAN2500PE',
            exchange='NFO',
            side=OrderSide.BUY,
            quantity=1,
            order_type=OrderType.LIMIT,
            price=150.0,
            trigger_price=0.0,
            product=ProductType.MIS
        )
        console.print(f"[green]Paper order placed: {order.id} - {order.status}[/green]")

        # Fill order
        trade = broker.paper_fill_order(order.id, 152.0)
        if trade:
            console.print(f"[green]Order filled: {trade.id} @ {trade.entry_price}[/green]")

        # Close position
        close_trade = broker.paper_close_position('TEST24JAN2500PE', 155.0)
        if close_trade:
            console.print(f"[green]Position closed: {close_trade.id} - P&L: {close_trade.pnl:.2f}[/green]")

        await broker.disconnect()
        console.print("[green]Broker test completed successfully[/green]")

    asyncio.run(test())


def main() -> None:
    """Main entry point."""
    try:
        cli(obj={})
    except KeyboardInterrupt:
        console.print("\n[yellow]Interrupted by user[/yellow]")
        sys.exit(0)
    except StrategyError as e:
        logger.error(f"Strategy error: {e}")
        console.print(f"[red]Error: {e}[/red]")
        sys.exit(1)
    except Exception as e:
        logger.exception("Unexpected error")
        console.print(f"[red]Unexpected error: {e}[/red]")
        sys.exit(1)


if __name__ == "__main__":
    main()


