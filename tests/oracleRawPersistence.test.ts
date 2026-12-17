import assert from 'node:assert/strict';
import { it } from 'node:test';
import { OracleLakehouseDb } from '../src/db/oracleLakehouseDb.ts';

it('verifies persisted raw rows by batch in the active OCI schema', async () => {
  const db = new OracleLakehouseDb({ user: 'test', password: 'test', connectString: 'test' });
  let capturedSql = '';
  let capturedBinds: any;
  (db as any).oracledbMod = { OUT_FORMAT_OBJECT: 4002 };
  (db as any).withConnection = async (callback: (connection: any) => Promise<unknown>) => callback({
    execute: async (sql: string, binds: any, options: any) => {
      capturedSql = sql;
      capturedBinds = { binds, options };
      return { rows: [{ SCHEMA_NAME: 'BOT_APP', ROW_COUNT: 46 }] };
    }
  });

  const result = await db.verifyRawBatch('RAW_MSTOCK_CANDLES', 'BULK_NIFTY50_TEST');

  assert.deepEqual(result, { rows: 46, schemaName: 'BOT_APP' });
  assert.match(capturedSql, /SYS_CONTEXT\('USERENV',\s*'CURRENT_SCHEMA'\)/);
  assert.match(capturedSql, /FROM RAW_MSTOCK_CANDLES WHERE batch_id = :batchId/i);
  assert.deepEqual(capturedBinds.binds, { batchId: 'BULK_NIFTY50_TEST' });
  assert.equal(capturedBinds.options.outFormat, 4002);
});

it('rejects unapproved table names when verifying a raw batch', async () => {
  const db = new OracleLakehouseDb({ user: 'test', password: 'test', connectString: 'test' });
  await assert.rejects(
    () => db.verifyRawBatch('RAW_MSTOCK_CANDLES; DROP TABLE USERS', 'BATCH'),
    /Unsupported raw persistence table/
  );
});

it('uses Oracle affected-row counts instead of the number of submitted candle binds', async () => {
  const db = new OracleLakehouseDb({ user: 'test', password: 'test', connectString: 'test' });
  (db as any).withConnection = async (callback: (connection: any) => Promise<unknown>) => callback({
    executeMany: async () => ({ rowsAffected: 0 })
  });

  const result = await db.upsertRawCandles({
    exchange: 'NSE',
    token: '2885',
    tradingSymbol: 'RELIANCE-EQ',
    underlyingSymbol: 'RELIANCE',
    timeframe: '1M',
    dataSource: 'MSTOCK_DOWNLOADER',
    candles: [['2026-12-16 09:15', 100, 110, 90, 105, 10]],
    batchId: 'BULK_NIFTY50_TEST'
  });

  assert.equal(result.candlesWritten, 0);
});