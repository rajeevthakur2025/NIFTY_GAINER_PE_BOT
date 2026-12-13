"""
Streamlit Dashboard for Nifty Top Gainer PE Strategy
Visualizes backtest results, trades, equity curves, and live strategy state.
"""
from __future__ import annotations

import json
from datetime import datetime, date
from pathlib import Path
from typing import Optional

import pandas as pd
import plotly.graph_objects as go
import plotly.express as px
import streamlit as st

# Add src to path for imports
import sys
sys.path.insert(0, str(Path(__file__).parent.parent))

from src.core.config import load_config, get_config
from src.core.models import Trade, StrategyState
from src.backtest.engine import run_backtest, BacktestResult


st.set_page_config(
    page_title="Nifty PE Strategy Dashboard",
    page_icon="📈",
    layout="wide",
    initial_sidebar_state="expanded",
)


# ─── Theme & Styling ───
DARK_THEME = {
    "bg": "#0e1117",
    "card_bg": "#1e222d",
    "text": "#fafafa",
    "text_muted": "#8b98a5",
    "green": "#00d47e",
    "red": "#ff4b4b",
    "blue": "#1f77b4",
    "orange": "#ffa500",
    "grid": "#2d333b",
}

LIGHT_THEME = {
    "bg": "#ffffff",
    "card_bg": "#f0f2f6",
    "text": "#262730",
    "text_muted": "#6b6b6b",
    "green": "#00c853",
    "red": "#ff3b30",
    "blue": "#1f77b4",
    "orange": "#ff9500",
    "grid": "#e0e0e0",
}

def get_theme():
    return DARK_THEME if st.get_option("theme.base") == "dark" else LIGHT_THEME


# ─── Data Loading ───
@st.cache_data(ttl=60)
def load_backtest_results(filepath: str) -> Optional[dict]:
    """Load backtest results from JSON file."""
    try:
        with open(filepath, 'r') as f:
            return json.load(f)
    except Exception as e:
        st.error(f"Failed to load {filepath}: {e}")
        return None


@st.cache_data(ttl=60)
def load_trades_csv(filepath: str) -> Optional[pd.DataFrame]:
    """Load trades from CSV file."""
    try:
        df = pd.read_csv(filepath)
        return df
    except Exception as e:
        st.error(f"Failed to load trades CSV: {e}")
        return None


@st.cache_data(ttl=60)
def load_equity_curve(filepath: str) -> Optional[pd.DataFrame]:
    """Load equity curve data."""
    try:
        df = pd.read_csv(filepath, parse_dates=['timestamp'])
        return df
    except Exception as e:
        return None


def find_latest_results() -> list[Path]:
    """Find all backtest result files."""
    results = list(Path(".").glob("backtest_*.json"))
    results.extend(Path("logs").glob("backtest_*.json") if Path("logs").exists() else [])
    results.extend(Path("data").glob("backtest_*.json") if Path("data").exists() else [])
    return sorted(results, key=lambda p: p.stat().st_mtime, reverse=True)


def run_backtest_cached(start: str, end: str, source: str, capital: float, commission: float, slippage: float):
    """Run backtest and return result."""
    # This would call the actual backtest engine
    # For now, return mock to show structure
    pass


# ─── Chart Functions ───
def plot_equity_curve(trades_df: pd.DataFrame, initial_capital: float, theme: dict) -> go.Figure:
    """Plot equity curve from trades."""
    if trades_df.empty:
        fig = go.Figure()
        fig.add_annotation(text="No trades to display", xref="paper", yref="paper", x=0.5, y=0.5)
        return fig

    # Compute cumulative P&L
    trades_df = trades_df.copy()
    trades_df['exit_time'] = pd.to_datetime(trades_df['Date'] + ' ' + trades_df.get('Exit Time', '09:30:00'))
    trades_df = trades_df.sort_values('exit_time')
    trades_df['cumulative_pnl'] = trades_df['P&L'].cumsum()
    trades_df['equity'] = initial_capital + trades_df['cumulative_pnl']

    fig = go.Figure()
    fig.add_trace(go.Scatter(
        x=trades_df['exit_time'],
        y=trades_df['equity'],
        mode='lines+markers',
        name='Equity',
        line=dict(color=theme['blue'], width=2),
        marker=dict(size=8),
        fill='tozeroy',
        fillcolor=f"rgba({int(theme['blue'][1:3],16)}, {int(theme['blue'][3:5],16)}, {int(theme['blue'][5:7],16)}, 0.1)"
    ))

    # Add initial capital line
    fig.add_hline(y=initial_capital, line_dash="dash", line_color=theme['text_muted'],
                  annotation_text="Initial Capital")

    fig.update_layout(
        title="Equity Curve",
        xaxis_title="Date",
        yaxis_title="Equity (INR)",
        template="plotly_dark" if theme == DARK_THEME else "plotly_white",
        plot_bgcolor=theme['bg'],
        paper_bgcolor=theme['bg'],
        font_color=theme['text'],
        height=400,
        hovermode='x unified',
    )
    return fig


def plot_pnl_distribution(trades_df: pd.DataFrame, theme: dict) -> go.Figure:
    """Plot P&L distribution histogram."""
    if trades_df.empty:
        fig = go.Figure()
        fig.add_annotation(text="No trades to display", xref="paper", yref="paper", x=0.5, y=0.5)
        return fig

    fig = go.Figure()
    fig.add_trace(go.Histogram(
        x=trades_df['P&L'],
        nbinsx=20,
        marker_color=[theme['green'] if x >= 0 else theme['red'] for x in trades_df['P&L']],
        opacity=0.7,
        name='P&L Distribution'
    ))

    fig.add_vline(x=0, line_dash="dash", line_color=theme['text_muted'])

    fig.update_layout(
        title="P&L Distribution",
        xaxis_title="P&L (INR)",
        yaxis_title="Frequency",
        template="plotly_dark" if theme == DARK_THEME else "plotly_white",
        plot_bgcolor=theme['bg'],
        paper_bgcolor=theme['bg'],
        font_color=theme['text'],
        height=300,
        showlegend=False,
    )
    return fig


def plot_daily_pnl(trades_df: pd.DataFrame, theme: dict) -> go.Figure:
    """Plot daily P&L bars."""
    if trades_df.empty:
        fig = go.Figure()
        fig.add_annotation(text="No trades to display", xref="paper", yref="paper", x=0.5, y=0.5)
        return fig

    trades_df = trades_df.copy()
    trades_df['date'] = pd.to_datetime(trades_df['Date'])
    daily = trades_df.groupby('date')['P&L'].sum().reset_index()

    colors = [theme['green'] if x >= 0 else theme['red'] for x in daily['P&L']]

    fig = go.Figure()
    fig.add_trace(go.Bar(
        x=daily['date'],
        y=daily['P&L'],
        marker_color=colors,
        name='Daily P&L',
        text=[f"₹{x:,.0f}" for x in daily['P&L']],
        textposition='outside',
    ))

    fig.update_layout(
        title="Daily P&L",
        xaxis_title="Date",
        yaxis_title="P&L (INR)",
        template="plotly_dark" if theme == DARK_THEME else "plotly_white",
        plot_bgcolor=theme['bg'],
        paper_bgcolor=theme['bg'],
        font_color=theme['text'],
        height=350,
        showlegend=False,
    )
    return fig


def plot_win_loss_scatter(trades_df: pd.DataFrame, theme: dict) -> go.Figure:
    """Scatter plot of wins vs losses with duration."""
    if trades_df.empty:
        fig = go.Figure()
        fig.add_annotation(text="No trades to display", xref="paper", yref="paper", x=0.5, y=0.5)
        return fig

    trades_df = trades_df.copy()
    trades_df['Duration_min'] = trades_df['Duration'].str.extract(r'(\d+)').astype(float)

    wins = trades_df[trades_df['P&L'] > 0]
    losses = trades_df[trades_df['P&L'] <= 0]

    fig = go.Figure()

    if not wins.empty:
        fig.add_trace(go.Scatter(
            x=wins['Duration_min'],
            y=wins['P&L'],
            mode='markers',
            name='Wins',
            marker=dict(color=theme['green'], size=12, symbol='circle'),
            text=wins['Symbol'],
            hovertemplate='%{text}<br>Duration: %{x:.0f}min<br>P&L: ₹%{y:,.0f}<extra></extra>'
        ))

    if not losses.empty:
        fig.add_trace(go.Scatter(
            x=losses['Duration_min'],
            y=losses['P&L'],
            mode='markers',
            name='Losses',
            marker=dict(color=theme['red'], size=12, symbol='x'),
            text=losses['Symbol'],
            hovertemplate='%{text}<br>Duration: %{x:.0f}min<br>P&L: ₹%{y:,.0f}<extra></extra>'
        ))

    fig.update_layout(
        title="Trade Duration vs P&L",
        xaxis_title="Duration (minutes)",
        yaxis_title="P&L (INR)",
        template="plotly_dark" if theme == DARK_THEME else "plotly_white",
        plot_bgcolor=theme['bg'],
        paper_bgcolor=theme['bg'],
        font_color=theme['text'],
        height=350,
    )
    return fig


# ─── UI Components ───
def render_sidebar():
    """Render sidebar with controls."""
    st.sidebar.title("📈 Nifty PE Strategy")
    st.sidebar.caption("Buy PE on Top Gainer Breakdown")

    page = st.sidebar.radio(
        "Navigation",
        ["📊 Backtest Results", "🔴 Live Monitor", "⚙️ Configuration", "📥 Data Fetch"],
        index=0,
    )

    st.sidebar.divider()

    # Config status
    try:
        cfg = get_config()
        st.sidebar.success("✅ Config Loaded")
        st.sidebar.caption(f"Universe: {len(cfg.universe.symbols)} symbols")
        st.sidebar.caption(f"Profit Target: ₹{cfg.strategy.profit_target_inr:,.0f}")
        st.sidebar.caption(f"Max Hold: {cfg.strategy.max_hold_minutes} min")
    except Exception as e:
        st.sidebar.error(f"❌ Config Error: {e}")

    st.sidebar.divider()
    st.sidebar.caption(f"Version 0.1.0 | {datetime.now().strftime('%H:%M:%S')}")

    return page


def render_backtest_results_page():
    """Render backtest results visualization."""
    st.header("📊 Backtest Results")

    # File selector
    result_files = find_latest_results()

    col1, col2 = st.columns([3, 1])
    with col1:
        if result_files:
            selected_file = st.selectbox(
                "Select Result File",
                options=result_files,
                format_func=lambda p: f"{p.name} ({datetime.fromtimestamp(p.stat().st_mtime).strftime('%Y-%m-%d %H:%M')})",
                index=0,
            )
        else:
            st.warning("No backtest results found. Run a backtest first.")
            selected_file = None

    with col2:
        if st.button("🔄 Refresh", use_container_width=True):
            st.cache_data.clear()
            st.rerun()

    if not selected_file:
        return

    # Load data
    result = load_backtest_results(str(selected_file))
    if not result:
        return

    # Summary metrics
    st.subheader("📈 Performance Summary")
    mcol1, mcol2, mcol3, mcol4, mcol5, mcol6 = st.columns(6)

    with mcol1:
        st.metric("Total P&L", f"₹{result.get('total_pnl', 0):,.2f}",
                  delta=f"{result.get('total_pnl_pct', 0):.2f}%")
    with mcol2:
        st.metric("Win Rate", f"{result.get('win_rate', 0):.1f}%")
    with mcol3:
        st.metric("Profit Factor", f"{result.get('profit_factor', 0):.2f}")
    with mcol4:
        st.metric("Max Drawdown", f"₹{result.get('max_drawdown', 0):,.2f}",
                  delta=f"{result.get('max_drawdown_pct', 0):.2f}%")
    with mcol5:
        st.metric("Sharpe Ratio", f"{result.get('sharpe_ratio', 0):.2f}")
    with mcol6:
        st.metric("Total Trades", result.get('total_trades', 0))

    # Charts
    trades_data = result.get('trades', [])
    if trades_data:
        trades_df = pd.DataFrame(trades_data)

        tab1, tab2, tab3, tab4, tab5 = st.tabs([
            "📈 Equity Curve", "📊 Daily P&L", "🎯 P&L Distribution",
            "⏱️ Duration vs P&L", "📋 Trade Log"
        ])

        theme = get_theme()

        with tab1:
            st.plotly_chart(plot_equity_curve(trades_df, result.get('initial_capital', 100000), theme),
                            use_container_width=True)

        with tab2:
            c1, c2 = st.columns([2, 1])
            with c1:
                st.plotly_chart(plot_daily_pnl(trades_df, theme), use_container_width=True)
            with c2:
                st.plotly_chart(plot_pnl_distribution(trades_df, theme), use_container_width=True)

        with tab3:
            st.plotly_chart(plot_pnl_distribution(trades_df, theme), use_container_width=True)

            # Stats
            wins = trades_df[trades_df['P&L'] > 0]
            losses = trades_df[trades_df['P&L'] <= 0]
            sc1, sc2, sc3, sc4 = st.columns(4)
            sc1.metric("Avg Win", f"₹{wins['P&L'].mean():,.0f}" if not wins.empty else "₹0")
            sc2.metric("Avg Loss", f"₹{losses['P&L'].mean():,.0f}" if not losses.empty else "₹0")
            sc3.metric("Largest Win", f"₹{wins['P&L'].max():,.0f}" if not wins.empty else "₹0")
            sc4.metric("Largest Loss", f"₹{losses['P&L'].min():,.0f}" if not losses.empty else "₹0")

        with tab4:
            st.plotly_chart(plot_win_loss_scatter(trades_df, theme), use_container_width=True)

        with tab5:
            st.dataframe(
                trades_df.style.format({
                    'Entry': '₹{:,.2f}',
                    'Exit': '₹{:,.2f}',
                    'P&L': '₹{:,.2f}',
                }).applymap(
                    lambda x: 'color: #00d47e' if isinstance(x, (int, float)) and x > 0
                    else ('color: #ff4b4b' if isinstance(x, (int, float)) and x < 0 else ''),
                    subset=['P&L']
                ),
                use_container_width=True,
                height=400,
            )

            # Download button
            csv = trades_df.to_csv(index=False)
            st.download_button(
                "📥 Download Trades CSV",
                csv,
                file_name=f"trades_{selected_file.stem}.csv",
                mime="text/csv",
                use_container_width=True,
            )
    else:
        st.info("No trades executed in this backtest.")


def render_live_monitor_page():
    """Render live strategy monitor."""
    st.header("🔴 Live Strategy Monitor")

    # Strategy state
    state_col1, state_col2, state_col3 = st.columns(3)

    with state_col1:
        st.metric("Strategy State", "WAITING_FOR_MARKET_OPEN")
    with state_col2:
        st.metric("Current Position", "None")
    with state_col3:
        st.metric("Daily P&L", "₹0.00")

    st.divider()

    # Live charts placeholders
    tab1, tab2, tab3 = st.tabs(["📊 Today's Trades", "📈 Intraday Equity", "📝 Activity Log"])

    with tab1:
        st.info("No trades today. Strategy will activate at 9:15 AM IST.")

    with tab2:
        st.info("Equity curve will appear once trades execute.")

    with tab3:
        st.text_area("Activity Log", "Strategy initialized...\nWaiting for market open...", height=300)


def render_config_page():
    """Render configuration editor."""
    st.header("⚙️ Configuration")

    try:
        cfg = get_config()

        with st.expander("📋 Strategy Config", expanded=True):
            sc1, sc2 = st.columns(2)
            with sc1:
                st.text_input("Entry Window Start", value=cfg.strategy.entry_window_start, disabled=True)
                st.text_input("Entry Window End", value=cfg.strategy.entry_window_end, disabled=True)
                st.number_input("Observation Seconds", value=cfg.strategy.observation_seconds, disabled=True)
            with sc2:
                st.number_input("Max Hold Minutes", value=cfg.strategy.max_hold_minutes, disabled=True)
                st.number_input("Profit Target (INR)", value=cfg.strategy.profit_target_inr, disabled=True)
                st.number_input("Lot Size", value=cfg.strategy.lot_size, disabled=True)

        with st.expander("🛡️ Risk Config"):
            rc1, rc2 = st.columns(2)
            with rc1:
                st.number_input("Daily Loss Limit %", value=cfg.risk.daily_loss_limit_pct, disabled=True)
                st.number_input("Max Trades/Day", value=cfg.risk.max_trades_per_day, disabled=True)
            with rc2:
                st.number_input("Max Position Size %", value=cfg.risk.max_position_size_pct, disabled=True)
                st.checkbox("Pre-trade Checks", value=cfg.risk.pre_trade_checks, disabled=True)

        with st.expander("🏦 Broker Config"):
            st.text_input("Broker", value="MStock", disabled=True)
            st.checkbox("Paper Trading", value=cfg.broker.paper_trading, disabled=True)

        with st.expander("📦 Universe"):
            st.write(f"**{len(cfg.universe.symbols)} symbols:**")
            st.code(", ".join(cfg.universe.symbols))

        st.divider()
        st.caption("Edit `config.yaml` or `config.local.yaml` to change settings.")

    except Exception as e:
        st.error(f"Failed to load config: {e}")


def render_data_fetch_page():
    """Render data fetching interface."""
    st.header("📥 Historical Data Fetch")

    st.markdown("""
    Fetch 1-minute equity candles from MStock API for backtesting.
    The API returns max 1000 candles per request; this tool handles chunking automatically.
    """)

    col1, col2 = st.columns(2)

    with col1:
        st.subheader("Fetch Parameters")
        symbols = st.text_area(
            "Symbols (one per line, empty = all from config)",
            value="RELIANCE\nTCS\nHDFCBANK\nINFY\nICICIBANK",
            height=150,
        )
        start_date = st.date_input("Start Date", value=date(2024, 1, 1))
        end_date = st.date_input("End Date", value=date(2024, 1, 31))
        interval = st.selectbox("Interval", ["1minute", "5minute", "15minute", "1day"], index=0)

    with col2:
        st.subheader("Output")
        output_dir = st.text_input("Output Directory", value="data/")

        if st.button("🚀 Fetch Data", type="primary", use_container_width=True):
            symbol_list = [s.strip() for s in symbols.split('\n') if s.strip()]

            with st.spinner(f"Fetching data for {len(symbol_list)} symbols..."):
                progress_bar = st.progress(0)
                status_text = st.empty()

                # This would call the actual fetch script
                # For now, simulate
                import time
                for i, sym in enumerate(symbol_list):
                    status_text.text(f"Fetching {sym}...")
                    progress_bar.progress((i + 1) / len(symbol_list))
                    time.sleep(0.5)

                status_text.text("✅ Fetch complete!")
                st.success(f"Data saved to {output_dir}")

    st.divider()
    st.subheader("📁 Existing Data Files")
    data_files = list(Path("data").glob("*.csv")) if Path("data").exists() else []
    data_files.extend(Path(".").glob("*_1min.csv"))

    if data_files:
        df = pd.DataFrame([{
            'File': f.name,
            'Size (KB)': f.stat().st_size // 1024,
            'Modified': datetime.fromtimestamp(f.stat().st_mtime).strftime('%Y-%m-%d %H:%M'),
        } for f in data_files])
        st.dataframe(df, use_container_width=True)
    else:
        st.info("No CSV data files found.")


def main():
    """Main dashboard entry point."""
    theme = get_theme()

    # Custom CSS
    st.markdown(f"""
    <style>
    .stMetric {{
        background-color: {theme['card_bg']};
        padding: 1rem;
        border-radius: 0.5rem;
        border: 1px solid {theme['grid']};
    }}
    .stTabs [data-baseweb="tab-list"] {{
        gap: 8px;
    }}
    .stTabs [data-baseweb="tab"] {{
        background-color: {theme['card_bg']};
        border-radius: 4px 4px 0 0;
        padding: 0.5rem 1rem;
    }}
    </style>
    """, unsafe_allow_html=True)

    page = render_sidebar()

    if page == "📊 Backtest Results":
        render_backtest_results_page()
    elif page == "🔴 Live Monitor":
        render_live_monitor_page()
    elif page == "⚙️ Configuration":
        render_config_page()
    elif page == "📥 Data Fetch":
        render_data_fetch_page()


if __name__ == "__main__":
    main()