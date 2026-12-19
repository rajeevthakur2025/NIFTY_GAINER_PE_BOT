-- ============================================================================
-- Oracle Cloud Autonomous Database (OCI) — RAW / Bronze Landing Tables
-- Run as your OCI application user (or click "Create Raw Tables in OCI" in UI)
-- ============================================================================

CREATE TABLE RAW_MSTOCK_SCRIP_MASTER (
  snapshot_date      VARCHAR2(10)   NOT NULL,
  broker_source      VARCHAR2(24)   NOT NULL,
  exchange_code      VARCHAR2(12)   NOT NULL,
  symbol_token       VARCHAR2(32)   NOT NULL,
  trading_symbol     VARCHAR2(64)   NOT NULL,
  instrument_name    VARCHAR2(200),
  segment_type       VARCHAR2(16),
  instrument_type    VARCHAR2(16),
  underlying_symbol  VARCHAR2(32),
  expiry_date        VARCHAR2(16),
  strike_price       NUMBER(14, 4),
  lot_size           NUMBER(10)     DEFAULT 1 NOT NULL,
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_raw_scrip PRIMARY KEY (snapshot_date, broker_source, exchange_code, symbol_token)
);

CREATE INDEX idx_raw_scrip_sym ON RAW_MSTOCK_SCRIP_MASTER (trading_symbol, exchange_code);

CREATE TABLE RAW_MSTOCK_CANDLES (
  exchange_code      VARCHAR2(12)   NOT NULL,
  symbol_token       VARCHAR2(32)   NOT NULL,
  trading_symbol     VARCHAR2(64)   NOT NULL,
  underlying_symbol  VARCHAR2(32),
  timeframe          VARCHAR2(16)   NOT NULL,
  candle_ts_ist      VARCHAR2(32)   NOT NULL,
  trade_date         VARCHAR2(10)   NOT NULL,
  open_price         NUMBER(14, 4)  NOT NULL,
  high_price         NUMBER(14, 4)  NOT NULL,
  low_price          NUMBER(14, 4)  NOT NULL,
  close_price        NUMBER(14, 4)  NOT NULL,
  volume             NUMBER(20)     DEFAULT 0 NOT NULL,
  open_interest      NUMBER(20)     DEFAULT 0 NOT NULL,
  lot_size           NUMBER(10)     DEFAULT 1,
  data_source        VARCHAR2(32)   NOT NULL,
  batch_id           VARCHAR2(64),
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_raw_candles PRIMARY KEY (exchange_code, symbol_token, timeframe, candle_ts_ist)
);

CREATE INDEX idx_raw_cand_date_tf ON RAW_MSTOCK_CANDLES (trade_date, timeframe);
CREATE INDEX idx_raw_cand_sym_tf ON RAW_MSTOCK_CANDLES (trading_symbol, timeframe, trade_date);

CREATE TABLE RAW_MSTOCK_OHLC (
  exchange_code      VARCHAR2(12)   NOT NULL,
  symbol_token       VARCHAR2(32)   NOT NULL,
  trading_symbol     VARCHAR2(64)   NOT NULL,
  underlying_symbol  VARCHAR2(32),
  trade_date         VARCHAR2(10)   NOT NULL,
  open_price         NUMBER(14, 4)  NOT NULL,
  high_price         NUMBER(14, 4)  NOT NULL,
  low_price          NUMBER(14, 4)  NOT NULL,
  close_price        NUMBER(14, 4)  NOT NULL,
  lot_size           NUMBER(10)     DEFAULT 1,
  data_source        VARCHAR2(32)   NOT NULL,
  batch_id           VARCHAR2(64),
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_raw_ohlc PRIMARY KEY (exchange_code, symbol_token, trade_date)
);

CREATE INDEX idx_raw_ohlc_date ON RAW_MSTOCK_OHLC (trade_date, trading_symbol);

CREATE TABLE RAW_MSTOCK_QUOTES (
  quote_id           VARCHAR2(64)   NOT NULL,
  exchange_code      VARCHAR2(12)   NOT NULL,
  symbol_token       VARCHAR2(32)   NOT NULL,
  trading_symbol     VARCHAR2(64)   NOT NULL,
  quote_mode         VARCHAR2(16)   NOT NULL,
  ltp                NUMBER(14, 4),
  open_price         NUMBER(14, 4),
  high_price         NUMBER(14, 4),
  low_price          NUMBER(14, 4),
  close_price        NUMBER(14, 4),
  volume             NUMBER(20)     DEFAULT 0,
  quote_ts_ist       VARCHAR2(32),
  raw_payload_json   CLOB,
  data_source        VARCHAR2(32)   NOT NULL,
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_raw_quotes PRIMARY KEY (quote_id)
);

CREATE INDEX idx_raw_quotes_sym ON RAW_MSTOCK_QUOTES (trading_symbol, ingested_at_utc);

CREATE TABLE RAW_NSE_BSE_BHAVCOPY (
  source_record_key  VARCHAR2(64)   NOT NULL,
  exchange_code      VARCHAR2(8)    NOT NULL,
  source_dataset     VARCHAR2(16)   NOT NULL,
  trade_date         DATE           NOT NULL,
  symbol             VARCHAR2(64),
  series             VARCHAR2(16),
  instrument_type    VARCHAR2(16),
  security_code      VARCHAR2(16),
  security_name      VARCHAR2(200),
  security_group     VARCHAR2(16),
  security_type      VARCHAR2(16),
  expiry_dt          DATE,
  expiry_dt_final    DATE,
  strike_price       NUMBER(18, 6),
  option_type        VARCHAR2(8),
  open_price         NUMBER(20, 6),
  high_price         NUMBER(20, 6),
  low_price          NUMBER(20, 6),
  close_price        NUMBER(20, 6),
  last_price         NUMBER(20, 6),
  prev_close         NUMBER(20, 6),
  settle_price       NUMBER(20, 6),
  volume             NUMBER(22),
  traded_value       NUMBER(24, 6),
  turnover_unit      VARCHAR2(16),
  trade_count        NUMBER(20),
  contracts          NUMBER(20),
  open_interest      NUMBER(22),
  change_in_oi       NUMBER(22),
  isin               VARCHAR2(20),
  source_timestamp   VARCHAR2(32),
  tdcloindi          VARCHAR2(64),
  source_file        VARCHAR2(255)  NOT NULL,
  source_member      VARCHAR2(128)  NOT NULL,
  batch_id           VARCHAR2(64)   NOT NULL,
  ingested_at_utc    VARCHAR2(32)   NOT NULL,
  CONSTRAINT pk_raw_nse_bse_bhavcopy PRIMARY KEY (source_record_key)
);

CREATE INDEX idx_raw_bhav_date_src ON RAW_NSE_BSE_BHAVCOPY (trade_date, exchange_code, source_dataset);
CREATE INDEX idx_raw_bhav_symbol_date ON RAW_NSE_BSE_BHAVCOPY (symbol, trade_date);
CREATE INDEX idx_raw_bhav_code_date ON RAW_NSE_BSE_BHAVCOPY (security_code, trade_date);

CREATE TABLE RAW_INGESTION_RUNS (
  run_id             VARCHAR2(64)   NOT NULL,
  trade_date         VARCHAR2(10)   NOT NULL,
  data_source        VARCHAR2(32)   NOT NULL,
  run_type           VARCHAR2(32)   NOT NULL,
  target_table       VARCHAR2(32)   NOT NULL,
  status             VARCHAR2(16)   NOT NULL,
  instruments_count  NUMBER(10)     DEFAULT 0 NOT NULL,
  rows_written       NUMBER(12)     DEFAULT 0 NOT NULL,
  started_at_utc     VARCHAR2(32)   NOT NULL,
  finished_at_utc    VARCHAR2(32),
  details_json       CLOB,
  CONSTRAINT pk_raw_runs PRIMARY KEY (run_id)
);

CREATE INDEX idx_raw_runs_date ON RAW_INGESTION_RUNS (trade_date, status);
