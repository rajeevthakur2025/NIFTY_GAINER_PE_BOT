-- Oracle Schema Setup for NIFTY Gainer PE Bot
-- Run as SYS/SYSTEM/DBA: sqlplus sys/pass@db as sysdba @schemaSetup.sql

-- ============================================
-- CREATE APPLICATION SCHEMA/USER
-- ============================================

-- Adjust password and tablespace as needed
CREATE USER nifty_gainer_pe IDENTIFIED BY "StrongPassword123!"
  DEFAULT TABLESPACE users
  TEMPORARY TABLESPACE temp
  QUOTA UNLIMITED ON users
  QUOTA UNLIMITED ON data  -- if separate data tablespace exists
  PROFILE default;

-- ============================================
-- GRANT PRIVILEGES
-- ============================================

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

-- For partitioning (if using Enterprise Edition)
GRANT CREATE TABLESPACE TO nifty_gainer_pe;  -- optional, for managing own partitions

-- For Oracle Text (if doing full-text search on symbols)
-- GRANT CTXAPP TO nifty_gainer_pe;

-- For JSON operations (Oracle 21c+)
-- GRANT JSON_DEVELOPER_ROLE TO nifty_gainer_pe;

-- ============================================
-- QUOTA ON TABLESPACES
-- ============================================

-- Main data tablespace (adjust name if different)
ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON users;

-- Optional: separate tablespace for indexes
-- ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON indx;

-- Optional: separate tablespace for LOBs/partitioned data
-- ALTER USER nifty_gainer_pe QUOTA UNLIMITED ON data_large;

-- ============================================
-- ROLE FOR APPLICATION (optional but recommended)
-- ============================================

CREATE ROLE nifty_gainer_app_role;

-- Grant object privileges to role (run after schema objects created)
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.instruments TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.candles TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.ticks TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.bhavcopy TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.option_chain_snapshots TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.open_contracts TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.corporate_actions TO nifty_gainer_pe_role;
-- GRANT SELECT ON nifty_gainer_pe.market_calendar TO nifty_gainer_app_role;
-- GRANT SELECT, INSERT ON nifty_gainer_pe.data_ingestion_log TO nifty_gainer_app_role;
-- GRANT SELECT ON nifty_gainer_pe.mv_daily_ohlcv TO nifty_gainer_app_role;
-- GRANT SELECT ON nifty_gainer_pe.mv_option_iv_surface TO nifty_gainer_app_role;

-- Grant role to user
GRANT nifty_gainer_app_role TO nifty_gainer_pe;

-- ============================================
-- CONNECT AS APP USER TO CREATE OBJECTS
-- ============================================
-- After running above as DBA, connect as app user:
-- sqlplus nifty_gainer_pe/StrongPassword123!@db @marketDataSchema.sql

-- ============================================
-- SYNONYMS FOR CROSS-SCHEMA ACCESS (if needed)
-- ============================================
-- If other schemas need access:
-- CREATE PUBLIC SYNONYM instruments FOR nifty_gainer_pe.instruments;
-- CREATE PUBLIC SYNONYM candles FOR nifty_gainer_pe.candles;
-- GRANT SELECT ON nifty_gainer_pe.instruments TO other_schema;
-- GRANT SELECT ON nifty_gainer_pe.candles TO other_schema;

-- ============================================
-- AUDITING (optional)
-- ============================================
-- AUDIT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.instruments BY ACCESS;
-- AUDIT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.candles BY ACCESS;
-- AUDIT SELECT, INSERT, UPDATE, DELETE ON nifty_gainer_pe.open_contracts BY ACCESS;

-- ============================================
-- VERIFICATION QUERIES
-- ============================================
-- Run as DBA after setup:
-- SELECT username, default_tablespace, temporary_tablespace, profile
-- FROM dba_users WHERE username = 'NIFTY_GAINER_PE';
--
-- SELECT granted_role FROM dba_role_privs WHERE grantee = 'NIFTY_GAINER_PE';
--
-- SELECT tablespace_name, bytes/1024/1024 AS mb FROM dba_ts_quotas WHERE username = 'NIFTY_GAINER_PE';