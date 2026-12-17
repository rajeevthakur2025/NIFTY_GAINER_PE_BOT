import assert from 'node:assert/strict';
import { it } from 'node:test';
import { getOciRawSchemaSql, OCI_RAW_DDL_STATEMENTS, OCI_RAW_TABLES } from '../src/db/ociRawSchema.ts';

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