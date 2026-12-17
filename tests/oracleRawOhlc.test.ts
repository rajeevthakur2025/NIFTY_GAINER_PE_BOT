import assert from 'node:assert/strict';
import { it } from 'node:test';
import { OracleLakehouseDb } from '../src/db/oracleLakehouseDb.ts';

it('upserts valid date/OHLC values into the dedicated table without volume fields', async () => {
  const db = new OracleLakehouseDb({ user: 'test', password: 'test', connectString: 'test' });
  let capturedSql = '';
  let capturedBinds: any[] = [];
  (db as any).withConnection = async (callback: (connection: any) => Promise<unknown>) => callback({
    executeMany: async (sql: string, binds: any[]) => {
      capturedSql = sql;
      capturedBinds = binds;
      return { rowsAffected: 1 };
    }
  });

  const result = await db.upsertRawOhlc({
    exchange: 'NSE',
    token: '2885',
    tradingSymbol: 'RELIANCE-EQ',
    underlyingSymbol: 'RELIANCE',
    dataSource: 'MSTOCK_DOWNLOADER',
    rows: [
      ['2026-12-01', 100, 110, 90, 105, 2500],
      { date: '2026-12-02', open: 105, high: 115, low: 101, close: 112, volume: 3000 },
      ['2026-02-31', 100, 110, 90, 105],
      ['2026-12-03', 100, 110, 90, 0]
    ]
  });

  assert.equal(result.rowsWritten, 1);
  assert.match(capturedSql, /MERGE INTO RAW_MSTOCK_OHLC/);
  assert.doesNotMatch(capturedSql, /\b(?:timeframe|volume|open_interest)\b/i);
  assert.deepEqual(capturedBinds.map(row => [row.tradeDate, row.openPrice, row.highPrice, row.lowPrice, row.closePrice]), [
    ['2026-12-01', 100, 110, 90, 105],
    ['2026-12-02', 105, 115, 101, 112]
  ]);
  assert.ok(capturedBinds.every(row => !Object.hasOwn(row, 'volume')));
});