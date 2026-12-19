---
sessionId: session-261217-154903-kmm9
---

# Requirements

### Overview & Goals
Improve **Data Downloader → Bhavcopy Import** so users can choose individual dated CSV files inside the server’s ZIP archives and watch each selected file progress through validation and OCI loading.

### Functional Requirements
- List recognized dated members grouped by archive, with trade date and dataset (NSE, NSEFO, BSE); allow selecting individual members and selecting/clearing all.
- For each selected member, show queued, validating/reading, loading-to-OCI (apply mode), completed, or failed status, with row counts and a concise error where available.
- Keep validation-only mode read-only and preserve the existing rule that all selected members pass preflight before an apply run begins writes.
- Clearly report that CSV data is read from the ZIP stream; no files are extracted to disk.

# Technical Design

### Current Implementation
- `src/components/MStockDataDownloaderTab.tsx` lists ZIP basenames and posts whole-archive selections, then waits for one final response; its loading state is a generic message.
- `server.ts` protects Bhavcopy routes with `requireAuthenticatedSession`; the import route uses `execFile`, buffering importer output until completion.
- `scripts/import_nse_bse_bhavcopy.py` identifies members with `parse_member_name`, streams content via `ZipFile.open`, and validates every selected member before OCI writes. It currently accepts archive/date filters and prints a member summary after processing.
- `src/utils/bhavcopyImport.ts` validates archive basenames and builds CLI arguments; `tests/bhavcopyImport.test.ts` and `tests/test_import_nse_bse_bhavcopy.py` cover selection validation and importer parsing.

### Key Decisions
- Select exact CSV members (`{ archive, member }`) rather than extracting files to disk. This matches the user’s date-file selection request and the importer’s existing streaming model.
- Use an in-memory server job registry with authenticated polling by opaque job ID. This follows the chosen background-job design and lets progress continue to be recorded if the browser temporarily disconnects; jobs are not durable across server restarts.
- Emit structured progress from the importer and update job state as each member moves through preflight and, for apply runs, persistence. Serialize active Bhavcopy writes to avoid competing imports in the same process.

### Proposed Changes
- Extend the authenticated archive listing to return validated dated-member metadata grouped by ZIP; reject invalid or duplicate member selections and revalidate each archive/member pair before starting work.
- Change the import request to create a job and return its ID promptly. Add an authenticated job-status route returning aggregate progress, per-member stage/result, counts, errors, and final output.
- Replace buffered child-process execution with progress-aware process handling; cap retained output and expire completed job records after a bounded retention period.
- Add importer support for exact archive/member filters and structured lifecycle events. Emit explicit preflight, reading-from-archive, OCI-loading, and completion/failure stages while retaining all-members preflight before writes.
- In `MStockDataDownloaderTab.tsx`, render members by date and dataset, poll the job status, and update each row as events are recorded. Keep the existing confirmation before OCI writes.
- Update the Bhavcopy section of `USER_GUIDE.md` to explain per-member selection, status meanings, and server-restart behavior for in-memory jobs.

### Data Models / Contracts
- Start request: `POST /api/mstock/data-downloader/bhavcopy/import` with `{ members: Array<{ archive: string; member: string }>, apply: boolean }`; response: `202 { ok: true, jobId, targetTable }`.
- Poll response: `GET /api/mstock/data-downloader/bhavcopy/jobs/:jobId` returns job state (`queued | running | completed | failed`), overall phase, completed/total counts, and each member’s `archive`, `member`, `tradeDate`, `dataset`, stage/status, row counts, and error.
- Stages distinguish validation/read from loading: validation-only jobs never claim that OCI loading occurred.

### Architecture Diagram
```mermaid
graph LR
UI[Downloader UI] -->|select members and start| API[Authenticated Express API]
API -->|create and poll| JOB[In-memory job registry]
JOB -->|run exact selections| PY[Python ZIP importer]
PY -->|structured member progress| JOB
UI -->|poll job ID| API
API -->|per-member status| UI
PY -->|validated rows| OCI[OCI raw table]
```

### Risks
- In-memory jobs and progress disappear on server restart; report this clearly and keep job retention bounded.
- Apply runs can partially commit after the full preflight succeeds if OCI fails mid-run; show completed/failed member outcomes and preserve idempotent replay behavior.
- Never trust client-supplied paths or member names; accept basenames only and verify each selected member exists in its archive before launching the importer.

# Testing

### Validation Approach
- Extend `tests/bhavcopyImport.test.ts` for exact member selection validation, duplicate/path rejection, and CLI argument generation.
- Extend `tests/test_import_nse_bse_bhavcopy.py` using in-memory ZIP fixtures to verify exact-member filtering and progress events for validation, loading, completion, and failure without extracting files.
- Test job lifecycle and polling responses, including unknown job IDs, Python launch errors, partial member failures, and completed-job expiration.
- Verify the UI’s per-member selection and stage display, then run the project’s relevant TypeScript/Python tests and `git diff --check`.

# Delivery Steps

### ✓ Step 1: Expose dated CSV members and support individual selection
The Bhavcopy panel lists and selects individual dated CSV members grouped under their ZIP archive.

- Extend the Bhavcopy archive-list response in `server.ts` with member name, trade date, and dataset metadata derived from the importer’s naming rules.
- Update `src/components/MStockDataDownloaderTab.tsx` to render grouped member checkboxes and select/clear all members.
- Extend `src/utils/bhavcopyImport.ts` and `tests/bhavcopyImport.test.ts` with safe exact-member selection validation; reject paths, duplicates, unknown members, and excessive selections.

### ✓ Step 2: Add exact-member importer progress and background jobs
Authenticated Bhavcopy imports run as trackable jobs that report validation and OCI progress for each selected CSV member.

- Add exact archive/member filtering and structured progress events to `scripts/import_nse_bse_bhavcopy.py`, preserving stream-from-ZIP processing and all-member preflight before writes.
- Replace the buffered `execFile` flow in `server.ts` with progress-aware child-process handling, a bounded in-memory job registry, an authenticated start response, and an authenticated job-status route.
- Serialize active apply jobs and cover importer events, selection revalidation, job lifecycle, errors, and retention behavior in the Python and TypeScript tests.

### ✓ Step 3: Render per-member status and document the workflow
Users see which date file is being read, validated, loaded, and completed, with counts and errors displayed as the job proceeds.

- Add polling and per-member progress state to `src/components/MStockDataDownloaderTab.tsx`; distinguish validation-only from OCI loading and preserve the apply confirmation.
- Show row counts and final success, partial, or failure results without implying that ZIP members are extracted to disk.
- Update `USER_GUIDE.md` with individual date-file selection, progress labels, the full-preflight guarantee, and the in-memory job behavior.