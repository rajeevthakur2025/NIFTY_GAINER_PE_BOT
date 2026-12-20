"""Reusable Oracle Cloud Autonomous Database / Lakehouse client for Python scripts.

Reads credentials from `.env` in the repository root (or environment variables):
  ORACLE_DB_USER, ORACLE_DB_PASSWORD, ORACLE_DB_DSN
  Optional: ORACLE_WALLET_DIR, ORACLE_WALLET_PASSWORD, ORACLE_POOL_MIN, ORACLE_POOL_MAX

Install driver:
  pip install oracledb
"""

from __future__ import annotations

import os
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Sequence

import oracledb


def _is_connection_closed_error(exc: Exception) -> bool:
    error_code = getattr(exc, "full_code", None)
    message = str(exc)
    return any(
        error_code == code or code in message
        for code in ("DPY-1001", "DPY-4011")
    )


def _load_dotenv(env_path: Path | None = None) -> None:
    """Load key=value pairs from .env into os.environ without overriding existing vars."""
    target = env_path or (Path(__file__).resolve().parent.parent / ".env")
    if not target.exists():
        return
    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and val and key not in os.environ:
            os.environ[key] = val


class OracleLakehouseDB:
    """Pooled Oracle Cloud Lakehouse client aligned with marketDb.ts Oracle DDL."""

    def __init__(
        self,
        user: str | None = None,
        password: str | None = None,
        dsn: str | None = None,
        wallet_dir: str | None = None,
        wallet_password: str | None = None,
        pool_min: int | None = None,
        pool_max: int | None = None,
        thick_mode: bool | None = None,
        env_path: Path | None = None,
    ) -> None:
        _load_dotenv(env_path)
        self.user = (user or os.getenv("ORACLE_DB_USER", "")).strip()
        self.password = password or os.getenv("ORACLE_DB_PASSWORD", "")
        self.dsn = (dsn or os.getenv("ORACLE_DB_DSN") or os.getenv("ORACLE_CONNECT_STRING", "")).strip()
        self.wallet_dir = (wallet_dir or os.getenv("ORACLE_WALLET_DIR", "")).strip() or None
        self.wallet_password = wallet_password or os.getenv("ORACLE_WALLET_PASSWORD") or None
        self.pool_min = pool_min if pool_min is not None else int(os.getenv("ORACLE_POOL_MIN", "1"))
        self.pool_max = pool_max if pool_max is not None else int(os.getenv("ORACLE_POOL_MAX", "5"))
        self.thick_mode = (
            thick_mode if thick_mode is not None else os.getenv("ORACLE_THICK_MODE", "").lower() == "true"
        )

        if not self.user or not self.password or not self.dsn:
            raise ValueError(
                "Missing Oracle DB credentials. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env"
            )

        self._pool: oracledb.ConnectionPool | None = None

    def get_pool(self) -> oracledb.ConnectionPool:
        if self._pool is not None:
            return self._pool

        if self.thick_mode:
            oracledb.init_oracle_client()

        pool_kwargs: dict[str, Any] = {
            "user": self.user,
            "password": self.password,
            "dsn": self.dsn,
            "min": self.pool_min,
            "max": self.pool_max,
            "increment": 1,
        }
        if self.wallet_dir:
            pool_kwargs["config_dir"] = self.wallet_dir
            pool_kwargs["wallet_location"] = self.wallet_dir
        if self.wallet_password:
            pool_kwargs["wallet_password"] = self.wallet_password

        self._pool = oracledb.create_pool(**pool_kwargs)
        return self._pool

    @contextmanager
    def connection(self) -> Iterator[oracledb.Connection]:
        pool = self.get_pool()
        conn = pool.acquire()
        dropped = False
        try:
            yield conn
        except Exception as exc:
            if _is_connection_closed_error(exc):
                try:
                    pool.drop(conn)
                    dropped = True
                except Exception:
                    pass
            raise
        finally:
            if not dropped:
                try:
                    conn.close()
                except Exception as exc:
                    if _is_connection_closed_error(exc):
                        try:
                            pool.drop(conn)
                        except Exception:
                            pass
                    else:
                        raise

    def health_check(self) -> bool:
        with self.connection() as conn:
            with conn.cursor() as cursor:
                cursor.execute("SELECT 1 FROM DUAL")
                row = cursor.fetchone()
                return bool(row and row[0] == 1)

    def query(self, sql: str, params: dict[str, Any] | Sequence[Any] | None = None) -> list[dict[str, Any]]:
        with self.connection() as conn:
            with conn.cursor() as cursor:
                cursor.execute(sql, params or {})
                cols = [col[0].lower() for col in (cursor.description or [])]
                return [dict(zip(cols, row)) for row in cursor.fetchall()]

    def upsert_candles(self, candles: list[dict[str, Any]]) -> int:
        """Idempotent batch MERGE into MARKET_CANDLES."""
        if not candles:
            return 0
        now_utc = datetime.now(timezone.utc).isoformat()
        sql = """
            MERGE INTO MARKET_CANDLES tgt
            USING (
                SELECT
                    :instrument_id   AS instrument_id,
                    :timeframe       AS timeframe,
                    :candle_ts_ist   AS candle_ts_ist,
                    :trade_date      AS trade_date,
                    :open_price      AS open_price,
                    :high_price      AS high_price,
                    :low_price       AS low_price,
                    :close_price     AS close_price,
                    :volume          AS volume,
                    :open_interest   AS open_interest,
                    :data_source     AS data_source,
                    :ingested_at_utc AS ingested_at_utc
                FROM DUAL
            ) src
            ON (
                tgt.instrument_id = src.instrument_id
                AND tgt.timeframe = src.timeframe
                AND tgt.candle_ts_ist = src.candle_ts_ist
            )
            WHEN MATCHED THEN UPDATE SET
                tgt.trade_date      = src.trade_date,
                tgt.open_price      = src.open_price,
                tgt.high_price      = src.high_price,
                tgt.low_price       = src.low_price,
                tgt.close_price     = src.close_price,
                tgt.volume          = src.volume,
                tgt.open_interest   = src.open_interest,
                tgt.data_source     = src.data_source,
                tgt.ingested_at_utc = src.ingested_at_utc
            WHEN NOT MATCHED THEN INSERT (
                instrument_id, timeframe, candle_ts_ist, trade_date,
                open_price, high_price, low_price, close_price,
                volume, open_interest, data_source, ingested_at_utc
            ) VALUES (
                src.instrument_id, src.timeframe, src.candle_ts_ist, src.trade_date,
                src.open_price, src.high_price, src.low_price, src.close_price,
                src.volume, src.open_interest, src.data_source, src.ingested_at_utc
            )
        """
        payload = [
            {
                "instrument_id": c["instrument_id"],
                "timeframe": c.get("timeframe", "1m"),
                "candle_ts_ist": c["candle_ts_ist"],
                "trade_date": c["trade_date"],
                "open_price": c["open_price"],
                "high_price": c["high_price"],
                "low_price": c["low_price"],
                "close_price": c["close_price"],
                "volume": c.get("volume", 0),
                "open_interest": c.get("open_interest", 0),
                "data_source": c.get("data_source", "MSTOCK"),
                "ingested_at_utc": c.get("ingested_at_utc", now_utc),
            }
            for c in candles
        ]
        with self.connection() as conn:
            with conn.cursor() as cursor:
                cursor.executemany(sql, payload)
            conn.commit()
            return len(payload)

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close(force=False)
            self._pool = None


if __name__ == "__main__":
    db = OracleLakehouseDB()
    try:
        ok = db.health_check()
        print(f"Oracle Lakehouse connected: {ok}")
    finally:
        db.close()
