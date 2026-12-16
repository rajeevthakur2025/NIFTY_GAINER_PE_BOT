-- ============================================
-- OCI Autonomous Database - Complete Setup
-- Run as ADMIN in OCI Console → Database → Tools → SQL
-- Replace PASSWORD_HERE with your desired password
-- ============================================

-- 1. CREATE / UPDATE APP USER
-- ============================================
BEGIN
  EXECUTE IMMEDIATE 'CREATE USER nifty_gainer_pe IDENTIFIED BY "PASSWORD_HERE"
    DEFAULT TABLESPACE DATA
    TEMPORARY TABLESPACE TEMP
    QUOTA UNLIMITED ON DATA';
  DBMS_OUTPUT.PUT_LINE('User created');
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE = -1920 THEN  -- user exists
      EXECUTE IMMEDIATE 'ALTER USER nifty_gainer_pe IDENTIFIED BY "PASSWORD_HERE"';
      DBMS_OUTPUT.PUT_LINE('User exists, password updated');
    ELSE
      RAISE;
    END IF;
END;
/

-- 2. GRANT SYSTEM PRIVILEGES
-- ============================================
BEGIN
  EXECUTE IMMEDIATE 'GRANT CREATE SESSION TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE TABLE TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE VIEW TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE MATERIALIZED VIEW TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE SEQUENCE TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE TRIGGER TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE PROCEDURE TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE TYPE TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT CREATE SYNONYM TO nifty_gainer_pe';
  EXECUTE IMMEDIATE 'GRANT UNLIMITED TABLESPACE TO nifty_gainer_pe';
  DBMS_OUTPUT.PUT_LINE('System grants done');
END;
/

-- 3. CREATE APPLICATION ROLE
-- ============================================
BEGIN
  EXECUTE IMMEDIATE 'CREATE ROLE nifty_gainer_app_role';
  DBMS_OUTPUT.PUT_LINE('Role created');
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE != -1921 THEN RAISE; END IF;  -- role exists
    DBMS_OUTPUT.PUT_LINE('Role already exists');
END;
/
EXECUTE IMMEDIATE 'GRANT nifty_gainer_app_role TO nifty_gainer_pe';

-- ============================================
-- NOW CONNECT AS nifty_gainer_pe AND RUN BELOW
-- ============================================
-- (Copy from HERE down, paste in new SQL worksheet as nifty_gainer_pe)

-- ============================================
-- 4. SCHEMA OBJECTS
-- ============================================

-- 4.1 INSTRUMENTS
CREATE TABLE nifty_gainer_pe.instruments (
    instrument_id          NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    symbol                 VARCHAR2(50) NOT NULL,
    name                   VARCHAR2(200),
    exchange               VARCHAR2(20) NOT NULL,
    segment                VARCHAR2(20) NOT NULL,
    instrument_type        VARCHAR2(20) NOT NULL,
    underlying_symbol      VARCHAR2(50),
    expiry_date            DATE,
    strike_price           NUMBER(18,2),
    option_type            VARCHAR2(2),
    lot_size               NUMBER(10),
    tick_size              NUMBER(10,4),
    is_active              NUMBER(1) DEFAULT 1 CHECK (is_active IN (0,1)),
    is_nifty50             NUMBER(1) DEFAULT 0 CHECK (is_nifty50 IN (0,1)),
    is_nifty500            NUMBER(1) DEFAULT 0 CHECK (is_nifty500 IN (0,1)),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_instrument_symbol UNIQUE (symbol, exchange, segment)
);
CREATE INDEX idx_instruments_underlying ON nifty_gainer_pe.instruments(underlying_symbol, expiry_date);
CREATE INDEX idx_instruments_active ON nifty_gainer_pe.instruments(is_active, segment);
CREATE INDEX idx_instruments_nifty50 ON nifty_gainer_pe.instruments(is_nifty50);
CREATE INDEX idx_instruments_nifty500 ON nifty_gainer_pe.instruments(is_nifty500);

-- 4.2 CANDLES
CREATE TABLE nifty_gainer_pe.candles (
    candle_id              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    instrument_id          NUMBER NOT NULL REFERENCES nifty_gainer_pe.instruments(instrument_id),
    timeframe              VARCHAR2(10) NOT NULL,
    open_price             NUMBER(18,4) NOT NULL,
    high_price             NUMBER(18,4) NOT NULL,
    low_price              NUMBER(18,4) NOT NULL,
    close_price            NUMBER(18,4) NOT NULL,
    volume                 NUMBER(20) DEFAULT 0,
    vwap                   NUMBER(18,4),
    oi                     NUMBER(20),
    oi_change              NUMBER(20),
    timestamp              TIMESTAMP NOT NULL,
    is_complete            NUMBER(1) DEFAULT 1 CHECK (is_complete IN (0,1)),
    source                 VARCHAR2(20) DEFAULT 'MSTOCK',
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_candle UNIQUE (instrument_id, timeframe, timestamp)
);
CREATE INDEX idx_candles_instrument_time ON nifty_gainer_pe.candles(instrument_id, timeframe, timestamp DESC);
CREATE INDEX idx_candles_timeframe_time ON nifty_gainer_pe.candles(timeframe, timestamp DESC);
CREATE INDEX idx_candles_incomplete ON nifty_gainer_pe.candles(is_complete);

-- 4.3 TICKS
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
CREATE INDEX idx_ticks_instrument_time ON nifty_gainer_pe.ticks(instrument_id, timestamp DESC);
CREATE INDEX idx_ticks_time ON nifty_gainer_pe.ticks(timestamp DESC);

-- 4.4 BHAVCOPY
CREATE TABLE nifty_gainer_pe.bhavcopy (
    bhavcopy_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trade_date             DATE NOT NULL,
    symbol                 VARCHAR2(50) NOT NULL,
    series                 VARCHAR2(10) NOT NULL,
    open_price             NUMBER(18,4),
    high_price             NUMBER(18,4),
    low_price              NUMBER(18,4),
    close_price            NUMBER(18,4),
    last_price             NUMBER(18,4),
    prev_close             NUMBER(18,4),
    volume                 NUMBER(20),
    value                  NUMBER(20,2),
    trades                 NUMBER(10),
    isin                   VARCHAR2(20),
    instrument_type        VARCHAR2(20),
    expiry_date            DATE,
    strike_price           NUMBER(18,2),
    option_type            VARCHAR2(2),
    oi                     NUMBER(20),
    oi_change              NUMBER(20),
    underlying             VARCHAR2(50),
    source_file            VARCHAR2(200),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_bhavcopy UNIQUE (trade_date, symbol, series, instrument_type, expiry_date, strike_price, option_type)
);
CREATE INDEX idx_bhavcopy_date ON nifty_gainer_pe.bhavcopy(trade_date DESC);
CREATE INDEX idx_bhavcopy_symbol ON nifty_gainer_pe.bhavcopy(symbol, trade_date DESC);
CREATE INDEX idx_bhavcopy_underlying ON nifty_gainer_pe.bhavcopy(underlying, trade_date DESC);
CREATE INDEX idx_bhavcopy_fno ON nifty_gainer_pe.bhavcopy(instrument_type, expiry_date, trade_date);

-- 4.5 OPTION CHAIN SNAPSHOTS
CREATE TABLE nifty_gainer_pe.option_chain_snapshots (
    snapshot_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    underlying_symbol      VARCHAR2(50) NOT NULL,
    expiry_date            DATE NOT NULL,
    strike_price           NUMBER(18,2) NOT NULL,
    option_type            VARCHAR2(2) NOT NULL,
    instrument_id          NUMBER REFERENCES nifty_gainer_pe.instruments(instrument_id),
    iv                     NUMBER(10,4),
    delta                  NUMBER(10,6),
    gamma                  NUMBER(10,6),
    theta                  NUMBER(10,6),
    vega                   NUMBER(10,6),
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
    snapshot_time          TIMESTAMP NOT NULL,
    source                 VARCHAR2(20) DEFAULT 'MSTOCK',
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_option_chain UNIQUE (underlying_symbol, expiry_date, strike_price, option_type, snapshot_time)
);
CREATE INDEX idx_option_chain_underlying_expiry ON nifty_gainer_pe.option_chain_snapshots(underlying_symbol, expiry_date, snapshot_time DESC);
CREATE INDEX idx_option_chain_time ON nifty_gainer_pe.option_chain_snapshots(snapshot_time DESC);

-- 4.6 OPEN CONTRACTS
CREATE TABLE nifty_gainer_pe.open_contracts (
    contract_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    instrument_id          NUMBER NOT NULL REFERENCES nifty_gainer_pe.instruments(instrument_id),
    quantity               NUMBER(20) NOT NULL,
    avg_entry_price        NUMBER(18,4) NOT NULL,
    current_price          NUMBER(18,4),
    unrealized_pnl         NUMBER(18,4),
    realized_pnl           NUMBER(18,4) DEFAULT 0,
    strategy_name          VARCHAR2(100),
    entry_time             TIMESTAMP NOT NULL,
    last_update_time       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_active              NUMBER(1) DEFAULT 1 CHECK (is_active IN (0,1)),
    notes                  VARCHAR2(500),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_open_contracts_active ON nifty_gainer_pe.open_contracts(is_active);
CREATE INDEX idx_open_contracts_instrument ON nifty_gainer_pe.open_contracts(instrument_id, is_active);

-- 4.7 CORPORATE ACTIONS
CREATE TABLE nifty_gainer_pe.corporate_actions (
    action_id              NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    symbol                 VARCHAR2(50) NOT NULL,
    ex_date                DATE NOT NULL,
    action_type            VARCHAR2(30) NOT NULL,
    ratio_numerator        NUMBER(10),
    ratio_denominator      NUMBER(10),
    dividend_amount        NUMBER(10,4),
    record_date            DATE,
    description            VARCHAR2(500),
    is_processed           NUMBER(1) DEFAULT 0 CHECK (is_processed IN (0,1)),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_corporate_action UNIQUE (symbol, ex_date, action_type)
);
CREATE INDEX idx_corporate_actions_symbol ON nifty_gainer_pe.corporate_actions(symbol, ex_date DESC);
CREATE INDEX idx_corporate_actions_unprocessed ON nifty_gainer_pe.corporate_actions(is_processed);

-- 4.8 MARKET CALENDAR
CREATE TABLE nifty_gainer_pe.market_calendar (
    calendar_id            NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trade_date             DATE NOT NULL,
    exchange               VARCHAR2(20) NOT NULL,
    is_trading_day         NUMBER(1) DEFAULT 1 CHECK (is_trading_day IN (0,1)),
    session_type           VARCHAR2(20) DEFAULT 'NORMAL',
    description            VARCHAR2(200),
    CONSTRAINT uk_market_calendar UNIQUE (trade_date, exchange)
);
CREATE INDEX idx_market_calendar_date ON nifty_gainer_pe.market_calendar(trade_date DESC, exchange);

-- 4.9 DATA INGESTION LOG
CREATE TABLE nifty_gainer_pe.data_ingestion_log (
    log_id                 NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name             VARCHAR2(50) NOT NULL,
    operation              VARCHAR2(20) NOT NULL,
    records_processed      NUMBER(10) DEFAULT 0,
    records_inserted       NUMBER(10) DEFAULT 0,
    records_updated        NUMBER(10) DEFAULT 0,
    records_failed         NUMBER(10) DEFAULT 0,
    start_time             TIMESTAMP NOT NULL,
    end_time               TIMESTAMP,
    status                 VARCHAR2(20) NOT NULL,
    error_message          VARCHAR2(4000),
    source                 VARCHAR2(50),
    created_at             TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_ingestion_log_table_time ON nifty_gainer_pe.data_ingestion_log(table_name, start_time DESC);
CREATE INDEX idx_ingestion_log_status ON nifty_gainer_pe.data_ingestion_log(status);

-- ============================================
-- 5. MATERIALIZED VIEWS
-- ============================================
-- Note: REFRESH COMPLETE used (FAST requires MV logs and no analytic functions)

CREATE MATERIALIZED VIEW nifty_gainer_pe.mv_daily_ohlcv
BUILD DEFERRED
REFRESH COMPLETE ON DEMAND
AS
SELECT
    i.symbol,
    CAST(c.timestamp AS DATE) as trade_date,
    c.timeframe,
    MIN(c.open_price) KEEP (DENSE_RANK FIRST ORDER BY c.timestamp) as open_price,
    MAX(c.high_price) as high_price,
    MIN(c.low_price) as low_price,
    MAX(c.close_price) KEEP (DENSE_RANK LAST ORDER BY c.timestamp) as close_price,
    SUM(c.volume) as volume,
    AVG(c.vwap) as vwap
FROM nifty_gainer_pe.candles c
JOIN nifty_gainer_pe.instruments i ON c.instrument_id = i.instrument_id
WHERE c.timeframe IN ('1m','5m','15m','30m','1h')
GROUP BY i.symbol, CAST(c.timestamp AS DATE), c.timeframe;

CREATE MATERIALIZED VIEW nifty_gainer_pe.mv_option_iv_surface
BUILD DEFERRED
REFRESH COMPLETE ON DEMAND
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
-- 6. TRIGGERS
-- ============================================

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
-- 7. GRANT OBJECT PRIVILEGES TO ROLE
-- ============================================
BEGIN
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.instruments TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.candles TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.ticks TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.bhavcopy TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.option_chain_snapshots TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.open_contracts TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.corporate_actions TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT ON nifty_gainer_pe.market_calendar TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT, INSERT ON nifty_gainer_pe.data_ingestion_log TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT ON nifty_gainer_pe.mv_daily_ohlcv TO nifty_gainer_app_role';
  EXECUTE IMMEDIATE 'GRANT SELECT ON nifty_gainer_pe.mv_option_iv_surface TO nifty_gainer_app_role';
  DBMS_OUTPUT.PUT_LINE('Object grants done');
END;
/

-- ============================================
-- DONE
-- ============================================
-- Update your .env:
-- ORACLE_DB_USER=NIFTY_GAINER_PE
-- ORACLE_DB_PASSWORD=your_password_here