"""Stream NSE/BSE bhavcopy ZIP members into OCI RAW_NSE_BSE_BHAVCOPY.

The default invocation is a read-only dry run. Pass --apply explicitly after
creating and validating the raw-table DDL to write rows to OCI.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
import uuid
import zipfile
from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Iterator, Sequence


TABLE_NAME = "RAW_NSE_BSE_BHAVCOPY"
DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "NSE_BSE_BHAVCOPY"
DEFAULT_BATCH_SIZE = 1000
MAX_MEMBER_SELECTIONS = 1000

DATASET_HEADERS: dict[str, tuple[str, ...]] = {
    "NSE": (
        "SYMBOL", "SERIES", "OPEN", "HIGH", "LOW", "CLOSE", "LAST", "PREVCLOSE",
        "TOTTRDQTY", "TOTTRDVAL", "TIMESTAMP", "TOTALTRADES", "ISIN"
    ),
    "NSEFO": (
        "INSTRUMENT", "SYMBOL", "EXPIRY_DT", "EXPIRY_DT_FINAL", "STRIKE_PR", "OPTION_TYP",
        "OPEN", "HIGH", "LOW", "CLOSE", "SETTLE_PR", "CONTRACTS", "VAL_INLAKH",
        "OPEN_INT", "CHG_IN_OI", "TIMESTAMP"
    ),
    "BSE": (
        "SC_CODE", "SC_NAME", "SC_GROUP", "SC_TYPE", "OPEN", "HIGH", "LOW", "CLOSE",
        "LAST", "PREVCLOSE", "NO_TRADES", "NO_OF_SHRS", "NET_TURNOV", "TDCLOINDI"
    ),
}

BIND_COLUMNS = (
    "source_record_key", "exchange_code", "source_dataset", "trade_date", "symbol", "series",
    "instrument_type", "security_code", "security_name", "security_group", "security_type",
    "expiry_dt", "expiry_dt_final", "strike_price", "option_type", "open_price", "high_price",
    "low_price", "close_price", "last_price", "prev_close", "settle_price", "volume",
    "traded_value", "turnover_unit", "trade_count", "contracts", "open_interest", "change_in_oi",
    "isin", "source_timestamp", "tdcloindi", "source_file", "source_member", "batch_id",
    "ingested_at_utc"
)

EXPECTED_COLUMN_TYPES: dict[str, str] = {
    "SOURCE_RECORD_KEY": "VARCHAR2",
    "EXCHANGE_CODE": "VARCHAR2",
    "SOURCE_DATASET": "VARCHAR2",
    "TRADE_DATE": "DATE",
    "SYMBOL": "VARCHAR2",
    "SERIES": "VARCHAR2",
    "INSTRUMENT_TYPE": "VARCHAR2",
    "SECURITY_CODE": "VARCHAR2",
    "SECURITY_NAME": "VARCHAR2",
    "SECURITY_GROUP": "VARCHAR2",
    "SECURITY_TYPE": "VARCHAR2",
    "EXPIRY_DT": "DATE",
    "EXPIRY_DT_FINAL": "DATE",
    "STRIKE_PRICE": "NUMBER",
    "OPTION_TYPE": "VARCHAR2",
    "OPEN_PRICE": "NUMBER",
    "HIGH_PRICE": "NUMBER",
    "LOW_PRICE": "NUMBER",
    "CLOSE_PRICE": "NUMBER",
    "LAST_PRICE": "NUMBER",
    "PREV_CLOSE": "NUMBER",
    "SETTLE_PRICE": "NUMBER",
    "VOLUME": "NUMBER",
    "TRADED_VALUE": "NUMBER",
    "TURNOVER_UNIT": "VARCHAR2",
    "TRADE_COUNT": "NUMBER",
    "CONTRACTS": "NUMBER",
    "OPEN_INTEREST": "NUMBER",
    "CHANGE_IN_OI": "NUMBER",
    "ISIN": "VARCHAR2",
    "SOURCE_TIMESTAMP": "VARCHAR2",
    "TDCLOINDI": "VARCHAR2",
    "SOURCE_FILE": "VARCHAR2",
    "SOURCE_MEMBER": "VARCHAR2",
    "BATCH_ID": "VARCHAR2",
    "INGESTED_AT_UTC": "VARCHAR2",
}

EXPECTED_AUDIT_COLUMN_TYPES = {
    "RUN_ID": "VARCHAR2",
    "TRADE_DATE": "VARCHAR2",
    "DATA_SOURCE": "VARCHAR2",
    "RUN_TYPE": "VARCHAR2",
    "TARGET_TABLE": "VARCHAR2",
    "STATUS": "VARCHAR2",
    "INSTRUMENTS_COUNT": "NUMBER",
    "ROWS_WRITTEN": "NUMBER",
    "STARTED_AT_UTC": "VARCHAR2",
    "FINISHED_AT_UTC": "VARCHAR2",
    "DETAILS_JSON": "CLOB",
}

UPSERT_SQL = f"""
MERGE INTO {TABLE_NAME} target
USING (
    SELECT {', '.join(f':{column} AS {column}' for column in BIND_COLUMNS)}
    FROM DUAL
) source
ON (target.source_record_key = source.source_record_key)
WHEN MATCHED THEN UPDATE SET
    {', '.join(f'target.{column} = source.{column}' for column in BIND_COLUMNS if column != 'source_record_key')}
WHEN NOT MATCHED THEN INSERT ({', '.join(BIND_COLUMNS)})
VALUES ({', '.join(f'source.{column}' for column in BIND_COLUMNS)})
"""


class BhavcopyRowError(ValueError):
    """A row cannot be safely normalized for persistence."""


def parse_member_name(member: str) -> tuple[date, str]:
    basename = member.rsplit("/", 1)[-1]
    match = re.fullmatch(r"(\d{8})_(NSEFO|NSE|BSE)\.csv", basename, re.IGNORECASE)
    if not match:
        raise ValueError(f"Unexpected bhavcopy member name: {member}")
    try:
        member_date = datetime.strptime(match.group(1), "%Y%m%d").date()
    except ValueError as exc:
        raise ValueError(f"Invalid date in bhavcopy member name: {member}") from exc
    return member_date, match.group(2).upper()


def _parse_market_date(value: str, field: str, allow_blank: bool = False) -> date | None:
    cleaned = value.strip()
    if not cleaned and allow_blank:
        return None
    for fmt in ("%Y-%m-%d", "%d-%b-%Y", "%d-%B-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue
    raise BhavcopyRowError(f"Invalid {field} date: {cleaned!r}")


def _text(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    return cleaned or None


def _number(value: str | None, field: str, integer: bool = False) -> Decimal | None:
    cleaned = (value or "").strip().replace(",", "")
    if not cleaned:
        return None
    try:
        parsed = Decimal(cleaned)
    except InvalidOperation as exc:
        raise BhavcopyRowError(f"Invalid numeric {field}: {value!r}") from exc
    if not parsed.is_finite():
        raise BhavcopyRowError(f"Non-finite numeric {field}: {value!r}")
    if integer and parsed != parsed.to_integral_value():
        raise BhavcopyRowError(f"Expected whole-number {field}: {value!r}")
    return parsed


def _key_component(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    if isinstance(value, date):
        return value.isoformat()
    return str(value).strip().upper()


def _record_key(dataset: str, key_values: Sequence[Any]) -> str:
    identity = json.dumps(
        [dataset, *(_key_component(value) for value in key_values)],
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()


def map_source_row(
    dataset: str,
    member_date: date,
    values: dict[str, str | None],
    source_file: str,
    source_member: str,
    batch_id: str,
    ingested_at_utc: str,
) -> dict[str, Any] | None:
    dataset = dataset.upper()
    if dataset not in DATASET_HEADERS:
        raise BhavcopyRowError(f"Unsupported bhavcopy dataset: {dataset}")

    row: dict[str, Any] = {column: None for column in BIND_COLUMNS}
    row.update({
        "exchange_code": "BSE" if dataset == "BSE" else "NSE",
        "source_dataset": {"NSE": "NSE_EQ", "NSEFO": "NSE_FO", "BSE": "BSE_EQ"}[dataset],
        "trade_date": datetime.combine(member_date, time.min),
        "source_file": source_file,
        "source_member": source_member,
        "batch_id": batch_id,
        "ingested_at_utc": ingested_at_utc,
    })

    if dataset == "NSE":
        timestamp = _text(values.get("TIMESTAMP"))
        if _parse_market_date(timestamp or "", "TIMESTAMP") != member_date:
            raise BhavcopyRowError(f"TIMESTAMP does not match member trade date {member_date}")
        symbol = _text(values.get("SYMBOL"))
        series = _text(values.get("SERIES"))
        if not symbol or not series:
            raise BhavcopyRowError("NSE cash row requires SYMBOL and SERIES")
        row.update({
            "symbol": symbol,
            "series": series,
            "open_price": _number(values.get("OPEN"), "OPEN"),
            "high_price": _number(values.get("HIGH"), "HIGH"),
            "low_price": _number(values.get("LOW"), "LOW"),
            "close_price": _number(values.get("CLOSE"), "CLOSE"),
            "last_price": _number(values.get("LAST"), "LAST"),
            "prev_close": _number(values.get("PREVCLOSE"), "PREVCLOSE"),
            "volume": _number(values.get("TOTTRDQTY"), "TOTTRDQTY", integer=True),
            "traded_value": _number(values.get("TOTTRDVAL"), "TOTTRDVAL"),
            "turnover_unit": "INR",
            "trade_count": _number(values.get("TOTALTRADES"), "TOTALTRADES", integer=True),
            "isin": _text(values.get("ISIN")),
            "source_timestamp": timestamp,
        })
        row["source_record_key"] = _record_key(dataset, (member_date, symbol, series))
    elif dataset == "NSEFO":
        timestamp = _text(values.get("TIMESTAMP"))
        if _parse_market_date(timestamp or "", "TIMESTAMP") != member_date:
            raise BhavcopyRowError(f"TIMESTAMP does not match member trade date {member_date}")
        instrument_type = _text(values.get("INSTRUMENT"))
        symbol = _text(values.get("SYMBOL"))
        if not instrument_type or not symbol:
            raise BhavcopyRowError("NSE derivatives row requires INSTRUMENT and SYMBOL")
        expiry_dt = _parse_market_date(values.get("EXPIRY_DT") or "", "EXPIRY_DT", allow_blank=True)
        expiry_dt_final = _parse_market_date(values.get("EXPIRY_DT_FINAL") or "", "EXPIRY_DT_FINAL", allow_blank=True)
        strike_price = _number(values.get("STRIKE_PR"), "STRIKE_PR")
        option_type = _text(values.get("OPTION_TYP"))
        row.update({
            "symbol": symbol,
            "instrument_type": instrument_type,
            "expiry_dt": datetime.combine(expiry_dt, time.min) if expiry_dt else None,
            "expiry_dt_final": datetime.combine(expiry_dt_final, time.min) if expiry_dt_final else None,
            "strike_price": strike_price,
            "option_type": option_type,
            "open_price": _number(values.get("OPEN"), "OPEN"),
            "high_price": _number(values.get("HIGH"), "HIGH"),
            "low_price": _number(values.get("LOW"), "LOW"),
            "close_price": _number(values.get("CLOSE"), "CLOSE"),
            "settle_price": _number(values.get("SETTLE_PR"), "SETTLE_PR"),
            "contracts": _number(values.get("CONTRACTS"), "CONTRACTS", integer=True),
            "traded_value": _number(values.get("VAL_INLAKH"), "VAL_INLAKH"),
            "turnover_unit": "INR_LAKH",
            "open_interest": _number(values.get("OPEN_INT"), "OPEN_INT", integer=True),
            "change_in_oi": _number(values.get("CHG_IN_OI"), "CHG_IN_OI", integer=True),
            "source_timestamp": timestamp,
        })
        row["source_record_key"] = _record_key(
            dataset,
            (member_date, instrument_type, symbol, expiry_dt, expiry_dt_final, strike_price, option_type),
        )
    else:
        security_code = _text(values.get("SC_CODE"))
        if not security_code:
            empty_placeholder = all(
                not _text(values.get(field))
                for field in DATASET_HEADERS["BSE"]
                if field not in {"OPEN", "HIGH", "LOW"}
            )
            zero_ohl = all(
                _number(values.get(field), field) in (None, Decimal(0))
                for field in ("OPEN", "HIGH", "LOW")
            )
            if empty_placeholder and zero_ohl:
                return None
            raise BhavcopyRowError("BSE cash row requires SC_CODE")
        row.update({
            "security_code": security_code,
            "security_name": _text(values.get("SC_NAME")),
            "security_group": _text(values.get("SC_GROUP")),
            "security_type": _text(values.get("SC_TYPE")),
            "open_price": _number(values.get("OPEN"), "OPEN"),
            "high_price": _number(values.get("HIGH"), "HIGH"),
            "low_price": _number(values.get("LOW"), "LOW"),
            "close_price": _number(values.get("CLOSE"), "CLOSE"),
            "last_price": _number(values.get("LAST"), "LAST"),
            "prev_close": _number(values.get("PREVCLOSE"), "PREVCLOSE"),
            "trade_count": _number(values.get("NO_TRADES"), "NO_TRADES", integer=True),
            "volume": _number(values.get("NO_OF_SHRS"), "NO_OF_SHRS", integer=True),
            "traded_value": _number(values.get("NET_TURNOV"), "NET_TURNOV"),
            "turnover_unit": "INR",
            "tdcloindi": _text(values.get("TDCLOINDI")),
        })
        row["source_record_key"] = _record_key(dataset, (member_date, security_code))

    return row


def iter_member_rows(
    source: zipfile.ZipFile | Path,
    member: str,
    source_file: str,
    batch_id: str,
    ingested_at_utc: str,
) -> Iterator[tuple[int, dict[str, Any] | None]]:
    member_date, dataset = parse_member_name(member)
    binary_stream = source.open(member, "r") if isinstance(source, zipfile.ZipFile) else source.open("rb")
    with binary_stream:
        text_stream = io.TextIOWrapper(binary_stream, encoding="utf-8-sig", newline="")
        reader = csv.reader(text_stream, strict=True)
        try:
            original_headers = next(reader)
        except StopIteration as exc:
            raise ValueError(f"Empty CSV member: {member}") from exc
        headers = [header.strip().lstrip("\ufeff").upper() for header in original_headers]
        expected = DATASET_HEADERS[dataset]
        if len(set(headers)) != len(headers) or tuple(headers) != expected:
            raise ValueError(f"Unexpected {dataset} header in {member}: {headers!r}")

        for line_number, cells in enumerate(reader, start=2):
            if len(cells) != len(headers):
                raise BhavcopyRowError(
                    f"{member} row {line_number}: expected {len(headers)} fields, found {len(cells)}"
                )
            values = dict(zip(headers, cells))
            try:
                mapped = map_source_row(
                    dataset,
                    member_date,
                    values,
                    source_file,
                    member,
                    batch_id,
                    ingested_at_utc,
                )
            except BhavcopyRowError as exc:
                raise BhavcopyRowError(f"{member} row {line_number}: {exc}") from exc
            yield line_number, mapped


def validate_oracle_schema(cursor: Any) -> None:
    for table_name, expected_columns in (
        (TABLE_NAME, EXPECTED_COLUMN_TYPES),
        ("RAW_INGESTION_RUNS", EXPECTED_AUDIT_COLUMN_TYPES),
    ):
        cursor.execute(
            "SELECT column_name, data_type, nullable FROM user_tab_columns WHERE table_name = :table_name",
            {"table_name": table_name},
        )
        actual = {
            str(name).upper(): (str(data_type).upper(), str(nullable).upper())
            for name, data_type, nullable in cursor.fetchall()
        }
        missing = sorted(set(expected_columns) - set(actual))
        mismatched = sorted(
            f"{name} expected {expected_type}, found {actual[name][0]}"
            for name, expected_type in expected_columns.items()
            if name in actual and actual[name][0] != expected_type
        )
        primary_key_column = "SOURCE_RECORD_KEY" if table_name == TABLE_NAME else "RUN_ID"
        cursor.execute(
            """SELECT column_name FROM user_cons_columns
               WHERE table_name = :table_name
                 AND constraint_name IN (
                     SELECT constraint_name FROM user_constraints
                     WHERE table_name = :table_name AND constraint_type = 'P'
                 )""",
            {"table_name": table_name},
        )
        primary_key_columns = {str(row[0]).upper() for row in cursor.fetchall()}
        key_not_nullable = primary_key_column in actual and actual[primary_key_column][1] == "N"
        key_not_primary = primary_key_columns != {primary_key_column}
        if missing or mismatched or not key_not_nullable or key_not_primary:
            details = []
            if missing:
                details.append(f"missing columns: {', '.join(missing)}")
            if mismatched:
                details.append(f"type mismatches: {'; '.join(mismatched)}")
            if not key_not_nullable or key_not_primary:
                details.append(f"{primary_key_column} must be the non-null single-column primary key")
            raise ValueError(f"OCI {table_name} schema is incompatible ({'; '.join(details)}). Apply the current raw-table DDL first.")


class OracleBhavcopyWriter:
    def __init__(self, database: Any):
        self.database = database

    def _with_connection(self, operation: Any, retry_dpy4011: bool = True) -> Any:
        for attempt in range(2):
            try:
                with self.database.connection() as connection:
                    return operation(connection)
            except Exception as exc:
                error_code = getattr(exc, "full_code", None)
                message = str(exc)
                is_disconnected = error_code == "DPY-1001" or "DPY-1001" in message
                is_connection_closed = error_code == "DPY-4011" or "DPY-4011" in message
                is_retryable = is_disconnected or (retry_dpy4011 and is_connection_closed)
                if attempt == 0 and is_retryable:
                    continue
                raise

    def persist_batch(self, rows: Sequence[dict[str, Any]]) -> tuple[int, list[str]]:
        def persist(connection: Any) -> tuple[int, list[str]]:
            cursor = connection.cursor()
            try:
                cursor.executemany(UPSERT_SQL, rows, batcherrors=True)
                batch_errors = cursor.getbatcherrors()
                connection.commit()
                messages = [
                    f"row offset {getattr(error, 'offset', '?')}: {error.message}"
                    for error in batch_errors
                ]
                return len(rows) - len(batch_errors), messages
            except Exception:
                try:
                    connection.rollback()
                except Exception:
                    pass
                raise
            finally:
                cursor.close()

        return self._with_connection(persist)

    def count_batch(self, batch_id: str) -> int:
        def count(connection: Any) -> int:
            cursor = connection.cursor()
            try:
                cursor.execute(f"SELECT COUNT(*) FROM {TABLE_NAME} WHERE batch_id = :batch_id", {"batch_id": batch_id})
                result = cursor.fetchone()
                return int(result[0] if result else 0)
            finally:
                cursor.close()

        return self._with_connection(count)

    def record_audit(self, audit: dict[str, Any]) -> None:
        def record(connection: Any) -> None:
            cursor = connection.cursor()
            try:
                cursor.execute(
                    """INSERT INTO RAW_INGESTION_RUNS (
                        run_id, trade_date, data_source, run_type, target_table, status,
                        instruments_count, rows_written, started_at_utc, finished_at_utc, details_json
                    ) VALUES (
                        :run_id, :trade_date, :data_source, :run_type, :target_table, :status,
                        :instruments_count, :rows_written, :started_at_utc, :finished_at_utc, :details_json
                    )""",
                    audit,
                )
                connection.commit()
            except Exception:
                try:
                    connection.rollback()
                except Exception:
                    pass
                raise
            finally:
                cursor.close()

        self._with_connection(record, retry_dpy4011=False)


def _new_run_id(dataset: str, member_date: date) -> str:
    return f"BHAV_{dataset}_{member_date:%Y%m%d}_{uuid.uuid4().hex[:16]}"


def process_member(
    source: zipfile.ZipFile | Path,
    source_file: str,
    member: str,
    writer: OracleBhavcopyWriter | None,
    batch_size: int,
) -> dict[str, Any]:
    member_date, dataset = parse_member_name(member)
    run_id = _new_run_id(dataset, member_date)
    started = datetime.now(timezone.utc).isoformat()
    ingested_at = started
    parsed_rows = 0
    attempted_rows = 0
    successful_rows = 0
    failed_rows = 0
    skipped_rows = 0
    batch_count = 0
    instrument_keys: set[str] = set()
    error_messages: list[str] = []
    batch: list[dict[str, Any]] = []
    parse_error: str | None = None

    def flush() -> None:
        nonlocal attempted_rows, successful_rows, failed_rows, batch_count
        if not batch or writer is None:
            return
        attempted_rows += len(batch)
        committed, batch_errors = writer.persist_batch(batch)
        successful_rows += committed
        failed_rows += len(batch_errors)
        batch_count += 1
        error_messages.extend(batch_errors[:10])
        batch.clear()

    try:
        for _, row in iter_member_rows(source, member, source_file, run_id, ingested_at):
            if row is None:
                skipped_rows += 1
                continue
            parsed_rows += 1
            instrument_key = row["source_record_key"] if dataset == "NSEFO" else row["security_code"] or row["symbol"]
            if instrument_key:
                instrument_keys.add(str(instrument_key))
            if writer:
                batch.append(row)
                if len(batch) >= batch_size:
                    flush()
        flush()
    except Exception as exc:
        parse_error = str(exc)
        failed_rows += len(batch)
        batch.clear()
        error_messages.append(parse_error)

    verified_rows = 0
    if writer:
        try:
            verified_rows = writer.count_batch(run_id)
            if verified_rows != successful_rows:
                error_messages.append(
                    f"Batch verification mismatch: expected {successful_rows} committed rows, found {verified_rows}"
                )
                failed_rows += abs(successful_rows - verified_rows)
        except Exception as exc:
            error_messages.append(f"Batch verification failed: {exc}")
            failed_rows += 1

    if parse_error or failed_rows or (writer and verified_rows != successful_rows):
        status = "PARTIAL" if parsed_rows or verified_rows else "FAILED"
    else:
        status = "SUCCESS"
    finished = datetime.now(timezone.utc).isoformat()
    details = {
        "source_file": source_file,
        "source_member": member,
        "dataset": {"NSE": "NSE_EQ", "NSEFO": "NSE_FO", "BSE": "BSE_EQ"}[dataset],
        "batch_id": run_id,
        "parsed_rows": parsed_rows,
        "skipped_rows": skipped_rows,
        "attempted_rows": attempted_rows,
        "failed_rows": failed_rows,
        "verified_rows": verified_rows if writer else None,
        "batches_committed": batch_count,
        "errors": error_messages[:20],
    }
    outcome = {
        "run_id": run_id,
        "trade_date": member_date.isoformat(),
        "data_source": "NSE_BSE_BHAVCOPY",
        "run_type": "BHAVCOPY_IMPORT",
        "target_table": TABLE_NAME,
        "status": status,
        "instruments_count": len(instrument_keys),
        "rows_written": verified_rows if writer else 0,
        "started_at_utc": started,
        "finished_at_utc": finished,
        "details_json": json.dumps(details, separators=(",", ":")),
    }
    if writer:
        writer.record_audit(outcome)
    return {**outcome, "parsed_rows": parsed_rows, "failed_rows": failed_rows, "batches_committed": batch_count}


def selected_members(
    data_dir: Path,
    archive_names: set[str] | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
    exact_members: set[tuple[str, str]] | None = None,
) -> list[tuple[Path, str]]:
    members: list[tuple[Path, str]] = []
    for archive_path in sorted(data_dir.glob("*.zip")):
        if archive_names is not None and archive_path.name not in archive_names:
            continue
        with zipfile.ZipFile(archive_path) as archive:
            for member in sorted(archive.namelist()):
                if exact_members is not None and (archive_path.name, member) not in exact_members:
                    continue
                try:
                    member_date, _ = parse_member_name(member)
                except ValueError:
                    continue
                if from_date and member_date < from_date:
                    continue
                if to_date and member_date > to_date:
                    continue
                members.append((archive_path, member))
    return members


def emit_progress(event: str, **details: Any) -> None:
    if isinstance(details.get("error"), str):
        details["error"] = details["error"][:2_000]
    print(json.dumps({"type": "bhavcopy_progress", "event": event, **details}, separators=(",", ":")), flush=True)


def extract_selected_members(
    members: Sequence[tuple[Path, str]],
    staging_root: Path,
    reuse_existing: bool = False,
) -> tuple[list[tuple[Path, str, Path]], list[str]]:
    extracted: list[tuple[Path, str, Path]] = []
    failures: list[str] = []
    staging_root.mkdir(parents=True, exist_ok=True)

    for archive_path, member in members:
        staged_path = staging_root / archive_path.name / member
        staged_file = str(staged_path)
        emit_progress(
            "member", archive=archive_path.name, member=member,
            stage="extracting",
        )
        try:
            if reuse_existing:
                if not staged_path.is_file():
                    raise FileNotFoundError(f"Extracted staged CSV is missing: {staged_path}")
            else:
                staged_path.parent.mkdir(parents=True, exist_ok=True)
                temporary_path: Path | None = None
                try:
                    with zipfile.ZipFile(archive_path) as archive:
                        with archive.open(member, "r") as source_stream:
                            with tempfile.NamedTemporaryFile(
                                mode="wb", dir=staged_path.parent, prefix=f".{member}.", suffix=".tmp", delete=False
                            ) as target_stream:
                                temporary_path = Path(target_stream.name)
                                shutil.copyfileobj(source_stream, target_stream)
                    os.replace(temporary_path, staged_path)
                finally:
                    if temporary_path is not None and temporary_path.exists():
                        temporary_path.unlink()
            extracted.append((archive_path, member, staged_path))
            emit_progress(
                "member", archive=archive_path.name, member=member,
                stage="extracted", stagedFile=staged_file,
            )
        except Exception as exc:
            error = str(exc)
            failures.append(f"{archive_path.name}:{member}: {error}")
            emit_progress(
                "member", archive=archive_path.name, member=member,
                stage="failed", error=error,
            )
    return extracted, failures


def list_archive_members(data_dir: Path, archive_names: set[str] | None = None) -> dict[str, Any]:
    members: list[dict[str, str]] = []
    errors: list[dict[str, str]] = []
    for archive_path in sorted(data_dir.glob("*.zip")):
        if archive_names is not None and archive_path.name not in archive_names:
            continue
        try:
            with zipfile.ZipFile(archive_path) as archive:
                member_counts: dict[str, int] = {}
                for member in archive.namelist():
                    member_counts[member] = member_counts.get(member, 0) + 1
                for member in sorted(member_counts):
                    if member_counts[member] > 1:
                        errors.append({
                            "archive": archive_path.name,
                            "error": f"Duplicate ZIP member name is ambiguous: {member}",
                        })
                        continue
                    if "/" in member or "\\" in member:
                        continue
                    try:
                        member_date, dataset = parse_member_name(member)
                    except ValueError:
                        continue
                    members.append({
                        "archive": archive_path.name,
                        "member": member,
                        "tradeDate": member_date.isoformat(),
                        "dataset": dataset,
                    })
        except (OSError, zipfile.BadZipFile) as exc:
            errors.append({"archive": archive_path.name, "error": str(exc)})
    return {"members": members, "errors": errors}


def run_list_members(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir).expanduser().resolve()
    if not data_dir.is_dir():
        raise ValueError(f"Bhavcopy directory does not exist: {data_dir}")
    archive_names = set(args.archive) if args.archive else None
    if archive_names:
        missing = sorted(name for name in archive_names if not (data_dir / name).is_file())
        if missing:
            raise ValueError(f"Archive(s) not found under {data_dir}: {', '.join(missing)}")
    print(json.dumps(list_archive_members(data_dir, archive_names), separators=(",", ":")))
    return 0


def validate_selected_members(members: Sequence[tuple[Path, str] | tuple[Path, str, Path]], batch_size: int) -> list[str]:
    failures: list[str] = []
    for selected in members:
        archive_path, member = selected[:2]
        staged_path = selected[2] if len(selected) == 3 else None
        emit_progress(
            "member", archive=archive_path.name, member=member,
            stage="validating", **({"stagedFile": str(staged_path)} if staged_path else {})
        )
        try:
            if staged_path:
                outcome = process_member(staged_path, archive_path.name, member, None, batch_size)
            else:
                with zipfile.ZipFile(archive_path) as archive:
                    outcome = process_member(archive, archive_path.name, member, None, batch_size)
            if outcome["status"] != "SUCCESS":
                details = json.loads(outcome["details_json"])
                error = "; ".join(details["errors"]) or "Source member validation failed."
                failures.append(f"{archive_path.name}:{member}: {error}")
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="failed",
                    rowsParsed=outcome["parsed_rows"], skippedRows=details["skipped_rows"],
                    failedRows=outcome["failed_rows"], error=error,
                    **({"stagedFile": str(staged_path)} if staged_path else {}),
                )
            else:
                details = json.loads(outcome["details_json"])
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="validated",
                    rowsParsed=outcome["parsed_rows"], skippedRows=details["skipped_rows"],
                    **({"stagedFile": str(staged_path)} if staged_path else {}),
                )
        except Exception as exc:
            failures.append(f"{archive_path.name}:{member}: {exc}")
            emit_progress(
                "member", archive=archive_path.name, member=member, stage="failed", error=str(exc),
                **({"stagedFile": str(staged_path)} if staged_path else {}),
            )
    return failures


def process_members_for_loading(
    members: Sequence[tuple[Path, str] | tuple[Path, str, Path]],
    writer: OracleBhavcopyWriter,
    batch_size: int,
) -> list[dict[str, Any]]:
    outcomes: list[dict[str, Any]] = []
    for selected in members:
        archive_path, member = selected[:2]
        staged_path = selected[2] if len(selected) == 3 else None
        emit_progress(
            "member", archive=archive_path.name, member=member, stage="loading",
            **({"stagedFile": str(staged_path)} if staged_path else {}),
        )
        try:
            if staged_path:
                outcome = process_member(staged_path, archive_path.name, member, writer, batch_size)
            else:
                with zipfile.ZipFile(archive_path) as archive:
                    outcome = process_member(archive, archive_path.name, member, writer, batch_size)
            outcomes.append(outcome)
            details = json.loads(outcome["details_json"])
            if outcome["status"] == "SUCCESS":
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="completed",
                    rowsParsed=outcome["parsed_rows"], rowsWritten=outcome["rows_written"],
                    skippedRows=details["skipped_rows"],
                    **({"stagedFile": str(staged_path)} if staged_path else {}),
                )
                if staged_path:
                    staged_path.unlink(missing_ok=True)
            else:
                error = "; ".join(details["errors"]) or f"Member persistence ended with status {outcome['status']}."
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="failed",
                    rowsParsed=outcome["parsed_rows"], rowsWritten=outcome["rows_written"],
                    skippedRows=details["skipped_rows"], failedRows=outcome["failed_rows"], error=error,
                    **({"stagedFile": str(staged_path)} if staged_path else {}),
                )
        except Exception as exc:
            emit_progress(
                "member", archive=archive_path.name, member=member, stage="failed", error=str(exc),
                **({"stagedFile": str(staged_path)} if staged_path else {}),
            )
            outcomes.append({"status": "FAILED", "error": str(exc), "parsed_rows": 0, "rows_written": 0})
    return outcomes


def read_exact_member_selections(data_dir: Path) -> list[tuple[str, str]]:
    try:
        value = json.load(sys.stdin)
    except json.JSONDecodeError as exc:
        raise ValueError("Exact member selection must be valid JSON on stdin") from exc
    if not isinstance(value, list) or not value:
        raise ValueError("Select at least one dated bhavcopy CSV member")
    if len(value) > MAX_MEMBER_SELECTIONS:
        raise ValueError(f"Select no more than {MAX_MEMBER_SELECTIONS} CSV members per import")

    selections: list[tuple[str, str]] = []
    selected_pairs: set[tuple[str, str]] = set()
    for index, item in enumerate(value, start=1):
        if not isinstance(item, dict):
            raise ValueError(f"CSV member selection {index} must include an archive and member filename")
        archive_name = item.get("archive")
        member = item.get("member")
        if (
            not isinstance(archive_name, str)
            or archive_name != Path(archive_name).name
            or "/" in archive_name
            or "\\" in archive_name
            or ".." in archive_name
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*\.zip", archive_name, re.IGNORECASE)
        ):
            raise ValueError(f"CSV member selection {index} must use a ZIP basename, not a path")
        if (
            not isinstance(member, str)
            or member != Path(member).name
            or "/" in member
            or "\\" in member
        ):
            raise ValueError(f"CSV member selection {index} must use a dated CSV basename, not a path")
        parse_member_name(member)
        pair = (archive_name, member)
        if pair in selected_pairs:
            raise ValueError("The CSV member selection contains duplicate archive/member pairs")
        if not (data_dir / archive_name).is_file():
            raise ValueError(f"Archive is no longer available: {archive_name}")
        selections.append(pair)
        selected_pairs.add(pair)
    return selections


def _parse_iso_date(value: str | None, option: str) -> date | None:
    if value is None:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{option} must be YYYY-MM-DD") from exc


def get_weekend_member_dates(members: Sequence[tuple[Path, str]]) -> list[str]:
    weekend_dates = {
        member_date.isoformat()
        for _, member in members
        for member_date, _ in [parse_member_name(member)]
        if member_date.weekday() >= 5
    }
    return sorted(weekend_dates)


def run_import(args: argparse.Namespace) -> int:
    data_dir = Path(args.data_dir).expanduser().resolve()
    if not data_dir.is_dir():
        raise ValueError(f"Bhavcopy directory does not exist: {data_dir}")
    if args.members_stdin and (args.archive or args.from_date or args.to_date):
        raise ValueError("--members-stdin cannot be combined with --archive or date filters")
    exact_selection = read_exact_member_selections(data_dir) if args.members_stdin else None
    archive_names = {archive for archive, _ in exact_selection} if exact_selection is not None else set(args.archive) if args.archive else None
    from_date = None if exact_selection is not None else _parse_iso_date(args.from_date, "--from-date")
    to_date = None if exact_selection is not None else _parse_iso_date(args.to_date, "--to-date")
    if from_date and to_date and from_date > to_date:
        raise ValueError("--from-date must not be after --to-date")
    if archive_names:
        missing = sorted(name for name in archive_names if not (data_dir / name).is_file())
        if missing:
            raise ValueError(f"Archive(s) not found under {data_dir}: {', '.join(missing)}")

    exact_members = set(exact_selection) if exact_selection is not None else None
    members = selected_members(data_dir, archive_names, from_date, to_date, exact_members)
    if exact_selection is not None and len(members) != len(exact_selection):
        found = set((archive_path.name, member) for archive_path, member in members)
        missing = [f"{archive}:{member}" for archive, member in exact_selection if (archive, member) not in found]
        raise ValueError(f"Selected archive/member pair(s) are no longer available: {', '.join(missing)}")
    if not members:
        raise ValueError("No dated NSE, NSEFO, or BSE CSV members matched the selected archives/date range")

    weekend_dates = get_weekend_member_dates(members)
    if args.apply and weekend_dates and not getattr(args, "confirm_weekend_members", False):
        raise ValueError(
            "Refusing to load weekend-dated Bhavcopy files without explicit confirmation: "
            f"{', '.join(weekend_dates)}. Confirm these are official special-session files and pass --confirm-weekend-members."
        )

    emit_progress("phase", phase="extracting")
    extracted_members, extraction_failures = extract_selected_members(
        members,
        data_dir / ".bhavcopy-extracted",
        reuse_existing=getattr(args, "reuse_extracted", False),
    )
    if extraction_failures:
        for failure in extraction_failures:
            print(f"EXTRACTION FAILED {failure}", file=sys.stderr)
        print("Validation and OCI writes were not started because selected source members could not be extracted.", file=sys.stderr)
        return 1

    writer: OracleBhavcopyWriter | None = None
    db = None
    if args.apply:
        emit_progress("phase", phase="preflight")
        preflight_failures = validate_selected_members(extracted_members, args.batch_size)
        if preflight_failures:
            for failure in preflight_failures:
                print(f"PREFLIGHT FAILED {failure}", file=sys.stderr)
            print("OCI writes were not started because selected source members failed validation.", file=sys.stderr)
            return 1
        print(f"Preflight passed: {len(members)} source members; no OCI writes were made during validation.")
        from oracle_lakehouse_db import OracleLakehouseDB

        db = OracleLakehouseDB()
        try:
            with db.connection() as connection:
                cursor = connection.cursor()
                try:
                    validate_oracle_schema(cursor)
                finally:
                    cursor.close()
            writer = OracleBhavcopyWriter(db)
            emit_progress("phase", phase="loading")
            outcomes = process_members_for_loading(extracted_members, writer, args.batch_size)
            for (archive_path, member, _), outcome in zip(extracted_members, outcomes):
                print(
                    f"{outcome['status']:7} {archive_path.name}:{member} "
                    f"parsed={outcome['parsed_rows']} verified={outcome['rows_written']}"
                )
            return 1 if any(outcome["status"] != "SUCCESS" for outcome in outcomes) else 0
        finally:
            db.close()

    emit_progress("phase", phase="validation")
    totals: dict[str, int] = {"NSE": 0, "NSEFO": 0, "BSE": 0}
    total_partial_rows = 0
    total_skipped_rows = 0
    archive_totals: dict[str, dict[str, int]] = {}
    failed_members: list[str] = []
    for archive_path, member, staged_path in extracted_members:
        emit_progress("member", archive=archive_path.name, member=member, stage="validating", stagedFile=str(staged_path))
        summary = archive_totals.setdefault(archive_path.name, {
            "members": 0, "NSE": 0, "NSEFO": 0, "BSE": 0,
            "partial_rows": 0, "failed_members": 0, "skipped": 0
        })
        summary["members"] += 1
        try:
            outcome = process_member(staged_path, archive_path.name, member, None, args.batch_size)
            _, dataset = parse_member_name(member)
            details = json.loads(outcome["details_json"])
            skipped_rows = details["skipped_rows"]
            summary["skipped"] += skipped_rows
            total_skipped_rows += skipped_rows
            if outcome["status"] != "SUCCESS":
                summary["partial_rows"] += outcome["parsed_rows"]
                summary["failed_members"] += 1
                total_partial_rows += outcome["parsed_rows"]
                failure = f"{archive_path.name}:{member}: {outcome['details_json']}"
                failed_members.append(failure)
                print(f"FAILED  {failure}", file=sys.stderr)
                error = "; ".join(details["errors"]) or "Source member validation failed."
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="failed",
                    rowsParsed=outcome["parsed_rows"], skippedRows=skipped_rows,
                    failedRows=outcome["failed_rows"], error=error, stagedFile=str(staged_path),
                )
            else:
                totals[dataset] += outcome["parsed_rows"]
                summary[dataset] += outcome["parsed_rows"]
                emit_progress(
                    "member", archive=archive_path.name, member=member, stage="completed",
                    rowsParsed=outcome["parsed_rows"], skippedRows=skipped_rows, stagedFile=str(staged_path),
                )
        except Exception as exc:
            failed_members.append(f"{archive_path.name}:{member}: {exc}")
            print(f"FAILED  {archive_path.name}:{member}: {exc}", file=sys.stderr)
            emit_progress("member", archive=archive_path.name, member=member, stage="failed", error=str(exc), stagedFile=str(staged_path))

    for archive_name, summary in archive_totals.items():
        print(
            f"DRY-RUN {archive_name}: members={summary['members']} "
            f"NSE_EQ={summary['NSE']:,} NSE_FO={summary['NSEFO']:,} "
            f"BSE_EQ={summary['BSE']:,} partial_rows={summary['partial_rows']:,} "
            f"failed_members={summary['failed_members']} skipped={summary['skipped']:,}"
        )
    print(
        "Dry-run totals (fully validated members only): "
        f"NSE_EQ={totals['NSE']:,}, NSE_FO={totals['NSEFO']:,}, BSE_EQ={totals['BSE']:,}; "
        f"partial rows in failed members={total_partial_rows:,}, skipped empty placeholders={total_skipped_rows:,}"
    )
    if failed_members:
        print(f"Failed members: {len(failed_members)}", file=sys.stderr)
        return 1
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", default=str(DEFAULT_DATA_DIR), help="Directory containing monthly ZIP files")
    parser.add_argument("--archive", action="append", help="ZIP basename to include (repeatable); defaults to all ZIPs")
    parser.add_argument("--list-members", action="store_true", help="List recognized dated CSV members as JSON without extracting files")
    parser.add_argument("--members-stdin", action="store_true", help="Read exact archive/member selection JSON from stdin")
    parser.add_argument("--reuse-extracted", action="store_true", help="Reuse extracted staged CSVs instead of replacing them from ZIP files")
    parser.add_argument("--confirm-weekend-members", action="store_true", help="Allow --apply to load Saturday/Sunday-dated files after confirming they are official special-session data")
    parser.add_argument("--from-date", help="First included member date, YYYY-MM-DD")
    parser.add_argument("--to-date", help="Last included member date, YYYY-MM-DD")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="OCI commit batch size")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="Write to OCI (default is read-only dry run)")
    mode.add_argument("--dry-run", action="store_true", help="Validate and count without OCI writes (default)")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.batch_size < 1:
        parser.error("--batch-size must be greater than zero")
    try:
        if args.list_members:
            if args.apply:
                parser.error("--list-members cannot be combined with --apply")
            return run_list_members(args)
        return run_import(args)
    except Exception as exc:
        print(f"Bhavcopy import stopped: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())