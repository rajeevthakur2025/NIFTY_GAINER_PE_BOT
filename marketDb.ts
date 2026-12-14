import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { getIstDateStr } from './serverCache';

export type DbDialect = 'sqlite' | 'postgres' | 'oracle';

export const ALLOWED_TABLES = [
  'INSTRUMENTS',
  'SCRIP_MASTER_SNAPSHOT',
  'MARKET_CANDLES',
  'CORPORATE_ACTIONS',
  'INGESTION_RUNS'
] as const;

export type AllowedTable = (typeof ALLOWED_TABLES)[number];

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const CONFIGURED_DB_PATH = process.env.MARKET_DB_PATH
  ? path.resolve(process.cwd(), process.env.MARKET_DB_PATH)
  : path.join(DEFAULT_DB_DIR, 'market_history.db');

export function getDatabasePath(): string {
  return CONFIGURED_DB_PATH;
}

export function getSchemaDDL(dialect: DbDialect): string {
  if (dialect === 'postgres') {
    return `-- ============================================================================
-- PostgreSQL 14+ Schema (Migrated from SQLite Market Candle Vault)
-- All identifiers <= 30 chars, strict ANSI/POSIX types, zero SQLite quirks
-- ============================================================================

CREATE TABLE INSTRUMENTS (
  instrument_id      VARCHAR(64)    NOT NULL,
  exchange_code      VARCHAR(10)    NOT NULL,
  segment_type       VARCHAR(12)    NOT NULL,
  underlying_symbol  VARCHAR(32)    NOT NULL,
  trading_symbol     VARCHAR(64)    NOT NULL,
  option_type        VARCHAR(4),
  strike_price       NUMERIC(14, 4),
  expiry_date        DATE,
  lot_size           INTEGER        NOT NULL DEFAULT 1,
  tick_size          NUMERIC(10, 4) NOT NULL DEFAULT 0.05,
  isin_code          VARCHAR(16),
  is_active          SMALLINT       NOT NULL DEFAULT 1,
  created_at_utc     TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at_utc     TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_instruments PRIMARY KEY (instrument_id),
  CONSTRAINT uq_inst_exch_sym UNIQUE (exchange_code, trading_symbol),
  CONSTRAINT chk_inst_active CHECK (is_active IN (0, 1)),
  CONSTRAINT chk_inst_opt CHECK (option_type IS NULL OR option_type IN ('CE', 'PE'))
);

CREATE INDEX idx_inst_underlying ON INSTRUMENTS (underlying_symbol, expiry_date);

CREATE TABLE SCRIP_MASTER_SNAPSHOT (
  snapshot_date      DATE           NOT NULL,
  broker_source      VARCHAR(16)    NOT NULL,
  exchange_code      VARCHAR(10)    NOT NULL,
  symbol_token       VARCHAR(32)    NOT NULL,
  instrument_id      VARCHAR(64)    NOT NULL,
  lot_size           INTEGER        NOT NULL,
  raw_symbol         VARCHAR(64)    NOT NULL,
  expiry_date        DATE,
  strike_price       NUMERIC(14, 4),
  captured_at_utc    TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_scrip_snap PRIMARY KEY (snapshot_date, broker_source, exchange_code, symbol_token),
  CONSTRAINT fk_snap_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id)
);

CREATE INDEX idx_snap_inst_date ON SCRIP_MASTER_SNAPSHOT (instrument_id, snapshot_date);

-- Optional at scale: PARTITION BY RANGE (trade_date) for yearly/monthly partitions
CREATE TABLE MARKET_CANDLES (
  instrument_id      VARCHAR(64)    NOT NULL,
  timeframe          VARCHAR(8)     NOT NULL,
  candle_ts_ist      VARCHAR(28)    NOT NULL,
  trade_date         DATE           NOT NULL,
  open_price         NUMERIC(14, 4) NOT NULL,
  high_price         NUMERIC(14, 4) NOT NULL,
  low_price          NUMERIC(14, 4) NOT NULL,
  close_price        NUMERIC(14, 4) NOT NULL,
  volume             BIGINT         NOT NULL DEFAULT 0,
  open_interest      BIGINT         NOT NULL DEFAULT 0,
  data_source        VARCHAR(16)    NOT NULL,
  ingested_at_utc    TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_mkt_candles PRIMARY KEY (instrument_id, timeframe, candle_ts_ist),
  CONSTRAINT fk_cand_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id),
  CONSTRAINT chk_cand_ohlc CHECK (high_price >= low_price AND open_price > 0 AND close_price > 0)
);

CREATE INDEX idx_cand_date_tf ON MARKET_CANDLES (trade_date, timeframe);
CREATE INDEX idx_cand_inst_date ON MARKET_CANDLES (instrument_id, trade_date);

CREATE TABLE CORPORATE_ACTIONS (
  action_id          VARCHAR(64)    NOT NULL,
  underlying_symbol  VARCHAR(32)    NOT NULL,
  ex_date            DATE           NOT NULL,
  action_type        VARCHAR(16)    NOT NULL,
  price_factor       NUMERIC(12, 6) NOT NULL DEFAULT 1.0,
  old_lot_size       INTEGER,
  new_lot_size       INTEGER,
  notes              VARCHAR(255),
  created_at_utc     TIMESTAMPTZ    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_corp_actions PRIMARY KEY (action_id)
);

CREATE INDEX idx_corp_sym_date ON CORPORATE_ACTIONS (underlying_symbol, ex_date);

CREATE TABLE INGESTION_RUNS (
  run_id             VARCHAR(64)    NOT NULL,
  trade_date         DATE           NOT NULL,
  data_source        VARCHAR(16)    NOT NULL,
  run_type           VARCHAR(24)    NOT NULL,
  status             VARCHAR(16)    NOT NULL,
  instruments_count  INTEGER        NOT NULL DEFAULT 0,
  candles_written    INTEGER        NOT NULL DEFAULT 0,
  started_at_utc     TIMESTAMPTZ    NOT NULL,
  finished_at_utc    TIMESTAMPTZ,
  details_json       JSONB,
  CONSTRAINT pk_ingest_runs PRIMARY KEY (run_id)
);

CREATE INDEX idx_ingest_date ON INGESTION_RUNS (trade_date, status);
`;
  }

  if (dialect === 'oracle') {
    return `-- ============================================================================
-- Oracle 12c / 19c / 23ai Schema (Migrated from SQLite Market Candle Vault)
-- All identifiers & constraints <= 30 chars, NUMBER/VARCHAR2/TIMESTAMP types
-- ============================================================================

CREATE TABLE INSTRUMENTS (
  instrument_id      VARCHAR2(64)   NOT NULL,
  exchange_code      VARCHAR2(10)   NOT NULL,
  segment_type       VARCHAR2(12)   NOT NULL,
  underlying_symbol  VARCHAR2(32)   NOT NULL,
  trading_symbol     VARCHAR2(64)   NOT NULL,
  option_type        VARCHAR2(4),
  strike_price       NUMBER(14, 4),
  expiry_date        VARCHAR2(10),
  lot_size           NUMBER(10)     DEFAULT 1 NOT NULL,
  tick_size          NUMBER(10, 4)  DEFAULT 0.05 NOT NULL,
  isin_code          VARCHAR2(16),
  is_active          NUMBER(1)      DEFAULT 1 NOT NULL,
  created_at_utc     VARCHAR2(32)   NOT NULL,
  updated_at_utc     VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_instruments PRIMARY KEY (instrument_id),
  CONSTRAINT uq_inst_exch_sym UNIQUE (exchange_code, trading_symbol),
  CONSTRAINT chk_inst_active CHECK (is_active IN (0, 1)),
  CONSTRAINT chk_inst_opt CHECK (option_type IS NULL OR option_type IN ('CE', 'PE'))
);

CREATE INDEX idx_inst_underlying ON INSTRUMENTS (underlying_symbol, expiry_date);

CREATE TABLE SCRIP_MASTER_SNAPSHOT (
  snapshot_date      VARCHAR2(10)   NOT NULL,
  broker_source      VARCHAR2(16)   NOT NULL,
  exchange_code      VARCHAR2(10)   NOT NULL,
  symbol_token       VARCHAR2(32)   NOT NULL,
  instrument_id      VARCHAR2(64)   NOT NULL,
  lot_size           NUMBER(10)     NOT NULL,
  raw_symbol         VARCHAR2(64)   NOT NULL,
  expiry_date        VARCHAR2(10),
  strike_price       NUMBER(14, 4),
  captured_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_scrip_snap PRIMARY KEY (snapshot_date, broker_source, exchange_code, symbol_token),
  CONSTRAINT fk_snap_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id)
);

CREATE INDEX idx_snap_inst_date ON SCRIP_MASTER_SNAPSHOT (instrument_id, snapshot_date);

CREATE TABLE MARKET_CANDLES (
  instrument_id      VARCHAR2(64)   NOT NULL,
  timeframe          VARCHAR2(8)    NOT NULL,
  candle_ts_ist      VARCHAR2(28)   NOT NULL,
  trade_date         VARCHAR2(10)   NOT NULL,
  open_price         NUMBER(14, 4)  NOT NULL,
  high_price         NUMBER(14, 4)  NOT NULL,
  low_price          NUMBER(14, 4)  NOT NULL,
  close_price        NUMBER(14, 4)  NOT NULL,
  volume             NUMBER(19)     DEFAULT 0 NOT NULL,
  open_interest      NUMBER(19)     DEFAULT 0 NOT NULL,
  data_source        VARCHAR2(16)   NOT NULL,
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_mkt_candles PRIMARY KEY (instrument_id, timeframe, candle_ts_ist),
  CONSTRAINT fk_cand_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id),
  CONSTRAINT chk_cand_ohlc CHECK (high_price >= low_price AND open_price > 0 AND close_price > 0)
);

CREATE INDEX idx_cand_date_tf ON MARKET_CANDLES (trade_date, timeframe);
CREATE INDEX idx_cand_inst_date ON MARKET_CANDLES (instrument_id, trade_date);

CREATE TABLE CORPORATE_ACTIONS (
  action_id          VARCHAR2(64)   NOT NULL,
  underlying_symbol  VARCHAR2(32)   NOT NULL,
  ex_date            VARCHAR2(10)   NOT NULL,
  action_type        VARCHAR2(16)   NOT NULL,
  price_factor       NUMBER(12, 6)  DEFAULT 1.0 NOT NULL,
  old_lot_size       NUMBER(10),
  new_lot_size       NUMBER(10),
  notes              VARCHAR2(255),
  created_at_utc     VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_corp_actions PRIMARY KEY (action_id)
);

CREATE INDEX idx_corp_sym_date ON CORPORATE_ACTIONS (underlying_symbol, ex_date);

CREATE TABLE INGESTION_RUNS (
  run_id             VARCHAR2(64)   NOT NULL,
  trade_date         VARCHAR2(10)   NOT NULL,
  data_source        VARCHAR2(16)   NOT NULL,
  run_type           VARCHAR2(24)   NOT NULL,
  status             VARCHAR2(16)   NOT NULL,
  instruments_count  NUMBER(10)     DEFAULT 0 NOT NULL,
  candles_written    NUMBER(10)     DEFAULT 0 NOT NULL,
  started_at_utc     VARCHAR2(32)   NOT NULL,
  finished_at_utc    VARCHAR2(32),
  details_json       CLOB,
  CONSTRAINT pk_ingest_runs PRIMARY KEY (run_id)
);

CREATE INDEX idx_ingest_date ON INGESTION_RUNS (trade_date, status);
`;
  }

  // Default: SQLite (mirrors PostgreSQL & Oracle constraints/naming cleanly)
  return `-- ============================================================================
-- SQLite 3 Portable Schema (Active Engine: data/market_history.db)
-- Designed for 1:1 migration to PostgreSQL or Oracle (no AUTOINCREMENT/ROWID quirks)
-- ============================================================================

CREATE TABLE IF NOT EXISTS INSTRUMENTS (
  instrument_id      VARCHAR(64)    NOT NULL,
  exchange_code      VARCHAR(10)    NOT NULL,
  segment_type       VARCHAR(12)    NOT NULL,
  underlying_symbol  VARCHAR(32)    NOT NULL,
  trading_symbol     VARCHAR(64)    NOT NULL,
  option_type        VARCHAR(4),
  strike_price       NUMERIC(14, 4),
  expiry_date        VARCHAR(10),
  lot_size           INTEGER        NOT NULL DEFAULT 1,
  tick_size          NUMERIC(10, 4) NOT NULL DEFAULT 0.05,
  isin_code          VARCHAR(16),
  is_active          INTEGER        NOT NULL DEFAULT 1,
  created_at_utc     VARCHAR(32)    NOT NULL,
  updated_at_utc     VARCHAR(32)    NOT NULL,
  CONSTRAINT pk_instruments PRIMARY KEY (instrument_id),
  CONSTRAINT uq_inst_exch_sym UNIQUE (exchange_code, trading_symbol),
  CONSTRAINT chk_inst_active CHECK (is_active IN (0, 1)),
  CONSTRAINT chk_inst_opt CHECK (option_type IS NULL OR option_type IN ('CE', 'PE'))
);

CREATE INDEX IF NOT EXISTS idx_inst_underlying ON INSTRUMENTS (underlying_symbol, expiry_date);

CREATE TABLE IF NOT EXISTS SCRIP_MASTER_SNAPSHOT (
  snapshot_date      VARCHAR(10)    NOT NULL,
  broker_source      VARCHAR(16)    NOT NULL,
  exchange_code      VARCHAR(10)    NOT NULL,
  symbol_token       VARCHAR(32)    NOT NULL,
  instrument_id      VARCHAR(64)    NOT NULL,
  lot_size           INTEGER        NOT NULL,
  raw_symbol         VARCHAR(64)    NOT NULL,
  expiry_date        VARCHAR(10),
  strike_price       NUMERIC(14, 4),
  captured_at_utc    VARCHAR(32)    NOT NULL,
  CONSTRAINT pk_scrip_snap PRIMARY KEY (snapshot_date, broker_source, exchange_code, symbol_token),
  CONSTRAINT fk_snap_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id)
);

CREATE INDEX IF NOT EXISTS idx_snap_inst_date ON SCRIP_MASTER_SNAPSHOT (instrument_id, snapshot_date);

CREATE TABLE IF NOT EXISTS MARKET_CANDLES (
  instrument_id      VARCHAR(64)    NOT NULL,
  timeframe          VARCHAR(8)     NOT NULL,
  candle_ts_ist      VARCHAR(28)    NOT NULL,
  trade_date         VARCHAR(10)    NOT NULL,
  open_price         NUMERIC(14, 4) NOT NULL,
  high_price         NUMERIC(14, 4) NOT NULL,
  low_price          NUMERIC(14, 4) NOT NULL,
  close_price        NUMERIC(14, 4) NOT NULL,
  volume             BIGINT         NOT NULL DEFAULT 0,
  open_interest      BIGINT         NOT NULL DEFAULT 0,
  data_source        VARCHAR(16)    NOT NULL,
  ingested_at_utc    VARCHAR(32)    NOT NULL,
  CONSTRAINT pk_mkt_candles PRIMARY KEY (instrument_id, timeframe, candle_ts_ist),
  CONSTRAINT fk_cand_inst FOREIGN KEY (instrument_id) REFERENCES INSTRUMENTS (instrument_id),
  CONSTRAINT chk_cand_ohlc CHECK (high_price >= low_price AND open_price > 0 AND close_price > 0)
);

CREATE INDEX IF NOT EXISTS idx_cand_date_tf ON MARKET_CANDLES (trade_date, timeframe);
CREATE INDEX IF NOT EXISTS idx_cand_inst_date ON MARKET_CANDLES (instrument_id, trade_date);

CREATE TABLE IF NOT EXISTS CORPORATE_ACTIONS (
  action_id          VARCHAR(64)    NOT NULL,
  underlying_symbol  VARCHAR(32)    NOT NULL,
  ex_date            VARCHAR(10)    NOT NULL,
  action_type        VARCHAR(16)    NOT NULL,
  price_factor       NUMERIC(12, 6) NOT NULL DEFAULT 1.0,
  old_lot_size       INTEGER,
  new_lot_size       INTEGER,
  notes              VARCHAR(255),
  created_at_utc     VARCHAR(32)    NOT NULL,
  CONSTRAINT pk_corp_actions PRIMARY KEY (action_id)
);

CREATE INDEX IF NOT EXISTS idx_corp_sym_date ON CORPORATE_ACTIONS (underlying_symbol, ex_date);

CREATE TABLE IF NOT EXISTS INGESTION_RUNS (
  run_id             VARCHAR(64)    NOT NULL,
  trade_date         VARCHAR(10)    NOT NULL,
  data_source        VARCHAR(16)    NOT NULL,
  run_type           VARCHAR(24)    NOT NULL,
  status             VARCHAR(16)    NOT NULL,
  instruments_count  INTEGER        NOT NULL DEFAULT 0,
  candles_written    INTEGER        NOT NULL DEFAULT 0,
  started_at_utc     VARCHAR(32)    NOT NULL,
  finished_at_utc    VARCHAR(32),
  details_json       TEXT,
  CONSTRAINT pk_ingest_runs PRIMARY KEY (run_id)
);

CREATE INDEX IF NOT EXISTS idx_ingest_date ON INGESTION_RUNS (trade_date, status);
`;
}

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(path.dirname(CONFIGURED_DB_PATH), { recursive: true });
  const db = new DatabaseSync(CONFIGURED_DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(getSchemaDDL('sqlite'));

  // Seed initial reference corporate action (RELIANCE 1:1 bonus + F&O lot adjustment) idempotently
  const nowUtc = new Date().toISOString();
  db.prepare(
    `INSERT INTO CORPORATE_ACTIONS (action_id, underlying_symbol, ex_date, action_type, price_factor, old_lot_size, new_lot_size, notes, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(action_id) DO NOTHING`
  ).run(
    'RELIANCE_2024_10_28_BONUS',
    'RELIANCE',
    '2024-10-28',
    'BONUS',
    0.5,
    250,
    500,
    'Reliance 1:1 bonus issue adjusted unadjusted price ~₹2,600->₹1,300 and F&O lot size 250->500',
    nowUtc
  );

  dbInstance = db;
  return db;
}

export function normalizeExpiryIso(rawExpiry?: string | null): string | null {
  if (!rawExpiry) return null;
  const s = String(rawExpiry).trim().toUpperCase();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const mMon = s.match(/^(\d{1,2})[-\s]?([A-Z]{3})[-\s]?(\d{2,4})$/);
  if (mMon) {
    const day = mMon[1].padStart(2, '0');
    const months: Record<string, string> = {
      JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
      JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
    };
    const mm = months[mMon[2]];
    const yr = mMon[3].length === 2 ? `20${mMon[3]}` : mMon[3];
    if (mm) return `${yr}-${mm}-${day}`;
  }
  const mDmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (mDmy) return `${mDmy[3]}-${mDmy[2]}-${mDmy[1]}`;
  return null;
}

export function inferOptionMeta(tradingSymbol: string, fallbackUnderlying?: string) {
  const sym = String(tradingSymbol || '').trim().toUpperCase();
  const optMatch = sym.match(/^([A-Z0-9&-]+?)(\d{2}[A-Z]{3}\d+|\d{5,6})(\d+(?:\.\d+)?)(CE|PE)$/);
  if (optMatch) {
    return {
      segmentType: sym.startsWith('NIFTY') || sym.startsWith('BANKNIFTY') ? 'OPTIDX' : 'OPTSTK',
      underlyingSymbol: fallbackUnderlying || optMatch[1],
      optionType: optMatch[4] as 'CE' | 'PE',
      strikePrice: Number(optMatch[3])
    };
  }
  const cleanUnder = (fallbackUnderlying || sym.replace(/-EQ$/, '')).toUpperCase();
  return {
    segmentType: sym.endsWith('-EQ') ? 'EQUITY' : 'EQUITY',
    underlyingSymbol: cleanUnder,
    optionType: null,
    strikePrice: null
  };
}

export function makeInstrumentId(exchangeCode: string, tradingSymbol: string): string {
  const exch = String(exchangeCode || 'NSE').trim().toUpperCase();
  const sym = String(tradingSymbol || 'UNKNOWN').trim().toUpperCase();
  return `${exch}:${sym}`.slice(0, 64);
}

function normalizeCandleTimestamp(rawTime: any): { tsIst: string; tradeDate: string } | null {
  const s = String(rawTime ?? '').trim();
  if (!s) return null;

  // Epoch seconds or ms
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    const ms = n < 1e12 ? n * 1000 : n;
    const istIso = new Date(ms + 5.5 * 3600 * 1000).toISOString();
    const tradeDate = istIso.slice(0, 10);
    return { tsIst: `${istIso.slice(0, 19)}+05:30`, tradeDate };
  }

  // ISO or YYYY-MM-DD HH:MM(:SS)
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const tradeDate = isoMatch[1];
    const hhmm = isoMatch[2] || '00:00';
    const ss = isoMatch[3] || '00';
    return { tsIst: `${tradeDate}T${hhmm}:${ss}+05:30`, tradeDate };
  }

  // DD-MM-YYYY HH:MM(:SS)
  const dmyMatch = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?)?/);
  if (dmyMatch) {
    const tradeDate = `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    const hhmm = dmyMatch[4] || '00:00';
    const ss = dmyMatch[5] || '00';
    return { tsIst: `${tradeDate}T${hhmm}:${ss}+05:30`, tradeDate };
  }

  return null;
}

export interface ScripRecordInput {
  token: string;
  symbol: string;
  name?: string;
  expiry?: string;
  strike?: number;
  lotSize?: number;
  instrumentType?: string;
  exchange?: string;
}

export function ingestScripMasterRecords(
  records: ScripRecordInput[],
  snapshotDate: string = getIstDateStr(),
  brokerSource: string = 'MSTOCK'
): { instrumentsUpserted: number; snapshotsWritten: number } {
  if (!Array.isArray(records) || records.length === 0) {
    return { instrumentsUpserted: 0, snapshotsWritten: 0 };
  }

  const db = getDb();
  const nowUtc = new Date().toISOString();
  const safeBroker = brokerSource.toUpperCase().slice(0, 16);
  const safeSnapDate = /^\d{4}-\d{2}-\d{2}$/.test(snapshotDate) ? snapshotDate : getIstDateStr();

  const upsertInst = db.prepare(`
    INSERT INTO INSTRUMENTS (
      instrument_id, exchange_code, segment_type, underlying_symbol, trading_symbol,
      option_type, strike_price, expiry_date, lot_size, tick_size, isin_code,
      is_active, created_at_utc, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
    ON CONFLICT(instrument_id) DO UPDATE SET
      lot_size = excluded.lot_size,
      expiry_date = COALESCE(excluded.expiry_date, INSTRUMENTS.expiry_date),
      strike_price = COALESCE(excluded.strike_price, INSTRUMENTS.strike_price),
      is_active = 1,
      updated_at_utc = excluded.updated_at_utc
  `);

  const upsertSnap = db.prepare(`
    INSERT INTO SCRIP_MASTER_SNAPSHOT (
      snapshot_date, broker_source, exchange_code, symbol_token, instrument_id,
      lot_size, raw_symbol, expiry_date, strike_price, captured_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(snapshot_date, broker_source, exchange_code, symbol_token) DO UPDATE SET
      instrument_id = excluded.instrument_id,
      lot_size = excluded.lot_size,
      raw_symbol = excluded.raw_symbol,
      expiry_date = excluded.expiry_date,
      strike_price = excluded.strike_price,
      captured_at_utc = excluded.captured_at_utc
  `);

  let instrumentsUpserted = 0;
  let snapshotsWritten = 0;

  db.exec('BEGIN');
  try {
    for (const r of records) {
      const token = String(r.token || '').trim();
      const tradingSymbol = String(r.symbol || '').trim().toUpperCase();
      if (!token || !tradingSymbol) continue;

      const exch = String(r.exchange || 'NFO').trim().toUpperCase().slice(0, 10);
      const instrumentId = makeInstrumentId(exch, tradingSymbol);
      const inferred = inferOptionMeta(tradingSymbol, r.name);
      const expiryIso = normalizeExpiryIso(r.expiry);

      let strikeVal: number | null = typeof r.strike === 'number' && r.strike > 0 ? r.strike : inferred.strikePrice;
      if (strikeVal && exch === 'NFO' && strikeVal > 100000) {
        strikeVal = strikeVal / 100;
      }

      const lotSize = Math.max(1, Math.round(Number(r.lotSize) || 1));
      const segType = String(r.instrumentType || inferred.segmentType || (exch === 'NFO' ? 'OPTSTK' : 'EQUITY'))
        .toUpperCase()
        .slice(0, 12);
      const underlying = String(r.name || inferred.underlyingSymbol || tradingSymbol)
        .toUpperCase()
        .replace(/-EQ$/, '')
        .slice(0, 32);

      upsertInst.run(
        instrumentId,
        exch,
        segType,
        underlying,
        tradingSymbol.slice(0, 64),
        inferred.optionType,
        strikeVal,
        expiryIso,
        lotSize,
        0.05,
        nowUtc,
        nowUtc
      );
      instrumentsUpserted++;

      upsertSnap.run(
        safeSnapDate,
        safeBroker,
        exch,
        token.slice(0, 32),
        instrumentId,
        lotSize,
        tradingSymbol.slice(0, 64),
        expiryIso,
        strikeVal,
        nowUtc
      );
      snapshotsWritten++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { instrumentsUpserted, snapshotsWritten };
}

export interface CandleBatchInput {
  exchange: string;
  token: string;
  tradingSymbol?: string;
  underlyingSymbol?: string;
  timeframe: '1D' | '1M' | '3M' | '5M' | '15M' | '60M';
  dataSource: string;
  candles: Array<any[] | { time: any; open: number; high: number; low: number; close: number; volume?: number; oi?: number }>;
  lotSize?: number;
  expiryDate?: string | null;
  strikePrice?: number | null;
  optionType?: 'CE' | 'PE' | null;
}

export function ingestCandlesBatch(input: CandleBatchInput): { instrumentId: string; candlesWritten: number } {
  if (!Array.isArray(input.candles) || input.candles.length === 0) {
    return { instrumentId: '', candlesWritten: 0 };
  }

  const db = getDb();
  const nowUtc = new Date().toISOString();
  const exch = String(input.exchange || 'NSE').trim().toUpperCase().slice(0, 10);
  const token = String(input.token || '').trim();

  // Try resolving symbol from snapshot if tradingSymbol wasn't provided
  let resolvedSymbol = String(input.tradingSymbol || '').trim().toUpperCase();
  let resolvedLot = Math.max(1, Math.round(Number(input.lotSize) || 1));
  let resolvedExpiry = normalizeExpiryIso(input.expiryDate);
  let resolvedStrike = typeof input.strikePrice === 'number' && input.strikePrice > 0 ? input.strikePrice : null;

  if (!resolvedSymbol && token) {
    const snapRow = db
      .prepare(
        `SELECT raw_symbol, lot_size, expiry_date, strike_price
         FROM SCRIP_MASTER_SNAPSHOT
         WHERE exchange_code = ? AND symbol_token = ?
         ORDER BY snapshot_date DESC LIMIT 1`
      )
      .get(exch, token) as any;
    if (snapRow) {
      resolvedSymbol = String(snapRow.raw_symbol);
      resolvedLot = Number(snapRow.lot_size) || resolvedLot;
      resolvedExpiry = resolvedExpiry || snapRow.expiry_date || null;
      resolvedStrike = resolvedStrike || (snapRow.strike_price ? Number(snapRow.strike_price) : null);
    }
  }

  if (!resolvedSymbol) {
    resolvedSymbol = token ? `${exch}_TOKEN_${token}` : `${exch}_UNKNOWN`;
  }

  const inferred = inferOptionMeta(resolvedSymbol, input.underlyingSymbol);
  const instrumentId = makeInstrumentId(exch, resolvedSymbol);
  const underlying = String(input.underlyingSymbol || inferred.underlyingSymbol || resolvedSymbol)
    .toUpperCase()
    .replace(/-EQ$/, '')
    .slice(0, 32);
  const optionType = input.optionType || inferred.optionType;
  const strikeVal = resolvedStrike || inferred.strikePrice;

  db.exec('BEGIN');
  let written = 0;
  try {
    db.prepare(`
      INSERT INTO INSTRUMENTS (
        instrument_id, exchange_code, segment_type, underlying_symbol, trading_symbol,
        option_type, strike_price, expiry_date, lot_size, tick_size, isin_code,
        is_active, created_at_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
      ON CONFLICT(instrument_id) DO UPDATE SET
        underlying_symbol = CASE WHEN INSTRUMENTS.underlying_symbol LIKE '%_TOKEN_%' THEN excluded.underlying_symbol ELSE INSTRUMENTS.underlying_symbol END,
        lot_size = CASE WHEN excluded.lot_size > 1 THEN excluded.lot_size ELSE INSTRUMENTS.lot_size END,
        updated_at_utc = excluded.updated_at_utc
    `).run(
      instrumentId,
      exch,
      inferred.segmentType,
      underlying,
      resolvedSymbol.slice(0, 64),
      optionType,
      strikeVal,
      resolvedExpiry,
      resolvedLot,
      0.05,
      nowUtc,
      nowUtc
    );

    const upsertCandle = db.prepare(`
      INSERT INTO MARKET_CANDLES (
        instrument_id, timeframe, candle_ts_ist, trade_date,
        open_price, high_price, low_price, close_price,
        volume, open_interest, data_source, ingested_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(instrument_id, timeframe, candle_ts_ist) DO UPDATE SET
        open_price = excluded.open_price,
        high_price = excluded.high_price,
        low_price = excluded.low_price,
        close_price = excluded.close_price,
        volume = excluded.volume,
        open_interest = excluded.open_interest,
        data_source = excluded.data_source,
        ingested_at_utc = excluded.ingested_at_utc
    `);

    const tf = String(input.timeframe || '1D').toUpperCase().slice(0, 8);
    const source = String(input.dataSource || 'MSTOCK').toUpperCase().slice(0, 16);

    for (const raw of input.candles) {
      const tRaw = Array.isArray(raw) ? raw[0] : raw.time;
      const parsedTime = normalizeCandleTimestamp(tRaw);
      if (!parsedTime) continue;

      const o = Number(Array.isArray(raw) ? raw[1] : raw.open);
      const h = Number(Array.isArray(raw) ? raw[2] : raw.high);
      const l = Number(Array.isArray(raw) ? raw[3] : raw.low);
      const c = Number(Array.isArray(raw) ? raw[4] : raw.close);
      const v = Math.max(0, Math.round(Number(Array.isArray(raw) ? raw[5] : raw.volume) || 0));
      const oi = Math.max(0, Math.round(Number(Array.isArray(raw) ? raw[6] : raw.oi) || 0));

      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
      if (o <= 0 || c <= 0 || h < l) continue;

      upsertCandle.run(
        instrumentId,
        tf,
        parsedTime.tsIst,
        parsedTime.tradeDate,
        o,
        h,
        l,
        c,
        v,
        oi,
        source,
        nowUtc
      );
      written++;
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { instrumentId, candlesWritten: written };
}

export function recordIngestionRun(params: {
  tradeDate: string;
  dataSource: string;
  runType: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  instrumentsCount: number;
  candlesWritten: number;
  startedAtUtc?: string;
  details?: Record<string, any>;
}): string {
  const db = getDb();
  const nowUtc = new Date().toISOString();
  const runId = `RUN_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(`
    INSERT INTO INGESTION_RUNS (
      run_id, trade_date, data_source, run_type, status,
      instruments_count, candles_written, started_at_utc, finished_at_utc, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    runId,
    params.tradeDate,
    params.dataSource.toUpperCase().slice(0, 16),
    params.runType.toUpperCase().slice(0, 24),
    params.status,
    params.instrumentsCount,
    params.candlesWritten,
    params.startedAtUtc || nowUtc,
    nowUtc,
    params.details ? JSON.stringify(params.details) : null
  );
  return runId;
}

export function importCacheFolderToDb(): {
  scripFilesProcessed: number;
  candleFilesProcessed: number;
  instrumentsUpserted: number;
  candlesWritten: number;
} {
  const startedAtUtc = new Date().toISOString();
  const scripDir = path.resolve(process.cwd(), 'cache', 'scripmaster');
  const candleDir = path.resolve(process.cwd(), 'cache', 'candles');

  let scripFilesProcessed = 0;
  let candleFilesProcessed = 0;
  let instrumentsUpserted = 0;
  let candlesWritten = 0;

  if (fs.existsSync(scripDir)) {
    const files = fs.readdirSync(scripDir).filter(f => /^scripmaster_\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(scripDir, file), 'utf-8'));
        if (raw && Array.isArray(raw.records) && raw.records.length > 0) {
          const snapDate = String(raw.dateStr || file.slice(12, 22));
          const res = ingestScripMasterRecords(raw.records, snapDate, 'MSTOCK');
          instrumentsUpserted += res.instrumentsUpserted;
          scripFilesProcessed++;
        }
      } catch {
        // skip unreadable cache file
      }
    }
  }

  if (fs.existsSync(candleDir)) {
    const exchanges = fs.readdirSync(candleDir).filter(e => fs.statSync(path.join(candleDir, e)).isDirectory());
    for (const exch of exchanges) {
      const exchPath = path.join(candleDir, exch);
      const tokens = fs.readdirSync(exchPath).filter(t => fs.statSync(path.join(exchPath, t)).isDirectory());
      for (const token of tokens) {
        const tokenPath = path.join(exchPath, token);
        const files = fs.readdirSync(tokenPath).filter(f => f.endsWith('.json'));
        for (const file of files) {
          try {
            const rawCandles = JSON.parse(fs.readFileSync(path.join(tokenPath, file), 'utf-8'));
            if (!Array.isArray(rawCandles) || rawCandles.length === 0) continue;
            const timeframe = file.includes('_1D') ? '1D' : '1M';
            const res = ingestCandlesBatch({
              exchange: exch,
              token,
              timeframe,
              dataSource: 'MSTOCK',
              candles: rawCandles
            });
            candlesWritten += res.candlesWritten;
            candleFilesProcessed++;
          } catch {
            // skip malformed cache file
          }
        }
      }
    }
  }

  recordIngestionRun({
    tradeDate: getIstDateStr(),
    dataSource: 'CACHE_SYNC',
    runType: 'BACKFILL_CACHE',
    status: 'SUCCESS',
    instrumentsCount: instrumentsUpserted,
    candlesWritten,
    startedAtUtc,
    details: { scripFilesProcessed, candleFilesProcessed }
  });

  return { scripFilesProcessed, candleFilesProcessed, instrumentsUpserted, candlesWritten };
}

export function importCsvDailyCandles(
  rows: Array<{
    exchange?: string;
    symbol: string;
    underlying?: string;
    tradeDate: string;
    candleTime?: string;
    timeframe?: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
    openInterest?: number;
    lotSize?: number;
    expiryDate?: string;
    strikePrice?: number;
    optionType?: string;
  }>,
  dataSource = 'MANUAL_CSV'
): { instrumentsCount: number; candlesWritten: number } {
  const startedAtUtc = new Date().toISOString();
  const grouped = new Map<string, { meta: any; candles: any[] }>();

  for (const r of rows) {
    const symbol = String(r.symbol || '').trim().toUpperCase();
    const tradeDate = String(r.tradeDate || '').trim();
    if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) continue;
    const exch = String(r.exchange || (/(CE|PE|FUT)$/.test(symbol) ? 'NFO' : 'NSE')).trim().toUpperCase();
    const tf = String(r.timeframe || '1D').trim().toUpperCase() as '1D' | '1M' | '5M' | '15M';
    const key = `${exch}::${symbol}::${tf}`;

    if (!grouped.has(key)) {
      grouped.set(key, {
        meta: {
          exchange: exch,
          token: symbol,
          tradingSymbol: symbol,
          underlyingSymbol: r.underlying,
          timeframe: tf,
          dataSource,
          lotSize: r.lotSize,
          expiryDate: r.expiryDate,
          strikePrice: r.strikePrice,
          optionType: r.optionType === 'CE' || r.optionType === 'PE' ? r.optionType : null
        },
        candles: []
      });
    }
    const ts = r.candleTime && /^\d{2}:\d{2}/.test(r.candleTime) ? `${tradeDate} ${r.candleTime}` : `${tradeDate} 15:30`;
    grouped.get(key)!.candles.push([
      ts,
      Number(r.open),
      Number(r.high),
      Number(r.low),
      Number(r.close),
      Number(r.volume || 0),
      Number(r.openInterest || 0)
    ]);
  }

  let candlesWritten = 0;
  for (const group of grouped.values()) {
    const res = ingestCandlesBatch({ ...group.meta, candles: group.candles });
    candlesWritten += res.candlesWritten;
  }

  recordIngestionRun({
    tradeDate: getIstDateStr(),
    dataSource,
    runType: 'CSV_IMPORT',
    status: candlesWritten > 0 ? 'SUCCESS' : 'PARTIAL',
    instrumentsCount: grouped.size,
    candlesWritten,
    startedAtUtc
  });

  return { instrumentsCount: grouped.size, candlesWritten };
}

export function getDbStats() {
  const db = getDb();
  const dbPath = getDatabasePath();
  const fileSizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;

  const counts = {
    instruments: (db.prepare('SELECT COUNT(*) AS c FROM INSTRUMENTS').get() as any)?.c ?? 0,
    snapshots: (db.prepare('SELECT COUNT(*) AS c FROM SCRIP_MASTER_SNAPSHOT').get() as any)?.c ?? 0,
    candles: (db.prepare('SELECT COUNT(*) AS c FROM MARKET_CANDLES').get() as any)?.c ?? 0,
    corporateActions: (db.prepare('SELECT COUNT(*) AS c FROM CORPORATE_ACTIONS').get() as any)?.c ?? 0,
    ingestionRuns: (db.prepare('SELECT COUNT(*) AS c FROM INGESTION_RUNS').get() as any)?.c ?? 0
  };

  const rangeRow = db
    .prepare('SELECT MIN(trade_date) AS minDate, MAX(trade_date) AS maxDate FROM MARKET_CANDLES')
    .get() as any;

  const byTimeframe = db
    .prepare(
      `SELECT timeframe, data_source AS dataSource, COUNT(*) AS candleCount,
              MIN(trade_date) AS minDate, MAX(trade_date) AS maxDate
       FROM MARKET_CANDLES
       GROUP BY timeframe, data_source
       ORDER BY candleCount DESC`
    )
    .all();

  const recentRuns = db
    .prepare(
      `SELECT run_id, trade_date, data_source, run_type, status, instruments_count, candles_written, started_at_utc, finished_at_utc
       FROM INGESTION_RUNS
       ORDER BY started_at_utc DESC
       LIMIT 15`
    )
    .all();

  const corporateActions = db
    .prepare(
      `SELECT action_id, underlying_symbol, ex_date, action_type, price_factor, old_lot_size, new_lot_size, notes
       FROM CORPORATE_ACTIONS
       ORDER BY ex_date DESC
       LIMIT 20`
    )
    .all();

  return {
    dbPath,
    fileSizeBytes,
    counts,
    dateRange: { minDate: rangeRow?.minDate || null, maxDate: rangeRow?.maxDate || null },
    byTimeframe,
    recentRuns,
    corporateActions
  };
}

export function queryStoredInstruments(params: {
  search?: string;
  exchange?: string;
  segment?: string;
  limit?: number;
}) {
  const db = getDb();
  const conditions: string[] = [];
  const args: any[] = [];

  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim().toUpperCase()}%`;
    conditions.push('(i.trading_symbol LIKE ? OR i.underlying_symbol LIKE ? OR i.instrument_id LIKE ?)');
    args.push(q, q, q);
  }
  if (params.exchange && params.exchange.trim()) {
    conditions.push('i.exchange_code = ?');
    args.push(params.exchange.trim().toUpperCase());
  }
  if (params.segment && params.segment.trim()) {
    conditions.push('i.segment_type = ?');
    args.push(params.segment.trim().toUpperCase());
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(500, Math.max(1, Number(params.limit) || 100));

  return db
    .prepare(
      `SELECT i.instrument_id, i.exchange_code, i.segment_type, i.underlying_symbol, i.trading_symbol,
              i.option_type, i.strike_price, i.expiry_date, i.lot_size, i.updated_at_utc,
              COUNT(c.candle_ts_ist) AS stored_candles,
              MIN(c.trade_date) AS first_date,
              MAX(c.trade_date) AS last_date
       FROM INSTRUMENTS i
       LEFT JOIN MARKET_CANDLES c ON c.instrument_id = i.instrument_id
       ${whereSql}
       GROUP BY i.instrument_id
       ORDER BY stored_candles DESC, i.updated_at_utc DESC
       LIMIT ?`
    )
    .all(...args, safeLimit);
}

export function queryStoredCandles(params: {
  symbol?: string;
  underlying?: string;
  timeframe?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}) {
  const db = getDb();
  const conditions: string[] = [];
  const args: any[] = [];

  if (params.symbol && params.symbol.trim()) {
    conditions.push('(i.trading_symbol LIKE ? OR c.instrument_id = ?)');
    args.push(`%${params.symbol.trim().toUpperCase()}%`, params.symbol.trim().toUpperCase());
  }
  if (params.underlying && params.underlying.trim()) {
    conditions.push('i.underlying_symbol = ?');
    args.push(params.underlying.trim().toUpperCase());
  }
  if (params.timeframe && params.timeframe.trim()) {
    conditions.push('c.timeframe = ?');
    args.push(params.timeframe.trim().toUpperCase());
  }
  if (params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)) {
    conditions.push('c.trade_date >= ?');
    args.push(params.startDate);
  }
  if (params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)) {
    conditions.push('c.trade_date <= ?');
    args.push(params.endDate);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(1000, Math.max(1, Number(params.limit) || 200));

  return db
    .prepare(
      `SELECT c.instrument_id, i.exchange_code, i.trading_symbol, i.underlying_symbol, i.lot_size,
              c.timeframe, c.trade_date, c.candle_ts_ist,
              c.open_price, c.high_price, c.low_price, c.close_price,
              c.volume, c.open_interest, c.data_source
       FROM MARKET_CANDLES c
       INNER JOIN INSTRUMENTS i ON i.instrument_id = c.instrument_id
       ${whereSql}
       ORDER BY c.trade_date DESC, c.candle_ts_ist DESC
       LIMIT ?`
    )
    .all(...args, safeLimit);
}

function sqlLiteral(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function csvCell(val: any): string {
  if (val === null || val === undefined) return '';
  let s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportPortableTable(
  table: AllowedTable,
  format: 'sql' | 'csv',
  limit = 5000
): { contentType: string; filename: string; content: string; rowCount: number } {
  const db = getDb();
  const safeLimit = Math.min(50000, Math.max(1, Number(limit) || 5000));

  // Table name strictly validated against ALLOWED_TABLES before building query
  let rows: any[] = [];
  if (table === 'INSTRUMENTS') {
    rows = db.prepare('SELECT * FROM INSTRUMENTS ORDER BY instrument_id LIMIT ?').all(safeLimit);
  } else if (table === 'SCRIP_MASTER_SNAPSHOT') {
    rows = db.prepare('SELECT * FROM SCRIP_MASTER_SNAPSHOT ORDER BY snapshot_date DESC, symbol_token LIMIT ?').all(safeLimit);
  } else if (table === 'MARKET_CANDLES') {
    rows = db.prepare('SELECT * FROM MARKET_CANDLES ORDER BY trade_date DESC, candle_ts_ist DESC LIMIT ?').all(safeLimit);
  } else if (table === 'CORPORATE_ACTIONS') {
    rows = db.prepare('SELECT * FROM CORPORATE_ACTIONS ORDER BY ex_date DESC LIMIT ?').all(safeLimit);
  } else if (table === 'INGESTION_RUNS') {
    rows = db.prepare('SELECT * FROM INGESTION_RUNS ORDER BY started_at_utc DESC LIMIT ?').all(safeLimit);
  }

  if (format === 'csv') {
    const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
    const lines = cols.length > 0
      ? [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))]
      : ['-- No rows in table'];
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: `${table.toLowerCase()}.csv`,
      content: lines.join('\n'),
      rowCount: rows.length
    };
  }

  const header = `-- ANSI SQL Portable INSERT Export for ${table} (${rows.length} rows)\n-- Compatible with SQLite, PostgreSQL, and Oracle\n\n`;
  if (rows.length === 0) {
    return {
      contentType: 'application/sql; charset=utf-8',
      filename: `${table.toLowerCase()}_data.sql`,
      content: `${header}-- Table is currently empty.\n`,
      rowCount: 0
    };
  }

  const cols = Object.keys(rows[0]);
  const colList = cols.join(', ');
  const stmts = rows.map(
    r => `INSERT INTO ${table} (${colList}) VALUES (${cols.map(c => sqlLiteral(r[c])).join(', ')});`
  );
  return {
    contentType: 'application/sql; charset=utf-8',
    filename: `${table.toLowerCase()}_data.sql`,
    content: header + stmts.join('\n') + '\n',
    rowCount: rows.length
  };
}
