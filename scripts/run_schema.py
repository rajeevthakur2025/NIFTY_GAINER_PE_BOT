#!/usr/bin/env python3
"""
Run Oracle schema SQL files directly via python-oracledb.
No sqlplus required. Uses the same driver as the app.
Reads config from .env file (same as app).
"""
import sys
import os
import argparse
from pathlib import Path

# Load .env file
def load_env():
    env_path = Path(__file__).parent.parent / '.env'
    if env_path.exists():
        for line in env_path.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                os.environ.setdefault(k.strip(), v.strip())

load_env()

import oracledb


def run_sql_file(connection, filepath):
    """Execute a SQL file, splitting on semicolons."""
    with open(filepath, 'r') as f:
        content = f.read()

    statements = []
    current = []
    for line in content.split('\n'):
        current.append(line)
        if line.strip().endswith(';') and not line.strip().startswith('--'):
            statements.append('\n'.join(current))
            current = []
    if current:
        statements.append('\n'.join(current))

    cursor = connection.cursor()
    for i, stmt in enumerate(statements, 1):
        stmt = stmt.strip()
        if not stmt or stmt.startswith('--') or stmt.startswith('/*'):
            continue
        try:
            print(f"  [{i}/{len(statements)}] Executing...")
            cursor.execute(stmt)
        except oracledb.DatabaseError as e:
            error, = e.args
            print(f"  ERROR (stmt {i}): {error.message}")
            print(f"  Statement: {stmt[:200]}...")
            raise
    connection.commit()
    cursor.close()
    print(f"  ??? Completed {filepath}")


def get_conn_params(mode='normal'):
    """Build connection params from environment."""
    user = os.getenv('ORACLE_DB_USER')
    password = os.getenv('ORACLE_DB_PASSWORD')
    dsn = os.getenv('ORACLE_DB_DSN') or os.getenv('ORACLE_CONNECT_STRING')
    wallet_dir = os.getenv('ORACLE_WALLET_DIR')
    wallet_password = os.getenv('ORACLE_WALLET_PASSWORD')
    thick_mode = os.getenv('ORACLE_THICK_MODE', 'false').lower() == 'true'

    if not user or not password or not dsn:
        raise ValueError("Missing required env vars: ORACLE_DB_USER, ORACLE_DB_PASSWORD, ORACLE_DB_DSN")

    params = {'user': user, 'password': password, 'dsn': dsn}

    if mode == 'sysdba':
        params['mode'] = oracledb.SYSDBA
        if user.lower() not in ('sys', 'system'):
            print(f"[!] Warning: SYSDBA mode usually requires SYS/SYSTEM user, got {user}")

    # Autonomous Database (ATP/ADW) uses wallet-based auth (mTLS)
    # Connect as ADMIN or created user with wallet, no SYSDBA needed
    if wallet_dir:
        params['config_dir'] = wallet_dir
        params['wallet_location'] = wallet_dir
        params['wallet_password'] = wallet_password
        if mode == 'autonomous':
            # Force wallet auth for autonomous
            pass

    if thick_mode:
        oracledb.init_oracle_client()

    return params


def main():
    parser = argparse.ArgumentParser(description='Run Oracle schema files using .env config')
    parser.add_argument('--user', help='DB username (default: ORACLE_DB_USER from .env)')
    parser.add_argument('--password', help='DB password (default: ORACLE_DB_PASSWORD from .env)')
    parser.add_argument('--dsn', help='Connection string (default: ORACLE_DB_DSN from .env)')
    parser.add_argument('--mode', choices=['sysdba', 'normal', 'autonomous'], default='normal',
                        help='Connection mode: normal (default), sysdba (on-prem), autonomous (ATP/ADW with wallet)')
    parser.add_argument('--wallet-dir', help='Oracle wallet directory (default: ORACLE_WALLET_DIR)')
    parser.add_argument('--wallet-password', help='Wallet password (default: ORACLE_WALLET_PASSWORD)')
    parser.add_argument('--files', nargs='+', default=[
        'src/db/marketDataSchema.sql'
    ], help='SQL files to run in order (default: marketDataSchema.sql only)')
    parser.add_argument('--skip', nargs='+', help='Files to skip')
    parser.add_argument('--thick', action='store_true', help='Use thick mode (requires Oracle Client)')

    args = parser.parse_args()

    # Override env with CLI args if provided
    if args.user:
        os.environ['ORACLE_DB_USER'] = args.user
    if args.password:
        os.environ['ORACLE_DB_PASSWORD'] = args.password
    if args.dsn:
        os.environ['ORACLE_DB_DSN'] = args.dsn
    if args.wallet_dir:
        os.environ['ORACLE_WALLET_DIR'] = args.wallet_dir
    if args.wallet_password:
        os.environ['ORACLE_WALLET_PASSWORD'] = args.wallet_password
    if args.thick:
        os.environ['ORACLE_THICK_MODE'] = 'true'

    try:
        conn_params = get_conn_params(args.mode)
    except ValueError as e:
        print(f"??? Config error: {e}")
        print("  Set in .env or pass via CLI flags")
        sys.exit(1)

    print(f"Connecting to {conn_params['dsn']} as {conn_params['user']} ({args.mode})...")
    try:
        connection = oracledb.connect(**conn_params)
        print("??? Connected")
    except oracledb.DatabaseError as e:
        error, = e.args
        print(f"[X] Connection failed: {error.message}")
        sys.exit(1)

    for filepath in args.files:
        if args.skip and filepath in args.skip:
            print(f"??? Skipping {filepath}")
            continue
        if not os.path.exists(filepath):
            print(f"??? File not found: {filepath}")
            continue
        print(f"\n??? Running {filepath}")
        run_sql_file(connection, filepath)

    connection.close()
    print("\n??? All done!")


if __name__ == '__main__':
    main()