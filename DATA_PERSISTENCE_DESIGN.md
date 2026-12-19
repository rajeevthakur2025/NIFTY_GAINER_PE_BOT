# NIFTY Gainer PE Bot - Market Data Persistence Design

## 1. Required Grants (schemaSetup.sql)

Run as SYS/DBA:
```sql
-- Core privileges
GRANT CREATE SESSION TO nifty_gainer_pe;
GRANT CREATE TABLE TO nifty_gainer_pe;
GRANT CREATE VIEW TO nifty_gainer_pe;
GRANT CREATE MATERIALIZED VIEW TO nifty_gainer_pe;
GRANT CREATE SEQUENCE TO nifty_gainer_pe;
GRANT CREATE TRIGGER TO nifty_gainer_pe;
GRANT CREATE PROCEDURE TO nifty_gainer_pe;
GRANT CREATE TYPE TO nifty_gainer_pe;
GRANT CREATE SYNONYM TO nifty_gainer_pe;

-- Optional (if needed)
-- GRANT CREATE TABLESPACE TO nifty_gainer_pe;
-- GRANT CTXAPP TO nifty_gainer_pe;           -- Oracle Text
-- GRANT JSON_DEVELOPER_ROLE TO nifty_gainer_pe;  -- Oracle 21c+

-- Quotas
ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON users;
-- ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON indx;      -- separate index tablespace
-- ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON data_large; -- large data tablespace

-- Application role
CREATE ROLE nifty_gainer_app_role;
GRANT nifty_gainer_app_role TO nifty_gainer_pe;

-- After schema creation (run as app user or DBA):
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.instruments TO nifty_gainer_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.candles TO nifty_gainer_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.ticks TO nifty_gainer_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.option_chain_snapshots TO nifty_gainer_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.open_contracts TO nifty_gainer_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.corporate_actions TO nifty_gainer_app_role;
GRANT SELECT ON nifty_gainer_pe.market_calendar TO nifty_gainer_app_role;
GRANT SELECT, INSERT ON nifty_gainer_pe.data_ingestion_log TO nifty_gainer_app_role;
GRANT SELECT ON nifty_gainer_pe.mv_daily_ohlcv TO nifty_gainer_app_role;
GRANT SELECT ON nifty_gainer_pe.mv_option_iv_surface TO nifty_gainer_app_role;
```

---

## 2. Implementation Summary

### Files Created
| File | Purpose |
|------|---------|
| `src/db/schemaSetup.sql` | DBA script - creates user, grants, role, quotas |
| `src/db/marketDataSchema.sql` | Legacy app schema for instruments, candles, ticks, and related entities |
| `src/db/marketDataTypes.ts` | TypeScript interfaces for the legacy market-data entities |
| `src/db/oracleLakehouseDb.ts` | Legacy DAO and current OCI raw-table persistence |
| `scripts/import_nse_bse_bhavcopy.py` | Streaming import of NSE/BSE bhavcopy ZIP members into OCI raw tables |

### What's Implemented
1. **Dedicated schema** `nifty_gainer_pe` - isolates app data
2. **Complete table set** for all market data types
3. **Type-safe TypeScript** layer matching Oracle schema
4. **DAO methods** for CRUD + analytics
5. **Audit logging** for every ingestion operation
6. **Materialized views** for common analytical queries

---

## 3. Data Persistence Logic

### 3.1 Instruments Master Data
```typescript
// Source: NSE symbol master, MStock instrument list
// Frequency: Daily refresh / on startup
await db.bulkUpsertInstruments(instrumentList);
// MERGE INTO nifty_gainer_pe.instruments
// - Upserts by (symbol, exchange, segment)
// - Tracks: Nifty50/500 flags, lot size, tick size
// - Derivatives linked via underlying_symbol + expiry + strike
```

### 3.2 Historic Candles (OHLCV)
```typescript
// Source: MStock WebSocket (live) + REST API (backfill)
// Frequency: Real-time for incomplete, batch for complete
const candles: CandleInput[] = [
  { instrumentId, timeframe: '5m', openPrice, highPrice, lowPrice, closePrice, 
    volume, vwap, oi, oiChange, timestamp, isComplete: true, source: 'MSTOCK' }
];
await db.upsertCandlesNew(candles);
// MERGE INTO nifty_gainer_pe.candles
// - Upserts by (instrument_id, timeframe, timestamp)
// - Partitioned by month for performance
// - is_complete flag distinguishes live vs closed candles
```

### 3.3 Tick Data (Optional High-Freq)
```typescript
// Source: MStock WebSocket every tick
// Frequency: Every trade/quote update (thousands/sec)
const ticks: TickInput[] = [
  { instrumentId, price, volume, bidPrice, askPrice, bidQty, askQty, oi, timestamp }
];
await db.insertTicks(ticks);
// INSERT INTO nifty_gainer_pe.ticks (append-only)
// - No upsert - pure time-series
// - Indexed by (instrument_id, timestamp DESC)
// - Retention: configurable (default 7-30 days)
```

### 3.4 NSE/BSE Bhavcopy (Exchange EOD ZIPs)

Use the local `scripts/import_nse_bse_bhavcopy.py` importer for daily NSE cash (`NSE_EQ`), NSE derivatives (`NSE_FO`), and BSE cash (`BSE_EQ`) CSV members. It streams directly from ZIP archives and merges deterministic SHA-256 source keys into `RAW_NSE_BSE_BHAVCOPY`; it does not use or create the retired `nifty_gainer_pe.bhavcopy` table.

The dedicated raw schema keeps exchange-specific fields, both NSEFO expiry columns, BSE security metadata and `TDCLOINDI`, and source archive/member provenance. `traded_value` is paired with `turnover_unit`: NSE cash and BSE values use `INR`, while `VAL_INLAKH` remains `INR_LAKH`. The importer commits bounded batches and records one member-level outcome in `RAW_INGESTION_RUNS`.

### 3.5 Option Chain Snapshots
```typescript
// Source: MStock option chain API / WebSocket
// Frequency: Every 1-5 minutes during market hours
const snapshots: OptionChainSnapshotInput[] = [
  { underlyingSymbol: 'NIFTY', expiryDate, strikePrice, optionType: 'CE',
    iv, delta, gamma, theta, vega,
    lastPrice, bidPrice, askPrice, bidQty, askQty, volume, oi, oiChange, oiChangePct, vwap,
    snapshotTime: new Date(), source: 'MSTOCK' }
];
await db.upsertOptionChainSnapshots(snapshots);
// MERGE INTO nifty_gainer_pe.option_chain_snapshots
// - Upserts by (underlying, expiry, strike, option_type, snapshot_time)
// - Stores Greeks + full market snapshot
// - Enables IV surface analysis, Greeks tracking
```

### 3.6 Open Contracts / Positions
```typescript
// Source: Strategy engine (breakout scanner, paper trading)
// Frequency: On position open/close/update
await db.upsertOpenContract({
  instrumentId, quantity, avgEntryPrice, currentPrice, unrealizedPnl,
  realizedPnl, strategyName: 'breakout_scanner_v1', entryTime: new Date(), isActive: true
});
// MERGE INTO nifty_gainer_pe.open_contracts
// - One active row per instrument (is_active = 1)
// - Updates: current_price, unrealized_pnl on mark-to-market
// - Close: set is_active = 0, realized_pnl
```

### 3.7 Corporate Actions
```typescript
// Source: NSE corporate actions API / manual entry
// Frequency: As announced (T-1 to T+1)
await db.upsertCorporateAction({
  symbol: 'RELIANCE', exDate: '2026-01-15', actionType: 'SPLIT',
  ratioNumerator: 1, ratioDenominator: 2  // 1:2 split
});
// Used by: Price adjustment logic for historical data
```

### 3.8 Ingestion Audit Log
```typescript
// Automatic - called by all ingestion methods
await db.logIngestion({
  tableName: 'candles', operation: 'MERGE',
  recordsProcessed: 5000, recordsInserted: 100, recordsUpdated: 4900, recordsFailed: 0,
  startTime, endTime: new Date(), status: 'SUCCESS', source: 'MSTOCK_API'
});
// INSERT INTO nifty_gainer_pe.data_ingestion_log
// - Full audit trail for debugging/monitoring
// - Tracks: table, operation, counts, timing, errors
```

---

## 4. Technical & Logical Flow

### 4.1 Architecture Overview
```
┌─────────────────────────────────────────────────────────────────┐
│                    DATA SOURCES                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │ MStock WS    │  │ MStock REST  │  │ NSE/BSE ZIPs │          │
│  │ (ticks,      │  │ (candles,    │  │ (EOD CSV)    │          │
│  │  option chain)│  │  instruments)│  │              │          │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘          │
└─────────┼─────────────────┼─────────────────┼──────────────────┘
          │                 │                 │
          ▼                 ▼                 ▼
┌─────────────────────────────────────────────────────────────────┐
│            INGESTION LAYER (TypeScript + local Python)           │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  OracleLakehouseDb (oracleLakehouseDb.ts)                │   │
│  │  • Connection pooling (oracledb thin mode)               │   │
│  │  • MERGE upserts (idempotent, handles replays)           │   │
│  │  • Batch executeMany for throughput                      │   │
│  │  • Auto-commit per batch                                 │   │
│  │  • OutFormat: OBJECT for TypeScript mapping              │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Python importer streams ZIP rows to RAW_NSE_BSE_BHAVCOPY│   │
│  │  with replay-safe keys and per-member audit results       │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────┬───────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│              ORACLE DATABASE (nifty_gainer_pe schema)           │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐            │
│  │ Instruments  │ │ Candles      │ │ Ticks        │            │
│  │ (master)     │ │ (partitioned)│ │ (append-only)│            │
│  └──────────────┘ └──────────────┘ └──────────────┘            │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐            │
│  │ NSE/BSE Raw  │ │ Option Chain │ │ Open Contracts│           │
│  │ Bhavcopy     │ │ (snapshots)  │ │ (positions)  │            │
│  └──────────────┘ └──────────────┘ └──────────────┘            │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐            │
│  │ Corp Actions │ │ Market Cal   │ │ Ingestion Log│            │
│  └──────────────┘ └──────────────┘ └──────────────┘            │
│  ┌──────────────┐ ┌──────────────┐                             │
│  │ MV Daily     │ │ MV IV Surface│                             │
│  │ OHLCV        │ │              │                             │
│  └──────────────┘ └──────────────┘                             │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    CONSUMERS                                    │
│  • Breakout Scanner (reads candles, instruments)               │
│  • Paper Trading Monitor (reads/writes open_contracts)         │
│  • Backtest Engine (reads verified market-data sources)        │
│  • Analytics Dashboard (reads MVs, option chain)               │
│  • Risk Engine (reads open_contracts, corporate_actions)       │
└─────────────────────────────────────────────────────────────────┘
```

### 4.2 Data Flow Details

#### Candle Ingestion Flow (Live)
```
MStock WebSocket
       │
       ▼
┌──────────────────┐
│ Tick Aggregator  │ ── 1m → 5m → 15m → 30m → 1h (timeframe rollup)
│ (in-memory)      │
└────────┬─────────┘
         │ on candle close
         ▼
┌──────────────────┐
│ CandleInput[]    │  ── map MStock format → CandleInput
│ Builder          │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ db.upsertCandles │  ── MERGE INTO nifty_gainer_pe.candles
│ New(candles)     │     ON (instrument_id, timeframe, timestamp)
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Ingestion Log    │  ── INSERT INTO data_ingestion_log
└──────────────────┘
```

#### NSE/BSE Bhavcopy Ingestion Flow (Local ZIP Batch)
```
Monthly archive in data/NSE_BSE_BHAVCOPY
       │
       ▼
┌──────────────────┐
│ ZIP member scan  │ ── NSE, NSEFO, BSE daily CSV members
│ no extraction    │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Python importer  │ ── validates headers, dates, numeric fields
│ streaming rows   │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Normalized rows  │ ── default commit batch size 1000
│ with source key  │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ OCI MERGE        │ ── RAW_NSE_BSE_BHAVCOPY
│ (batch)          │     ON (source_record_key)
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Ingestion Log    │ ── tracks success/fail per batch
└──────────────────┘
```

#### Option Chain Flow (Intraday)
```
MStock Option Chain API (polling every 60s)
       │
       ▼
┌──────────────────┐
│ Snapshot Builder │ ── computes Greeks if not provided
│ (IV, Delta, etc) │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ OptionChainSnap- │
│ shotInput[]      │
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ db.upsertOption- │
│ ChainSnapshots   │
└────────┬─────────┘
         │
         ▼
    [MV Refresh]    ── DBMS_MVIEW.REFRESH('mv_option_iv_surface') hourly
```

### 4.3 Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **Bhavcopy source keys** | SHA-256 keys make ZIP replay idempotent without nullable composite-key columns |
| **MERGE upserts** | Idempotent - safe to replay, handles late/out-of-order data |
| **executeMany batches** | 10-100x faster than single inserts; reduces round-trips |
| **Schema-qualified tables** | Multi-tenant ready, clear ownership, security isolation |
| **Partitioned candles** | Monthly partitions = fast time-range scans, easy purge |
| **Append-only ticks** | Immutable time-series; no updates needed |
| **Materialized views** | Pre-compute daily OHLCV & IV surface for dashboards |
| **Ingestion log table** | Full observability - debug missing data, track SLA |
| **Soft-delete contracts** | `is_active` flag preserves history for P&L analysis |
| **Corporate actions table** | Enables price-adjusted historical queries |

### 4.4 Retention & Maintenance

```sql
-- Candle partitioning (auto-drop old partitions)
ALTER TABLE nifty_gainer_pe.candles 
  DROP PARTITION FOR (TO_DATE('2024-01-01','YYYY-MM-DD'));

-- Tick data purge (run daily)
DELETE FROM nifty_gainer_pe.ticks 
WHERE timestamp < SYSDATE - 30;

-- Ingestion log purge (keep 90 days)
DELETE FROM nifty_gainer_pe.data_ingestion_log 
WHERE start_time < SYSDATE - 90;

-- MV refresh schedule
-- Daily: DBMS_MVIEW.REFRESH('nifty_gainer_pe.mv_daily_ohlcv');
-- Hourly: DBMS_MVIEW.REFRESH('nifty_gainer_pe.mv_option_iv_surface');
```

---

## 5. Next Steps

### Immediate (Week 1)
1. **Run schemaSetup.sql** as DBA → creates user/schema
2. **Run marketDataSchema.sql** as app user → creates all objects
3. **Test connection** with `getOracleLakehouseDb().healthCheck()`
4. **Verify grants** by running a test upsert/select

### Short-term (Week 2-3)
1. **Implement MStock WebSocket → Candle aggregator** (in `src/utils/`)
2. **Validate and import bhavcopy archives** using `scripts/import_nse_bse_bhavcopy.py` after a full dry run and one-member-per-format OCI check
3. **Add Option Chain poller** (MStock API, stores snapshots)
4. **Wire BreakoutScanner to read from candles table** instead of in-memory

### Medium-term (Month 1)
1. **Add partition management** (auto-create monthly partitions)
2. **Build retention jobs** (DBMS_SCHEDULER or cron)
3. **Add monitoring dashboard** (ingestion lag, error rates, data freshness)
4. **Implement price adjustment** using corporate_actions for backtests

### Long-term
1. **Add TimescaleDB/ClickHouse** for analytics if Oracle costs high
2. **Implement CDC** for real-time replication to analytics store
3. **Add data quality checks** (gap detection, outlier alerts)