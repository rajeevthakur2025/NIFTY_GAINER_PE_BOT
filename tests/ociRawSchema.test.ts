import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  getOciRawSchemaSql,
  OCI_RAW_DDL_STATEMENTS,
  OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES,
  OCI_RAW_TABLES
} from '../src/db/ociRawSchema.ts';

it('defines a separate daily OHLC raw table without candle volume or timeframe columns', () => {
  assert.ok(OCI_RAW_TABLES.includes('RAW_MSTOCK_OHLC'));
  const ohlcTable = OCI_RAW_DDL_STATEMENTS.find(statement => statement.name === 'TABLE RAW_MSTOCK_OHLC');
  assert.ok(ohlcTable);
  assert.match(ohlcTable.sql, /trade_date\s+VARCHAR2\(10\)\s+NOT NULL/);
  assert.match(ohlcTable.sql, /open_price[\s\S]*high_price[\s\S]*low_price[\s\S]*close_price/);
  assert.match(ohlcTable.sql, /PRIMARY KEY \(exchange_code, symbol_token, trade_date\)/);
  assert.doesNotMatch(ohlcTable.sql, /\b(?:timeframe|volume|open_interest)\b/i);
  assert.match(getOciRawSchemaSql(), /CREATE TABLE RAW_MSTOCK_OHLC/);
});

it('defines exchange-specific bhavcopy raw columns with explicit provenance and turnover units', () => {
  assert.ok(OCI_RAW_TABLES.includes('RAW_NSE_BSE_BHAVCOPY'));
  const statement = OCI_RAW_DDL_STATEMENTS.find(item => item.name === 'TABLE RAW_NSE_BSE_BHAVCOPY');
  assert.ok(statement);
  assert.match(statement.sql, /trade_date\s+DATE\s+NOT NULL/);
  assert.match(statement.sql, /source_record_key\s+VARCHAR2\(64\)\s+NOT NULL/);
  assert.match(statement.sql, /expiry_dt\s+DATE[\s\S]*expiry_dt_final\s+DATE/);
  assert.match(statement.sql, /traded_value\s+NUMBER[\s\S]*turnover_unit\s+VARCHAR2/);
  assert.match(statement.sql, /source_file[\s\S]*source_member[\s\S]*batch_id[\s\S]*ingested_at_utc/);
  assert.match(statement.sql, /PRIMARY KEY \(source_record_key\)/);
  assert.equal(OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES.TRADE_DATE, 'DATE');
  assert.match(getOciRawSchemaSql(), /CREATE TABLE RAW_NSE_BSE_BHAVCOPY/);
});