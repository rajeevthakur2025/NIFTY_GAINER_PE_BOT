#!/usr/bin/env python3
"""
Create database user for Oracle Autonomous Database.
Connects as ADMIN (via wallet), creates user, grants privileges.
Run this ONCE before running marketDataSchema.sql
"""
import sys
import os
from pathlib import Path

# Load .env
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
import argparse


def get_admin_conn():
    """Connect as ADMIN using wallet."""
    user = os.getenv('ORACLE_DB_USER', 'ADMIN')
    password = os.getenv('ORACLE_DB_PASSWORD')
    dsn = os.getenv('ORACLE_DB_DSN') or os.getenv('ORACLE_CONNECT_STRING')
    wallet_dir = os.getenv('ORACLE_WALLET_DIR')
    wallet_password = os.getenv('ORACLE_WALLET_PASSWORD')
    thick_mode = os.getenv('ORACLE_THICK_MODE', 'false').lower() == 'true'

    if not password or not dsn:
        raise ValueError("Missing ORACLE_DB_PASSWORD or ORACLE_DB_DSN")

    params = {'user': user, 'password': password, 'dsn': dsn}

    if wallet_dir:
        params['config_dir'] = wallet_dir
        params['wallet_location'] = wallet_dir
        params['wallet_password'] = wallet_password

    if thick_mode:
        oracledb.init_oracle_client()

    print(f"Connecting as {user} (ADMIN)...")
    return oracledb.connect(**params)


def create_user(conn, username, password, tablespace='DATA'):
    """Create user with standard grants."""
    cursor = conn.cursor()
    try:
        # Create user
        print(f"Creating user {username}...")
        cursor.execute(f"""
            CREATE USER {username} IDENTIFIED BY "{password}"
            DEFAULT TABLESPACE {tablespace}
            TEMPORARY TABLESPACE TEMP
            QUOTA UNLIMITED ON {tablespace}
        """)

        # Core grants
        grants = [
            'CREATE SESSION',
            'CREATE TABLE',
            'CREATE VIEW',
            'CREATE MATERIALIZED VIEW',
            'CREATE SEQUENCE',
            'CREATE TRIGGER',
            'CREATE PROCEDURE',
            'CREATE TYPE',
            'CREATE SYNONYM',
            'UNLIMITED TABLESPACE'
        ]
        for g in grants:
            print(f"  GRANT {g} TO {username}")
            cursor.execute(f"GRANT {g} TO {username}")

        # Role for app
        print(f"Creating role nifty_gainer_app_role...")
        cursor.execute("CREATE ROLE nifty_gainer_app_role")
        print(f"  GRANT nifty_gainer_app_role TO {username}")
        cursor.execute(f"GRANT nifty_gainer_app_role TO {username}")

        conn.commit()
        print(f"[OK] User {username} created successfully")
        return True

    except oracledb.DatabaseError as e:
        error, = e.args
        if error.code == 1920:  # user already exists
            print(f"[~] User {username} already exists")
            return True
        print(f"[X] Error: {error.message}")
        conn.rollback()
        raise
    finally:
        cursor.close()


def grant_object_privs(conn, username):
    """Grant object privileges on schema objects (run after schema created)."""
    cursor = conn.cursor()
    objects = [
        'INSTRUMENTS', 'CANDLES', 'TICKS', 'BHAVCOPY',
        'OPTION_CHAIN_SNAPSHOTS', 'OPEN_CONTRACTS',
        'CORPORATE_ACTIONS', 'MARKET_CALENDAR', 'DATA_INGESTION_LOG'
    ]
    mvs = ['MV_DAILY_OHLCV', 'MV_OPTION_IV_SURFACE']

    try:
        for obj in objects:
            print(f"  GRANT SELECT, INSERT, UPDATE, DELETE ON {username}.{obj} TO nifty_gainer_app_role")
            cursor.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {username}.{obj} TO nifty_gainer_app_role")

        for mv in mvs:
            print(f"  GRANT SELECT ON {username}.{mv} TO nifty_gainer_app_role")
            cursor.execute(f"GRANT SELECT ON {username}.{mv} TO nifty_gainer_app_role")

        conn.commit()
        print("[OK] Object privileges granted")
    except oracledb.DatabaseError as e:
        error, = e.args
        print(f"[!] Some grants failed (objects may not exist yet): {error.message}")
        conn.rollback()
    finally:
        cursor.close()


def main():
    parser = argparse.ArgumentParser(description='Create DB user for Autonomous Database')
    parser.add_argument('--username', default='NIFTY_GAINER_PE', help='User to create (default: NIFTY_GAINER_PE)')
    parser.add_argument('--password', help='Password for new user (default: from ORACLE_APP_DB_PASSWORD env)')
    parser.add_argument('--tablespace', default='DATA', help='Default tablespace (default: DATA)')
    parser.add_argument('--grant-objects', action='store_true', help='Grant object privileges (run after schema)')

    args = parser.parse_args()

    app_password = args.password or os.getenv('ORACLE_APP_DB_PASSWORD')
    if not app_password:
        print("[X] Set password via --password or ORACLE_APP_DB_PASSWORD in .env")
        sys.exit(1)

    # Connect as ADMIN
    conn = get_admin_conn()
    print("[OK] Connected as ADMIN")

    try:
        # Create user
        created = create_user(conn, args.username, app_password, args.tablespace)

        if args.grant_objects:
            grant_object_privs(conn, args.username)

    finally:
        conn.close()

    print("\n[+] Done!")
    print(f"Now update .env with:")
    print(f"  ORACLE_DB_USER={args.username}")
    print(f"  ORACLE_DB_PASSWORD={app_password}")
    print(f"Then run: python scripts/run_schema.py --mode autonomous --files src/db/marketDataSchema.sql")


if __name__ == '__main__':
    main()