-- Oracle Market Data Schema for NIFTY Gainer PE Bot
-- Run as app user: sqlplus nifty_gainer_pe/pass@db @marketDataSchema.sql
-- Or as DBA with schema prefix: sqlplus sys/pass@db as sysdba @marketDataSchema.sql
-- (Uncomment ALTER SESSION below if running as DBA)

-- ALTER SESSION SET CURRENT_SCHEMA = nifty_gainer_pe;

-- ============================================
-- 1. INSTRUMENT MASTER (Equity + Derivatives)
-- ============================================
CREATE TABLE nifty_gainer_pe.instruments (
    instrument_id          NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    symbol                 VARCHAR2(50) NOT NULL,
    name                   VARCHAR2(200),
    exchange               VARCHAR2(20) NOT NULL,           -- NSE, BSE
    segment                VARCHAR2(20) NOT NULL,           -- EQ, FO, CDS
    instrument_type        VARCHAR2(20) NOT NULL,           -- EQ, FUT, CE, PE
    underlying_symbol      VARCHAR2(50),                    -- For derivatives
    expiry_date            DATE,                            -- For derivatives
    strike_price           NUMBER(18,2),                    -- For options
    option_type            VARCHAR2(2),                     -- CE, PE
    lot_size               NUMBER(10),                      -- Market lot
    tick_size              NUMBER(10,4),                    -- Minimum price movement
    is_active              NUMBER(1) DEFAULT 1 CHECK (is_active IN (0,1)),
    is_nifty50             NUMBER(1) DEFAULT 0 CHECK (is_nifty50 IN (0,1)),
    is_nifty500            NUMBER(1) DEFAULT 0 CHECK (is_nifty500 IN (0,1)),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_instrument_symbol UNIQUE (symbol, exchange, segment)
);

CREATE INDEX idx_instruments_underlying ON nifty_gainer_pe.instruments(underlying_symbol, expiry_date);
CREATE INDEX idx_instruments_active ON nifty_gainer_pe.instruments(is_active, segment);
CREATE INDEX idx_instruments_nifty50 ON nifty_gainer_pe.instruments(is_nifty50) WHERE is_nifty50 = 1;
CREATE INDEX idx_instruments_nifty500 ON nifty_gainer_pe.instruments(is_nifty500) WHERE is_nifty500 = 1;


-- ============================================
-- 2. HISTORIC CANDLE DATA (OHLCV)
-- ============================================
CREATE TABLE nifty_gainer_pe.candles (
    candle_id              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    instrument_id          NUMBER NOT NULL REFERENCES nifty_gainer_pe.instruments(instrument_id),
    timeframe              VARCHAR2(10) NOT NULL,           -- 1m, 5m, 15m, 30m, 1h, 1d, 1w
    open_price             NUMBER(18,4) NOT NULL,
    high_price             NUMBER(18,4) NOT NULL,
    low_price              NUMBER(18,4) NOT NULL,
    close_price            NUMBER(18,4) NOT NULL,
    volume                 NUMBER(20) DEFAULT 0,
    vwap                   NUMBER(18,4),
    oi                     NUMBER(20),                      -- Open Interest (for derivatives)
    oi_change              NUMBER(20),                      -- OI change from prev candle
    timestamp              TIMESTAMP NOT NULL,              -- Candle start time
    is_complete            NUMBER(1) DEFAULT 1 CHECK (is_complete IN (0,1)),
    source                 VARCHAR2(20) DEFAULT 'MSTOCK',   -- MSTOCK, NSE, YAHOO
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_candle UNIQUE (instrument_id, timeframe, timestamp)
);

-- Partition by month for performance (Oracle 12c+)
-- ALTER TABLE candles PARTITION BY RANGE (timestamp) INTERVAL (NUMTOYMINTERVAL(1,'MONTH'))
--   (PARTITION p0 VALUES LESS THAN (TO_DATE('2024-01-01','YYYY-MM-DD')));

CREATE INDEX idx_candles_instrument_time ON nifty_gainer_pe.candles(instrument_id, timeframe, timestamp DESC);
CREATE INDEX idx_candles_timeframe_time ON nifty_gainer_pe.candles(timeframe, timestamp DESC);
CREATE INDEX idx_candles_incomplete ON nifty_gainer_pe.candles(is_complete) WHERE is_complete = 0;


-- ============================================
-- 3. TICK DATA (High-frequency, optional)
-- ============================================
CREATE TABLE nifty_gainer_pe.ticks (
    tick_id                NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    instrument_id          NUMBER NOT NULL REFERENCES nifty_gainer_pe.instruments(instrument_id),
    price                  NUMBER(18,4) NOT NULL,
    volume                 NUMBER(20) NOT NULL,
    bid_price              NUMBER(18,4),
    ask_price              NUMBER(18,4),
    bid_qty                NUMBER(20),
    ask_qty                NUMBER(20),
    oi                     NUMBER(20),
    timestamp              TIMESTAMP NOT NULL,
    source                 VARCHAR2(20) DEFAULT 'MSTOCK',
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_ticks_instrument_time ON ticks(instrument_id, timestamp DESC);
CREATE INDEX idx_ticks_time ON ticks(timestamp DESC);


-- ============================================
-- 4. BHAVCOPY (NSE End-of-Day Data)
-- ============================================
CREATE TABLE nifty_gainer_pe.bhavcopy (
    bhavcopy_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trade_date             DATE NOT NULL,
    symbol                 VARCHAR2(50) NOT NULL,
    series                 VARCHAR2(10) NOT NULL,           -- EQ, BE, SM, etc.
    open_price             NUMBER(18,4),
    high_price             NUMBER(18,4),
    low_price              NUMBER(18,4),
    close_price            NUMBER(18,4),
    last_price             NUMBER(18,4),
    prev_close             NUMBER(18,4),
    volume                 NUMBER(20),
    value                  NUMBER(20,2),                    -- Turnover in lakhs
    trades                 NUMBER(10),
    isin                   VARCHAR2(20),
    -- Derivatives specific
    instrument_type        VARCHAR2(20),                    -- FUTSTK, OPTSTK, FUTIDX, OPTIDX
    expiry_date            DATE,
    strike_price           NUMBER(18,2),
    option_type            VARCHAR2(2),                     -- CE, PE
    oi                     NUMBER(20),
    oi_change              NUMBER(20),
    underlying             VARCHAR2(50),
    source_file            VARCHAR2(200),                   -- Source filename
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_bhavcopy UNIQUE (trade_date, symbol, series, instrument_type, expiry_date, strike_price, option_type)
);

CREATE INDEX idx_bhavcopy_date ON nifty_gainer_pe.bhavcopy(trade_date DESC);
CREATE INDEX idx_bhavcopy_symbol ON nifty_gainer_pe.bhavcopy(symbol, trade_date DESC);
CREATE INDEX idx_bhavcopy_underlying ON nifty_gainer_pe.bhavcopy(underlying, trade_date DESC);
CREATE INDEX idx_bhavcopy_fno ON nifty_gainer_pe.bhavcopy(instrument_type, expiry_date, trade_date)
  WHERE instrument_type IN ('FUTSTK','OPTSTK','FUTIDX','OPTIDX');


-- ============================================
-- 5. OPTION CHAIN SNAPSHOTS
-- ============================================
CREATE TABLE nifty_gainer_pe.option_chain_snapshots (
    snapshot_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    underlying_symbol      VARCHAR2(50) NOT NULL,
    expiry_date            DATE NOT NULL,
    strike_price           NUMBER(18,2) NOT NULL,
    option_type            VARCHAR2(2) NOT NULL,            -- CE, PE
    instrument_id          NUMBER REFERENCES nifty_gainer_pe.instruments(instrument_id),
    -- Greeks & IV
    iv                     NUMBER(10,4),
    delta                  NUMBER(10,6),
    gamma                  NUMBER(10,6),
    theta                  NUMBER(10,6),
    vega                   NUMBER(10,6),
    -- Market data
    last_price             NUMBER(18,4),
    bid_price              NUMBER(18,4),
    ask_price              NUMBER(18,4),
    bid_qty                NUMBER(20),
    ask_qty                NUMBER(20),
    volume                 NUMBER(20),
    oi                     NUMBER(20),
    oi_change              NUMBER(20),
    oi_change_pct          NUMBER(10,4),
    vwap                   NUMBER(18,4),
    -- Timestamp
    snapshot_time          TIMESTAMP NOT NULL,
    source                 VARCHAR2(20) DEFAULT 'MSTOCK',
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_option_chain UNIQUE (underlying_symbol, expiry_date, strike_price, option_type, snapshot_time)
);

CREATE INDEX idx_option_chain_underlying_expiry ON nifty_gainer_pe.option_chain_snapshots(underlying_symbol, expiry_date, snapshot_time DESC);
CREATE INDEX idx_option_chain_time ON nifty_gainer_pe.option_chain_snapshots(snapshot_time DESC);


-- ============================================
-- 6. OPEN CONTRACTS / POSITIONS TRACKING
-- ============================================
CREATE TABLE nifty_gainer_pe.open_contracts (
    contract_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    instrument_id          NUMBER NOT NULL REFERENCES nifty_gainer_pe.instruments(instrument_id),
    -- Position details
    quantity               NUMBER(20) NOT NULL,             -- +ve long, -ve short
    avg_entry_price        NUMBER(18,4) NOT NULL,
    current_price          NUMBER(18,4),
    unrealized_pnl         NUMBER(18,4),
    realized_pnl           NUMBER(18,4) DEFAULT 0,
    -- Metadata
    strategy_name          VARCHAR2(100),
    entry_time             TIMESTAMP NOT NULL,
    last_update_time       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_active              NUMBER(1) DEFAULT 1 CHECK (is_active IN (0,1)),
    notes                  VARCHAR2(500),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_open_contracts_active ON nifty_gainer_pe.open_contracts(is_active) WHERE is_active = 1;
CREATE INDEX idx_open_contracts_instrument ON nifty_gainer_pe.open_contracts(instrument_id, is_active);


-- ============================================
-- 7. CORPORATE ACTIONS / ADJUSTMENTS
-- ============================================
CREATE TABLE nifty_gainer_pe.corporate_actions (
    action_id              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    symbol                 VARCHAR2(50) NOT NULL,
    ex_date                DATE NOT NULL,
    action_type            VARCHAR2(30) NOT NULL,           -- SPLIT, BONUS, DIVIDEND, MERGER
    ratio_numerator        NUMBER(10),                      -- For splits/bonus
    ratio_denominator      NUMBER(10),
    dividend_amount        NUMBER(10,4),                    -- For dividends
    record_date            DATE,
    description            VARCHAR2(500),
    is_processed           NUMBER(1) DEFAULT 0 CHECK (is_processed IN (0,1)),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_corporate_action UNIQUE (symbol, ex_date, action_type)
);

CREATE INDEX idx_corporate_actions_symbol ON corporate_actions(symbol, ex_date DESC);
CREATE INDEX idx_corporate_actions_unprocessed ON corporate_actions(is_processed) WHERE is_processed = 0;


-- ============================================
-- 8. MARKET CALENDAR / HOLIDAYS
-- ============================================
CREATE TABLE nifty_gainer_pe.market_calendar (
    calendar_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trade_date             DATE NOT NULL,
    exchange               VARCHAR2(20) NOT NULL,           -- NSE, BSE
    is_trading_day         NUMBER(1) DEFAULT 1 CHECK (is_trading_day IN (0,1)),
    session_type           VARCHAR2(20) DEFAULT 'NORMAL',   -- NORMAL, MORNING, EVENING, BLOCK
    description            VARCHAR2(200),
    CONSTRAINT uk_market_calendar UNIQUE (trade_date, exchange)
);

CREATE INDEX idx_market_calendar_date ON nifty_gainer_pe.market_calendar(trade_date DESC, exchange);


-- ============================================
-- 9. DATA QUALITY / INGESTION LOGS
-- ============================================
CREATE TABLE nifty_gainer_pe.data_ingestion_log (
    log_id                 NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name             VARCHAR2(50) NOT NULL,
    operation              VARCHAR2(20) NOT NULL,           -- INSERT, UPDATE, MERGE, DELETE
    records_processed      NUMBER(10) DEFAULT 0,
    records_inserted       NUMBER(10) DEFAULT 0,
    records_updated        NUMBER(10) DEFAULT 0,
    records_failed         NUMBER(10) DEFAULT 0,
    start_time             TIMESTAMP NOT NULL,
    end_time               TIMESTAMP,
    status                 VARCHAR2(20) NOT NULL,           -- SUCCESS, PARTIAL, FAILED
    error_message          VARCHAR2(4000),
    source                 VARCHAR2(50),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_ingestion_log_table_time ON nifty_gainer_pe.data_ingestion_log(table_name, start_time DESC);
CREATE INDEX idx_ingestion_log_status ON nifty_gainer_pe.data_ingestion_log(status);


-- ============================================
-- 10. MATERIALIZED VIEWS FOR ANALYTICS
-- ============================================

-- Daily OHLCV summary per symbol (refresh daily)
CREATE MATERIALIZED VIEW nifty_gainer_pe.mv_daily_ohlcv
BUILD IMMEDIATE
REFRESH FAST ON DEMAND
AS
SELECT
    i.symbol,
    c.timestamp::DATE as trade_date,
    c.timeframe,
    FIRST_VALUE(c.open_price) OVER (PARTITION BY i.instrument_id, c.timeframe, c.timestamp::DATE ORDER BY c.timestamp) as open_price,
    MAX(c.high_price) as high_price,
    MIN(c.low_price) as low_price,
    LAST_VALUE(c.close_price) OVER (PARTITION BY i.instrument_id, c.timeframe, c.timestamp::DATE ORDER BY c.timestamp
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) as close_price,
    SUM(c.volume) as volume,
    AVG(c.vwap) as vwap
FROM nifty_gainer_pe.candles c
JOIN nifty_gainer_pe.instruments i ON c.instrument_id = i.instrument_id
WHERE c.timeframe IN ('1m','5m','15m','30m','1h')
GROUP BY i.symbol, c.timestamp::DATE, c.timeframe;

-- Option chain IV surface (refresh hourly)
CREATE MATERIALIZED VIEW nifty_gainer_pe.mv_option_iv_surface
BUILD IMMEDIATE
REFRESH FAST ON DEMAND
AS
SELECT
    underlying_symbol,
    expiry_date,
    strike_price,
    option_type,
    AVG(iv) as avg_iv,
    MIN(iv) as min_iv,
    MAX(iv) as max_iv,
    COUNT(*) as snapshot_count,
    MAX(snapshot_time) as last_snapshot
FROM nifty_gainer_pe.option_chain_snapshots
WHERE iv IS NOT NULL
GROUP BY underlying_symbol, expiry_date, strike_price, option_type;


-- ============================================
-- 11. SEQUENCES & TRIGGERS FOR AUDIT
-- ============================================

-- Auto-update updated_at timestamp
CREATE OR REPLACE TRIGGER nifty_gainer_pe.trg_instruments_updated
BEFORE UPDATE ON nifty_gainer_pe.instruments
FOR EACH ROW
BEGIN
    :NEW.updated_at := CURRENT_TIMESTAMP;
END;
/

CREATE OR REPLACE TRIGGER nifty_gainer_pe.trg_open_contracts_updated
BEFORE UPDATE ON nifty_gainer_pe.open_contracts
FOR EACH ROW
BEGIN
    :NEW.updated_at := CURRENT_TIMESTAMP;
    :NEW.last_update_time := CURRENT_TIMESTAMP;
END;
/


-- ============================================
-- GRANTS (adjust for your user)
-- ============================================
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.instruments TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.candles TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.ticks TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.bhavcopy TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.option_chain_snapshots TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.open_contracts TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.corporate_actions TO app_user;
-- GRANT SELECT ON nifty_gainer_pe.market_calendar TO app_user;
-- GRANT SELECT, INSERT ON nifty_gainer_pe.data_ingestion_log TO app_user;
-- GRANT SELECT ON nifty_gainer_pe.mv_daily_ohlcv TO app_user;
-- GRANT SELECT ON nifty_gainer_pe.mv_option_iv_surface TO app_user;