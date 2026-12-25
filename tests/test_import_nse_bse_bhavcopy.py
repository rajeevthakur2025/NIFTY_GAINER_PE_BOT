import importlib.util
import io
import json
import sys
import tempfile
import unittest
import zipfile
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace


MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "import_nse_bse_bhavcopy.py"
SPEC = importlib.util.spec_from_file_location("import_nse_bse_bhavcopy", MODULE_PATH)
IMPORTER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = IMPORTER
SPEC.loader.exec_module(IMPORTER)


def make_archive(member: str, csv_text: str) -> zipfile.ZipFile:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(member, csv_text)
    buffer.seek(0)
    return zipfile.ZipFile(buffer)


class ImportMappingTests(unittest.TestCase):
    def test_nse_equity_fields_and_turnover_units_are_mapped(self):
        row = IMPORTER.map_source_row(
            "NSE", date(2026, 1, 1), {
                "SYMBOL": "RELIANCE", "SERIES": "EQ", "OPEN": "100.10", "HIGH": "102",
                "LOW": "99", "CLOSE": "101", "LAST": "101.2", "PREVCLOSE": "100",
                "TOTTRDQTY": "125", "TOTTRDVAL": "12000.50", "TIMESTAMP": "01-Jan-2026",
                "TOTALTRADES": "8", "ISIN": "INE002A01018",
            }, "jan.zip", "20260101_NSE.csv", "batch-1", "ingested",
        )

        self.assertEqual(row["source_dataset"], "NSE_EQ")
        self.assertEqual(row["trade_date"], datetime(2026, 1, 1))
        self.assertEqual(row["volume"], Decimal("125"))
        self.assertEqual(row["traded_value"], Decimal("12000.50"))
        self.assertEqual(row["turnover_unit"], "INR")
        self.assertEqual(row["isin"], "INE002A01018")
        self.assertEqual(len(row["source_record_key"]), 64)

    def test_nsefo_preserves_both_expiry_fields_and_contract_metadata(self):
        row = IMPORTER.map_source_row(
            "NSEFO", date(2026, 1, 1), {
                "INSTRUMENT": "OPTSTK", "SYMBOL": "ABCAPITAL", "EXPIRY_DT": "27-Jan-2026",
                "EXPIRY_DT_FINAL": "2026-01-27", "STRIKE_PR": "280.00", "OPTION_TYP": "PE",
                "OPEN": "0.10", "HIGH": "0.10", "LOW": "0.10", "CLOSE": "0.10",
                "SETTLE_PR": "0.05", "CONTRACTS": "1", "VAL_INLAKH": "8.6831",
                "OPEN_INT": "18600", "CHG_IN_OI": "0", "TIMESTAMP": "01-JAN-2026",
            }, "jan.zip", "20260101_NSEFO.csv", "batch-2", "ingested",
        )

        self.assertEqual(row["instrument_type"], "OPTSTK")
        self.assertEqual(row["expiry_dt"], datetime(2026, 1, 27))
        self.assertEqual(row["expiry_dt_final"], datetime(2026, 1, 27))
        self.assertEqual(row["settle_price"], Decimal("0.05"))
        self.assertEqual(row["contracts"], Decimal("1"))
        self.assertEqual(row["turnover_unit"], "INR_LAKH")
        self.assertEqual(row["open_interest"], Decimal("18600"))

    def test_bse_quoted_name_and_blank_tdcloindi_are_preserved(self):
        row = IMPORTER.map_source_row(
            "BSE", date(2026, 1, 1), {
                "SC_CODE": "500002", "SC_NAME": "ABB INDIA LIMITED", "SC_GROUP": "A", "SC_TYPE": "STK",
                "OPEN": "5173.1", "HIGH": "5192", "LOW": "5145.55", "CLOSE": "5175.65",
                "LAST": "5184", "PREVCLOSE": "5170.3", "NO_TRADES": "710", "NO_OF_SHRS": "3659",
                "NET_TURNOV": "18914167", "TDCLOINDI": "",
            }, "jan.zip", "20260101_BSE.csv", "batch-3", "ingested",
        )

        self.assertEqual(row["exchange_code"], "BSE")
        self.assertEqual(row["security_code"], "500002")
        self.assertEqual(row["security_name"], "ABB INDIA LIMITED")
        self.assertEqual(row["volume"], Decimal("3659"))
        self.assertEqual(row["turnover_unit"], "INR")
        self.assertIsNone(row["tdcloindi"])

    def test_key_is_deterministic_for_normalized_numeric_formatting(self):
        first = IMPORTER._record_key("NSEFO", (date(2026, 1, 1), Decimal("280.00")))
        second = IMPORTER._record_key("NSEFO", (date(2026, 1, 1), Decimal("280")))
        self.assertEqual(first, second)

    def test_stream_parser_accepts_quoted_csv_and_validates_row_dates(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["BSE"])
        row = '500002,"ABB INDIA, LIMITED",A,STK,1,2,1,2,2,1,5,10,20,0'
        with make_archive("20260101_BSE.csv", f"{headers}\n{row}\n") as archive:
            parsed = list(IMPORTER.iter_member_rows(archive, "20260101_BSE.csv", "jan.zip", "run", "now"))
        self.assertEqual(parsed[0][1]["security_name"], "ABB INDIA, LIMITED")
        self.assertEqual(parsed[0][0], 2)

        nse_headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        nse_row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with make_archive("20260101_NSE.csv", f"{nse_headers}\n{nse_row}\n") as archive:
            with self.assertRaisesRegex(IMPORTER.BhavcopyRowError, "does not match member trade date"):
                list(IMPORTER.iter_member_rows(archive, "20260101_NSE.csv", "jan.zip", "run", "now"))

    def test_stream_parser_rejects_header_and_numeric_errors(self):
        with make_archive("20260101_NSE.csv", "SYMBOL,SERIES\nRELIANCE,EQ\n") as archive:
            with self.assertRaisesRegex(ValueError, "Unexpected NSE header"):
                list(IMPORTER.iter_member_rows(archive, "20260101_NSE.csv", "jan.zip", "run", "now"))

        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        row = "RELIANCE,EQ,not-a-number,2,1,2,2,1,10,20,01-Jan-2026,5,ISIN"
        with make_archive("20260101_NSE.csv", f"{headers}\n{row}\n") as archive:
            with self.assertRaisesRegex(IMPORTER.BhavcopyRowError, "Invalid numeric OPEN"):
                list(IMPORTER.iter_member_rows(archive, "20260101_NSE.csv", "jan.zip", "run", "now"))

    def test_extracts_selected_member_and_retry_reuses_editable_staged_csv(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", f"{headers}\n{row}\n")

            extracted, failures = IMPORTER.extract_selected_members(
                [(archive_path, "20260102_NSE.csv")], data_dir / ".extracted"
            )
            self.assertEqual(failures, [])
            self.assertEqual(len(extracted), 1)
            staged_path = extracted[0][2]
            self.assertTrue(staged_path.is_file())
            self.assertEqual(staged_path.read_text(encoding="utf-8"), f"{headers}\n{row}\n")

            corrected_row = row.replace(",1,2,1,2,2,1,10,20,", ",7,8,7,8,8,7,10,20,")
            staged_path.write_text(f"{headers}\n{corrected_row}\n", encoding="utf-8")
            reused, reuse_failures = IMPORTER.extract_selected_members(
                [(archive_path, "20260102_NSE.csv")], data_dir / ".extracted", reuse_existing=True
            )

            self.assertEqual(reuse_failures, [])
            self.assertEqual(reused[0][2], staged_path)
            parsed = list(IMPORTER.iter_member_rows(staged_path, "20260102_NSE.csv", "202601.zip", "run", "now"))
            self.assertEqual(len(parsed), 1)
            self.assertEqual(parsed[0][1]["open_price"], Decimal("7"))

    def test_import_retry_uses_corrected_staged_csv_instead_of_bad_zip_member(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["BSE"])
        bad_row = "500002,ABB,A,STK,1,2,1,2,2,1,0))}*,10,20,0"
        corrected_row = "500002,ABB,A,STK,1,2,1,2,2,1,0,10,20,0"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202604.zip"
            member = "20260425_BSE.csv"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(member, f"{headers}\n{bad_row}\n")
            staged_path = data_dir / ".bhavcopy-extracted" / archive_path.name / member
            staged_path.parent.mkdir(parents=True)
            staged_path.write_text(f"{headers}\n{corrected_row}\n", encoding="utf-8")

            original_stdin = sys.stdin
            sys.stdin = io.StringIO(json.dumps([{"archive": archive_path.name, "member": member}]))
            output = io.StringIO()
            try:
                with redirect_stdout(output):
                    result = IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir), members_stdin=True, archive=None,
                        from_date=None, to_date=None, apply=False, batch_size=1000,
                        reuse_extracted=True,
                    ))
            finally:
                sys.stdin = original_stdin

        self.assertEqual(result, 0)
        self.assertIn('"stage":"extracted"', output.getvalue())
        self.assertIn('"rowsParsed":1', output.getvalue())

    def test_retry_extraction_reports_missing_staged_csv_without_silently_replacing_it(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", "unused")

            extracted, failures = IMPORTER.extract_selected_members(
                [(archive_path, "20260102_NSE.csv")], data_dir / ".extracted", reuse_existing=True
            )

        self.assertEqual(extracted, [])
        self.assertEqual(len(failures), 1)
        self.assertIn("staged CSV is missing", failures[0])

    def test_archive_listing_returns_only_unambiguous_root_members_with_valid_dates(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", "headers\n")
                archive.writestr("nested/20260102_BSE.csv", "headers\n")
                archive.writestr("20260230_NSEFO.csv", "headers\n")
            listing = IMPORTER.list_archive_members(data_dir)

        self.assertEqual(listing["errors"], [])
        self.assertEqual(listing["members"], [{
            "archive": "202601.zip",
            "member": "20260102_NSE.csv",
            "tradeDate": "2026-01-02",
            "dataset": "NSE",
        }])

    def test_weekend_member_dates_include_saturday_and_sunday_only(self):
        archive_path = Path("202604.zip")
        members = [
            (archive_path, "20260424_NSE.csv"),
            (archive_path, "20260425_BSE.csv"),
            (archive_path, "20260425_NSEFO.csv"),
            (archive_path, "20260426_BSE.csv"),
        ]
        self.assertEqual(IMPORTER.get_weekend_member_dates(members), ["2026-04-25", "2026-04-26"])

    def test_apply_refuses_weekend_members_before_extracting_without_confirmation(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202604.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260425_BSE.csv", "not read because confirmation is missing")
                archive.writestr("20260426_BSE.csv", "not read because confirmation is missing")

            original_stdin = sys.stdin
            sys.stdin = io.StringIO(json.dumps([
                {"archive": archive_path.name, "member": "20260425_BSE.csv"},
                {"archive": archive_path.name, "member": "20260426_BSE.csv"},
            ]))
            try:
                with self.assertRaisesRegex(ValueError, "2026-04-25, 2026-04-26.*--confirm-weekend-members"):
                    IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir), members_stdin=True, archive=None,
                        from_date=None, to_date=None, apply=True, batch_size=1000,
                    ))
            finally:
                sys.stdin = original_stdin

            self.assertFalse((data_dir / ".bhavcopy-extracted").exists())

    def test_apply_with_weekend_confirmation_continues_to_preflight(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202604.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260425_NSE.csv", "SYMBOL,SERIES\nRELIANCE,EQ\n")

            original_stdin = sys.stdin
            sys.stdin = io.StringIO(json.dumps([
                {"archive": archive_path.name, "member": "20260425_NSE.csv"},
            ]))
            output = io.StringIO()
            errors = io.StringIO()
            try:
                with redirect_stdout(output), redirect_stderr(errors):
                    result = IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir), members_stdin=True, archive=None,
                        from_date=None, to_date=None, apply=True, batch_size=1000,
                        confirm_weekend_members=True,
                    ))
            finally:
                sys.stdin = original_stdin

        self.assertEqual(result, 1)
        self.assertIn('"phase":"preflight"', output.getvalue())
        self.assertIn("PREFLIGHT FAILED", errors.getvalue())
        self.assertNotIn("explicit confirmation", errors.getvalue())

    def test_exact_member_filter_and_dry_run_progress_use_only_selected_pair(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", f"{headers}\n{row}\n")
                archive.writestr("20260102_BSE.csv", "not selected\n")

            selected = IMPORTER.selected_members(
                data_dir,
                exact_members={("202601.zip", "20260102_NSE.csv")},
            )
            self.assertEqual(selected, [(archive_path, "20260102_NSE.csv")])

            original_stdin = sys.stdin
            sys.stdin = io.StringIO(json.dumps([{"archive": "202601.zip", "member": "20260102_NSE.csv"}]))
            output = io.StringIO()
            try:
                with redirect_stdout(output):
                    result = IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir),
                        members_stdin=True,
                        archive=None,
                        from_date=None,
                        to_date=None,
                        apply=False,
                        batch_size=1000,
                    ))
            finally:
                sys.stdin = original_stdin

        events = [json.loads(line) for line in output.getvalue().splitlines() if line.startswith('{')]
        member_events = [event for event in events if event.get("type") == "bhavcopy_progress" and event.get("event") == "member"]
        self.assertEqual(result, 0)
        self.assertEqual([event["stage"] for event in member_events], ["extracting", "extracted", "validating", "completed"])
        self.assertEqual(member_events[-1]["rowsParsed"], 1)
        self.assertEqual(member_events[-1]["member"], "20260102_NSE.csv")

    def test_exact_member_selection_rejects_paths_duplicates_and_missing_members(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            with zipfile.ZipFile(data_dir / "202601.zip", "w") as archive:
                archive.writestr("20260102_NSE.csv", "not used by this selection check")

            original_stdin = sys.stdin
            try:
                for payload, expected_error in (
                    ([{"archive": "..\\outside.zip", "member": "20260102_NSE.csv"}], "ZIP basename"),
                    ([{"archive": "202601.zip", "member": "nested/20260102_NSE.csv"}], "CSV basename"),
                    ([
                        {"archive": "202601.zip", "member": "20260102_NSE.csv"},
                        {"archive": "202601.zip", "member": "20260102_NSE.csv"},
                    ], "duplicate"),
                ):
                    sys.stdin = io.StringIO(json.dumps(payload))
                    with self.assertRaisesRegex(ValueError, expected_error):
                        IMPORTER.read_exact_member_selections(data_dir)

                sys.stdin = io.StringIO(json.dumps([{"archive": "202601.zip", "member": "20260103_NSE.csv"}]))
                with self.assertRaisesRegex(ValueError, "no longer available"):
                    IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir), members_stdin=True, archive=None,
                        from_date=None, to_date=None, apply=False, batch_size=1000,
                    ))
            finally:
                sys.stdin = original_stdin

    def test_preflight_progress_reports_validated_and_failed_members(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        valid_row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", f"{headers}\n{valid_row}\n")
                archive.writestr("20260103_NSE.csv", "SYMBOL,SERIES\nRELIANCE,EQ\n")
            output = io.StringIO()
            with redirect_stdout(output):
                failures = IMPORTER.validate_selected_members([
                    (archive_path, "20260102_NSE.csv"),
                    (archive_path, "20260103_NSE.csv"),
                ], 1000)

        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(failures), 1)
        self.assertEqual([event["stage"] for event in events], ["validating", "validated", "validating", "failed"])
        self.assertIn("Unexpected NSE header", events[-1]["error"])

    def test_apply_preflight_failure_blocks_all_oci_writes(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        valid_row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", f"{headers}\n{valid_row}\n")
                archive.writestr("20260105_NSE.csv", "SYMBOL,SERIES\nRELIANCE,EQ\n")

            original_stdin = sys.stdin
            sys.stdin = io.StringIO(json.dumps([
                {"archive": "202601.zip", "member": "20260102_NSE.csv"},
                {"archive": "202601.zip", "member": "20260105_NSE.csv"},
            ]))
            output = io.StringIO()
            errors = io.StringIO()
            try:
                with redirect_stdout(output), redirect_stderr(errors):
                    result = IMPORTER.run_import(SimpleNamespace(
                        data_dir=str(data_dir),
                        members_stdin=True,
                        archive=None,
                        from_date=None,
                        to_date=None,
                        apply=True,
                        batch_size=1000,
                    ))
            finally:
                sys.stdin = original_stdin

        self.assertEqual(result, 1)
        self.assertNotIn('"phase":"loading"', output.getvalue())
        self.assertIn("OCI writes were not started", errors.getvalue())

    def test_loading_progress_reports_rows_and_persistence_failure(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        row = "RELIANCE,EQ,1,2,1,2,2,1,10,20,02-Jan-2026,5,ISIN"
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            archive_path = data_dir / "202601.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("20260102_NSE.csv", f"{headers}\n{row}\n")

            class Writer:
                def __init__(self, fail=False):
                    self.fail = fail

                def persist_batch(self, batch):
                    return (0, ["test OCI write failure"]) if self.fail else (len(batch), [])

                def count_batch(self, _batch_id):
                    return 0 if self.fail else 1

                def record_audit(self, _audit):
                    pass

            outcomes = []
            events_by_writer = []
            for writer in (Writer(), Writer(fail=True)):
                output = io.StringIO()
                with redirect_stdout(output):
                    outcomes.append(IMPORTER.process_members_for_loading(
                        [(archive_path, "20260102_NSE.csv")], writer, 1000
                    ))
                events_by_writer.append([json.loads(line) for line in output.getvalue().splitlines()])

        self.assertEqual([event["stage"] for event in events_by_writer[0]], ["loading", "completed"])
        self.assertEqual(events_by_writer[0][-1]["rowsWritten"], 1)
        self.assertEqual([event["stage"] for event in events_by_writer[1]], ["loading", "failed"])
        self.assertIn("test OCI write failure", events_by_writer[1][-1]["error"])
        self.assertEqual(outcomes[0][0]["status"], "SUCCESS")
        self.assertNotEqual(outcomes[1][0]["status"], "SUCCESS")

    def test_bse_empty_zero_price_placeholder_is_skipped(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["BSE"])
        placeholder = ",,,,0,0,0,,,,,,,"
        with make_archive("20260425_BSE.csv", f"{headers}\n{placeholder}\n") as archive:
            parsed = list(IMPORTER.iter_member_rows(archive, "20260425_BSE.csv", "apr.zip", "run", "now"))
        self.assertEqual(parsed, [(2, None)])


class FakeCursor:
    def __init__(self, batch_errors=None, schema_rows=None):
        self.batch_errors = batch_errors or []
        self.schema_rows = schema_rows or []
        self.executed = []
        self.closed = False

    def executemany(self, sql, rows, batcherrors=False):
        self.executed.append((sql, rows, batcherrors))

    def getbatcherrors(self):
        return self.batch_errors

    def execute(self, sql, binds=None):
        self.executed.append((sql, binds))

    def fetchall(self):
        return self.schema_rows

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self._cursor

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


class PersistenceTests(unittest.TestCase):
    def test_batch_writer_discards_dead_connection_and_retries_once(self):
        class DisconnectedError(Exception):
            full_code = "DPY-1001"

        class DisconnectedCursor(FakeCursor):
            def executemany(self, _sql, _rows, batcherrors=False):
                raise DisconnectedError("DPY-1001: not connected to database")

        class FakeDatabase:
            def __init__(self):
                self.disconnected = FakeConnection(DisconnectedCursor())
                self.reconnected = FakeConnection(FakeCursor())
                self.connections = [self.disconnected, self.reconnected]
                self.dropped = []

            @contextmanager
            def connection(self):
                connection = self.connections.pop(0)
                try:
                    yield connection
                except DisconnectedError:
                    self.dropped.append(connection)
                    raise

        database = FakeDatabase()
        writer = IMPORTER.OracleBhavcopyWriter(database)

        committed, errors = writer.persist_batch([{"row": 1}])

        self.assertEqual((committed, errors), (1, []))
        self.assertEqual(database.dropped, [database.disconnected])
        self.assertEqual(database.reconnected.commits, 1)

    def test_batch_writer_retries_dpy4011_after_connection_is_dropped(self):
        class DisconnectedError(Exception):
            full_code = "DPY-4011"

        class DisconnectedCursor(FakeCursor):
            def executemany(self, _sql, _rows, batcherrors=False):
                raise DisconnectedError("DPY-4011: the database or network closed the connection")

        class FakeDatabase:
            def __init__(self):
                self.disconnected = FakeConnection(DisconnectedCursor())
                self.reconnected = FakeConnection(FakeCursor())
                self.connections = [self.disconnected, self.reconnected]
                self.dropped = []

            @contextmanager
            def connection(self):
                connection = self.connections.pop(0)
                try:
                    yield connection
                except DisconnectedError:
                    self.dropped.append(connection)
                    raise

        database = FakeDatabase()
        writer = IMPORTER.OracleBhavcopyWriter(database)

        committed, errors = writer.persist_batch([{"row": 1}])

        self.assertEqual((committed, errors), (1, []))
        self.assertEqual(database.dropped, [database.disconnected])
        self.assertEqual(database.reconnected.commits, 1)

    def test_database_context_drops_dpy1001_connection_from_pool(self):
        class FakeConnection:
            def __init__(self):
                self.closed = False

            def close(self):
                self.closed = True

        class FakePool:
            def __init__(self):
                self.connection = FakeConnection()
                self.dropped = []

            def acquire(self):
                return self.connection

            def drop(self, connection):
                self.dropped.append(connection)

        class DisconnectedError(Exception):
            full_code = "DPY-1001"

        helper_path = MODULE_PATH.with_name("oracle_lakehouse_db.py")
        helper_spec = importlib.util.spec_from_file_location("oracle_lakehouse_db_test", helper_path)
        helper = importlib.util.module_from_spec(helper_spec)
        sys.modules[helper_spec.name] = helper
        original_driver = sys.modules.get("oracledb")
        sys.modules["oracledb"] = SimpleNamespace()
        try:
            helper_spec.loader.exec_module(helper)
        finally:
            if original_driver is None:
                del sys.modules["oracledb"]
            else:
                sys.modules["oracledb"] = original_driver

        database = object.__new__(helper.OracleLakehouseDB)
        pool = FakePool()
        database._pool = pool

        with self.assertRaises(DisconnectedError):
            with database.connection():
                raise DisconnectedError("DPY-1001: not connected to database")

        self.assertEqual(pool.dropped, [pool.connection])
        self.assertFalse(pool.connection.closed)

    def test_database_context_drops_dpy4011_connection_from_pool(self):
        class FakeConnection:
            def __init__(self):
                self.closed = False

            def close(self):
                self.closed = True

        class FakePool:
            def __init__(self):
                self.connection = FakeConnection()
                self.dropped = []

            def acquire(self):
                return self.connection

            def drop(self, connection):
                self.dropped.append(connection)

        class DisconnectedError(Exception):
            full_code = "DPY-4011"

        helper_path = MODULE_PATH.with_name("oracle_lakehouse_db.py")
        helper_spec = importlib.util.spec_from_file_location("oracle_lakehouse_db_dpy4011_test", helper_path)
        helper = importlib.util.module_from_spec(helper_spec)
        sys.modules[helper_spec.name] = helper
        original_driver = sys.modules.get("oracledb")
        sys.modules["oracledb"] = SimpleNamespace()
        try:
            helper_spec.loader.exec_module(helper)
        finally:
            if original_driver is None:
                del sys.modules["oracledb"]
            else:
                sys.modules["oracledb"] = original_driver

        database = object.__new__(helper.OracleLakehouseDB)
        pool = FakePool()
        database._pool = pool

        with self.assertRaises(DisconnectedError):
            with database.connection():
                raise DisconnectedError("DPY-4011: the database or network closed the connection")

        self.assertEqual(pool.dropped, [pool.connection])
        self.assertFalse(pool.connection.closed)

    def test_schema_check_rejects_missing_or_incompatible_columns(self):
        cursor = FakeCursor(schema_rows=[("SOURCE_RECORD_KEY", "NUMBER", "N")])
        with self.assertRaisesRegex(ValueError, "schema is incompatible"):
            IMPORTER.validate_oracle_schema(cursor)

    def test_schema_check_requires_the_deterministic_key_as_the_primary_key(self):
        columns = [
            (name, data_type, "N" if name == "SOURCE_RECORD_KEY" else "Y")
            for name, data_type in IMPORTER.EXPECTED_COLUMN_TYPES.items()
        ]
        audit_columns = [
            (name, data_type, "N" if name == "RUN_ID" else "Y")
            for name, data_type in IMPORTER.EXPECTED_AUDIT_COLUMN_TYPES.items()
        ]

        class SchemaCursor:
            def __init__(self):
                self.responses = [columns, [], audit_columns, [("RUN_ID",)]]

            def execute(self, _sql, _binds):
                pass

            def fetchall(self):
                return self.responses.pop(0)

        with self.assertRaisesRegex(ValueError, "must be the non-null single-column primary key"):
            IMPORTER.validate_oracle_schema(SchemaCursor())

    def test_compatible_schema_passes_column_and_primary_key_checks(self):
        columns = [
            (name, data_type, "N" if name == "SOURCE_RECORD_KEY" else "Y")
            for name, data_type in IMPORTER.EXPECTED_COLUMN_TYPES.items()
        ]
        audit_columns = [
            (name, data_type, "N" if name == "RUN_ID" else "Y")
            for name, data_type in IMPORTER.EXPECTED_AUDIT_COLUMN_TYPES.items()
        ]

        class SchemaCursor:
            def __init__(self):
                self.responses = [columns, [("SOURCE_RECORD_KEY",)], audit_columns, [("RUN_ID",)]]

            def execute(self, _sql, _binds):
                pass

            def fetchall(self):
                return self.responses.pop(0)

        self.assertIsNone(IMPORTER.validate_oracle_schema(SchemaCursor()))

    def test_batch_commit_reports_partial_success(self):
        cursor = FakeCursor(batch_errors=[SimpleNamespace(offset=1, message="invalid number")])
        connection = FakeConnection(cursor)

        class FakeDatabase:
            @contextmanager
            def connection(self):
                yield connection

        writer = IMPORTER.OracleBhavcopyWriter(FakeDatabase())

        committed, errors = writer.persist_batch([{"row": 1}, {"row": 2}, {"row": 3}])

        self.assertEqual(committed, 2)
        self.assertEqual(errors, ["row offset 1: invalid number"])
        self.assertEqual(connection.commits, 1)
        self.assertEqual(connection.rollbacks, 0)
        self.assertTrue(cursor.executed[0][2])

    def test_process_member_audits_verified_row_count_and_partial_batch(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        rows = [
            f"SYM{i},EQ,1,2,1,2,2,1,10,20,01-Jan-2026,5,ISIN" for i in range(3)
        ]
        archive = make_archive("20260101_NSE.csv", f"{headers}\n" + "\n".join(rows) + "\n")

        class Writer:
            def __init__(self):
                self.persist_calls = 0
                self.audit = None

            def persist_batch(self, batch):
                self.persist_calls += 1
                if self.persist_calls == 1:
                    return len(batch) - 1, ["row offset 1: test failure"]
                return len(batch), []

            def count_batch(self, _batch_id):
                return 2

            def record_audit(self, audit):
                self.audit = audit

        writer = Writer()
        with archive:
            outcome = IMPORTER.process_member(archive, "jan.zip", "20260101_NSE.csv", writer, 2)

        self.assertEqual(outcome["status"], "PARTIAL")
        self.assertEqual(outcome["rows_written"], 2)
        self.assertEqual(writer.audit["rows_written"], 2)
        self.assertEqual(writer.audit["target_table"], "RAW_NSE_BSE_BHAVCOPY")

    def test_process_member_does_not_count_batch_error_as_a_failed_row(self):
        headers = ",".join(IMPORTER.DATASET_HEADERS["NSE"])
        rows = [
            f"SYM{i},EQ,1,2,1,2,2,1,10,20,12-Mar-2026,5,ISIN" for i in range(2)
        ]
        archive = make_archive("20260312_NSE.csv", f"{headers}\n" + "\n".join(rows) + "\n")

        class Writer:
            def __init__(self):
                self.audit = None

            def persist_batch(self, _batch):
                raise RuntimeError("DPY-4011: the database or network closed the connection")

            def count_batch(self, _batch_id):
                return 0

            def record_audit(self, audit):
                self.audit = audit

        writer = Writer()
        with archive:
            outcome = IMPORTER.process_member(archive, "march.zip", "20260312_NSE.csv", writer, 2)

        self.assertEqual(outcome["status"], "PARTIAL")
        self.assertEqual(outcome["failed_rows"], 2)


if __name__ == "__main__":
    unittest.main()