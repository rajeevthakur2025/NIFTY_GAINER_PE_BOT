import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  OracleLakehouseDb,
  buildOraclePoolOptions,
  isOracleConfigured,
  loadOracleConfigFromEnv
} from '../src/db/oracleLakehouseDb.ts';
import { OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES, OCI_RAW_TABLES } from '../src/db/ociRawSchema.ts';

const baseConfig = {
  user: 'db-user',
  password: 'db-password',
  connectString: '(description=...)'
};

const sampleRawRow = {
  EXCHANGE_CODE: 'NSE',
  SYMBOL_TOKEN: '1',
  TRADING_SYMBOL: 'ABC-EQ',
  UNDERLYING_SYMBOL: 'ABC',
  TIMEFRAME: '1D',
  CANDLE_TS_IST: '2026-01-01 09:15:00',
  TRADE_DATE: '2026-01-01',
  OPEN_PRICE: 100,
  HIGH_PRICE: 110,
  LOW_PRICE: 90,
  CLOSE_PRICE: 105,
  VOLUME: 1_000,
  OPEN_INTEREST: 20,
  LOT_SIZE: 1,
  DATA_SOURCE: 'MSTOCK',
  SNAPSHOT_DATE: '2026-01-01',
  INSTRUMENT_NAME: 'ABC',
  INSTRUMENT_TYPE: 'EQ',
  EXPIRY_DATE: null,
  STRIKE_PRICE: null,
  BATCH_ID: 'batch-1',
  INGESTED_AT_UTC: '2026-01-01T00:00:00.000Z'
};

function createOracleTestDb(bhavcopyTradeDateType = 'DATE') {
  const calls: Array<{ sql: string; binds: any; options: any }> = [];
  const driver = { OUT_FORMAT_OBJECT: 'OBJECT' };
  const connection = {
    execute: async (sql: string, binds: any = {}, options: any = {}) => {
      calls.push({ sql, binds, options });
      if (sql.includes('SELECT 1 AS OK')) return { rows: [[1]], rowsAffected: 1 };
      if (sql.includes('SELECT instrument_id FROM instruments')) return { rows: [[42]] };
      if (sql.includes('SELECT contract_id FROM open_contracts')) return { rows: [[43]] };
      if (sql.includes('SELECT is_trading_day')) return { rows: [[0]] };
      if (sql.includes('SELECT table_name FROM user_tables')) {
        return { rows: OCI_RAW_TABLES.map(TABLE_NAME => ({ TABLE_NAME })) };
      }
      if (sql.includes('FROM RAW_NSE_BSE_BHAVCOPY') && sql.includes('HAVING COUNT(DISTINCT close_price) = 1')) {
        return { rows: [
          { SYMBOL: 'TCS', CLOSE_PRICE: 4123.45 },
          { SYMBOL: 'INFY', CLOSE_PRICE: 1678.9 }
        ] };
      }
      if (sql.includes('GROUP BY')) {
        if (
          sql.includes('FROM RAW_NSE_BSE_BHAVCOPY') &&
          sql.includes("TRUNC(trade_date, 'MM')") &&
          bhavcopyTradeDateType === 'VARCHAR2'
        ) {
          throw new Error('ORA-01722: invalid number; invalid string value: 2026-12-16');
        }
        if (
          sql.includes("TRUNC(trade_date, 'MM')") &&
          /FROM RAW_MSTOCK_(CANDLES|OHLC)|FROM RAW_INGESTION_RUNS/.test(sql)
        ) {
          throw new Error('ORA-01722: invalid number; invalid string value: 2026-12-16');
        }
        if (sql.includes("TRUNC(snapshot_date, 'MM')")) {
          throw new Error('ORA-01722: invalid number; invalid string value: 2026-12-16');
        }
        return { rows: [
          { MONTH_KEY: '2026-01', ROW_COUNT: 3, AVAILABLE_DAYS: 5, MIN_D: '2026-01-01', MAX_D: '2026-01-31' },
          { MONTH_KEY: '2026-04', ROW_COUNT: 7, AVAILABLE_DAYS: 2, MIN_D: '2026-04-01', MAX_D: '2026-04-02' }
        ] };
      }
      if (sql.includes('COUNT(DISTINCT')) {
        return { rows: [{ ROW_COUNT: 3, AVAILABLE_DAYS: 5, MIN_D: '2026-01-01', MAX_D: '2026-01-31' }] };
      }
      if (sql.includes('SELECT COUNT(*) AS CNT')) return { rows: [{ CNT: 3 }] };
      if (sql.includes("SELECT data_type FROM user_tab_columns WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY' AND column_name = 'TRADE_DATE'")) {
        return { rows: [{ DATA_TYPE: bhavcopyTradeDateType }] };
      }
      if (sql.includes('SELECT column_name, data_type, nullable')) {
        return {
          rows: Object.entries(OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES).map(([COLUMN_NAME, DATA_TYPE]) => ({
            COLUMN_NAME,
            DATA_TYPE,
            NULLABLE: COLUMN_NAME === 'SOURCE_RECORD_KEY' ? 'N' : 'Y'
          }))
        };
      }
      if (sql.includes('SELECT column_name FROM user_cons_columns')) {
        return { rows: [{ COLUMN_NAME: 'SOURCE_RECORD_KEY' }] };
      }
      if (sql.includes('SELECT MIN(trade_date)')) {
        return { rows: [{ MIN_D: '2026-01-01', MAX_D: '2026-01-31' }] };
      }
      if (sql.includes('SELECT run_id, trade_date')) {
        return { rows: [{ RUN_ID: 'run-1', INSTRUMENTS_COUNT: '2', ROWS_WRITTEN: '5' }] };
      }
      if (sql.includes("SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')")) {
        return { rows: [{ SCHEMA_NAME: 'TEST_SCHEMA', ROW_COUNT: '4' }] };
      }
      if (
        sql.includes('SELECT 1') || sql.includes('SELECT *') ||
        sql.includes('FROM RAW_MSTOCK_CANDLES') || sql.includes('FROM RAW_MSTOCK_OHLC') || sql.includes('FROM RAW_MSTOCK_SCRIP_MASTER')
      ) return { rows: [sampleRawRow] };
      return { rows: [], rowsAffected: 1 };
    },
    executeMany: async (sql: string, binds: any[], options: any = {}) => {
      calls.push({ sql, binds, options });
      return { rowsAffected: binds.length };
    },
    close: async () => undefined
  };
  const db = new OracleLakehouseDb({ ...baseConfig, connectionMode: 'tls' }) as any;
  db.oracledbMod = driver;
  db.withConnection = (fn: (connection: any, oracledb: any) => unknown) => fn(connection, driver);
  return { db, calls, connection, driver };
}

describe('Oracle TLS and mTLS configuration', () => {
  it('creates a walletless TLS pool when TLS is selected', () => {
    const config = loadOracleConfigFromEnv({
      ...baseConfig,
      connectionMode: 'tls',
      walletDir: 'Wallet_PROD1TRADEBOT',
      walletPassword: 'wallet-password'
    });

    const options = buildOraclePoolOptions(config);
    assert.equal(config.connectionMode, 'tls');
    assert.equal(options.connectString, baseConfig.connectString);
    assert.equal('walletLocation' in options, false);
    assert.equal('walletPassword' in options, false);
  });

  it('includes wallet options only for mTLS and resolves the wallet path', () => {
    const config = loadOracleConfigFromEnv({
      ...baseConfig,
      connectionMode: 'mtls',
      walletDir: 'Wallet_PROD1TRADEBOT',
      walletPassword: 'wallet-password'
    });

    const options = buildOraclePoolOptions(config);
    assert.equal(config.connectionMode, 'mtls');
    assert.equal(options.configDir, config.walletDir);
    assert.equal(options.walletLocation, config.walletDir);
    assert.equal(options.walletPassword, 'wallet-password');
  });

  it('rejects mTLS when wallet settings are missing', () => {
    assert.throws(
      () => loadOracleConfigFromEnv({
        ...baseConfig,
        connectionMode: 'mtls',
        walletDir: '',
        walletPassword: ''
      }),
      /mTLS requires ORACLE_WALLET_DIR and ORACLE_WALLET_PASSWORD/
    );
  });

  it('rejects unsupported connection modes', () => {
    assert.throws(
      () => loadOracleConfigFromEnv({
        ...baseConfig,
        connectionMode: 'invalid' as 'tls'
      }),
      /Oracle connection mode must be "tls" or "mtls"/
    );
  });
});

describe('Oracle Lakehouse database operations', () => {
  it('reads exact-date NSE equity closes from Bhavcopy using bound symbols and filters', async () => {
    const { db, calls } = createOracleTestDb();
    const rows = await db.getNseEquityBhavcopyCloses('2026-12-21', ['TCS', 'INFY', ' tcs ']);

    assert.deepEqual(rows, [
      { symbol: 'TCS', close: 4123.45 },
      { symbol: 'INFY', close: 1678.9 }
    ]);
    const query = calls.find(call => call.sql.includes('HAVING COUNT(DISTINCT close_price) = 1'));
    assert.ok(query);
    assert.match(query.sql, /UPPER\(TRIM\(exchange_code\)\)\s*=\s*'NSE'/i);
    assert.match(query.sql, /UPPER\(TRIM\(source_dataset\)\)\s*=\s*'NSE_EQ'/i);
    assert.match(query.sql, /UPPER\(TRIM\(series\)\)\s*=\s*'EQ'/i);
    assert.match(query.sql, /trade_date\s*>=\s*TO_DATE\(:tradeDate, 'YYYY-MM-DD'\)/i);
    assert.deepEqual(query.binds, { tradeDate: '2026-12-21', symbol0: 'TCS', symbol1: 'INFY' });
  });

  it('uses an ISO-text-safe Bhavcopy date predicate when TRADE_DATE is VARCHAR2', async () => {
    const { db, calls } = createOracleTestDb('VARCHAR2');
    await db.getNseEquityBhavcopyCloses('2026-12-21', ['TCS']);

    const query = calls.find(call => call.sql.includes('HAVING COUNT(DISTINCT close_price) = 1'));
    assert.ok(query);
    assert.match(query.sql, /SUBSTR\(trade_date,\s*1,\s*10\)\s*=\s*:tradeDate/i);
    assert.doesNotMatch(query.sql, /TO_DATE\(/i);
  });

  it('rejects invalid Bhavcopy close lookup dates before querying Oracle', async () => {
    const { db, calls } = createOracleTestDb();
    await assert.rejects(() => db.getNseEquityBhavcopyCloses('2026-02-30', ['TCS']), /Invalid Bhavcopy trade date/);
    assert.equal(calls.length, 0);
  });

  it('groups ISO string dates by month without numeric TRUNC conversion', async () => {
    const { db, calls } = createOracleTestDb();
    await db.getRawTableStatus();

    const stringDateTables = [
      ['RAW_MSTOCK_CANDLES', 'trade_date'],
      ['RAW_MSTOCK_OHLC', 'trade_date'],
      ['RAW_MSTOCK_SCRIP_MASTER', 'snapshot_date'],
      ['RAW_INGESTION_RUNS', 'trade_date']
    ];
    for (const [table, column] of stringDateTables) {
      const query = calls.find(call => call.sql.includes(`FROM ${table}`) && call.sql.includes('AS MONTH_KEY'));
      assert.ok(query, `expected a monthly coverage query for ${table}`);
      assert.match(query.sql, new RegExp(`SUBSTR\\(${column},\\s*1,\\s*7\\)`));
      assert.doesNotMatch(query.sql, new RegExp(`TRUNC\\(${column}`));
    }
  });

  it('uses string-safe coverage expressions when Bhavcopy TRADE_DATE is VARCHAR2', async () => {
    const { db, calls } = createOracleTestDb('VARCHAR2');
    const status = await db.getRawTableStatus();
    assert.equal(status.connected, true);

    const query = calls.find(call => call.sql.includes('FROM RAW_NSE_BSE_BHAVCOPY') && call.sql.includes('AS MONTH_KEY'));
    assert.ok(query, 'expected a Bhavcopy monthly coverage query');
    assert.match(query.sql, /SUBSTR\(trade_date,\s*1,\s*7\) AS MONTH_KEY/);
    assert.match(query.sql, /COUNT\(DISTINCT SUBSTR\(trade_date,\s*1,\s*10\)\)/);
    assert.doesNotMatch(query.sql, /TRUNC\(trade_date/);
  });

  it('builds queries, maps results, and handles empty and populated writes through a fake connection', async () => {
    const { db, calls } = createOracleTestDb();
    const date = new Date('2026-01-01T00:00:00.000Z');

    assert.equal(await db.healthCheck(), true);
    assert.deepEqual(await db.query('SELECT * FROM test_table'), [sampleRawRow]);
    assert.equal(await db.execute('UPDATE test_table SET value = 1'), 1);
    assert.equal(await db.upsertCandles([]), 0);
    assert.equal(await db.upsertCandles([{
      instrumentId: '1', timeframe: '1d', candleTsIst: '2026-01-01 09:15:00', tradeDate: '2026-01-01',
      open: 100, high: 110, low: 90, close: 105, dataSource: 'TEST'
    }]), 1);

    const instrument = { symbol: 'ABC', exchange: 'NSE', segment: 'EQ', instrumentType: 'EQ' };
    assert.equal(await db.upsertInstrument(instrument), 42);
    assert.equal(await db.bulkUpsertInstruments([]), 0);
    assert.equal(await db.bulkUpsertInstruments([instrument]), 1);
    assert.deepEqual(await db.getInstrument('ABC'), sampleRawRow);
    await db.getInstrumentsByUnderlying('ABC');
    await db.getInstrumentsByUnderlying('ABC', false);
    await db.getNifty50Instruments();
    await db.getNifty500Instruments();

    assert.equal(await db.upsertCandlesNew([]), 0);
    assert.equal(await db.upsertCandlesNew([{
      instrumentId: 1, timeframe: '1d', openPrice: 100, highPrice: 110, lowPrice: 90, closePrice: 105,
      timestamp: date
    }]), 1);
    await db.getCandles({ instrumentId: 1, symbol: 'ABC', timeframe: '1d', from: date, to: date, onlyComplete: true, limit: 10, offset: 2 });
    await db.getCandles({});
    await db.getLatestCandle(1, '1d');
    assert.equal(await db.insertTicks([]), 0);
    assert.equal(await db.insertTicks([{ instrumentId: 1, price: 100, volume: 5, timestamp: date }]), 1);
    await db.getTicks({ instrumentId: 1, symbol: 'ABC', from: date, to: date, limit: 10, offset: 2 });
    await db.getTicks({});

    assert.equal(await db.upsertOptionChainSnapshots([]), 0);
    assert.equal(await db.upsertOptionChainSnapshots([{
      underlyingSymbol: 'ABC', expiryDate: date, strikePrice: 100, optionType: 'PE', snapshotTime: date
    }]), 1);
    await db.getOptionChain({
      underlyingSymbol: 'ABC', expiryDate: date, strikePrice: 100, optionType: 'PE',
      fromTime: date, toTime: date, limit: 10, offset: 2
    });
    await db.getOptionChain({});
    await db.getLatestOptionChain('ABC', date);

    assert.equal(await db.upsertOpenContract({ instrumentId: 1, quantity: 1, avgEntryPrice: 100, entryTime: date }), 43);
    await db.getOpenContracts({ instrumentId: 1, symbol: 'ABC', strategyName: 'test', isActive: false, limit: 10, offset: 2 });
    await db.getOpenContracts({});
    assert.equal(await db.closeOpenContract(1, 0), 1);
    assert.equal(await db.upsertCorporateAction({ symbol: 'ABC', exDate: date, actionType: 'DIVIDEND' }), 1);
    await db.getUnprocessedCorporateActions();
    await db.markCorporateActionProcessed(1);
    await db.upsertMarketCalendar({ tradeDate: date, exchange: 'NSE' });
    assert.equal(await db.isTradingDay(date), false);
    await db.logIngestion({ tableName: 'candles', operation: 'INSERT', startTime: date, status: 'SUCCESS' });
    await db.getIngestionLogs('candles');
    await db.getIngestionLogs();
    await db.getDailyOHLCV('ABC', date, date);
    await db.getOptionIVSurface('ABC', date);

    const status = await db.getRawTableStatus();
    assert.equal(status.rawTablesReady, true);
    assert.deepEqual(status.dateRange, { minDate: '2026-01-01', maxDate: '2026-04-02' });
    assert.ok(calls.some(call => call.sql.includes('GROUP BY') && call.sql.includes('MONTH_KEY')));
    assert.deepEqual(status.tables.RAW_NSE_BSE_BHAVCOPY.monthlyCoverage, [
      { month: '2026-01', availableDays: 5 },
      { month: '2026-04', availableDays: 2 }
    ]);
    assert.deepEqual(
      {
        rows: status.tables.RAW_MSTOCK_CANDLES.rows,
        availableDays: status.tables.RAW_MSTOCK_CANDLES.availableDays,
        minDate: status.tables.RAW_MSTOCK_CANDLES.minDate,
        maxDate: status.tables.RAW_MSTOCK_CANDLES.maxDate
      },
      { rows: 10, availableDays: 7, minDate: '2026-01-01', maxDate: '2026-04-02' }
    );
    assert.ok(calls.some(call => call.sql.includes('COUNT(DISTINCT SUBSTR(quote_ts_ist, 1, 10)')));
    assert.ok(calls.some(call => call.sql.includes("COUNT(DISTINCT TO_CHAR(TRUNC(trade_date), 'YYYY-MM-DD'))")));
    assert.equal(status.tables.RAW_NSE_BSE_BHAVCOPY.schemaCompatible, true);
    assert.equal(status.recentRuns[0].rows_written, 5);
    assert.deepEqual(await db.verifyRawBatch('raw_mstock_candles', 'batch-1'), { rows: 4, schemaName: 'TEST_SCHEMA' });
    await assert.rejects(db.verifyRawBatch('RAW_NSE_BSE_BHAVCOPY', 'batch-1'), /Unsupported raw persistence table/);

    assert.deepEqual(await db.upsertRawCandles({ exchange: 'nse', token: '1', tradingSymbol: 'abc-eq', timeframe: '1m', dataSource: 'test', candles: [] }), { candlesWritten: 0 });
    assert.deepEqual(await db.upsertRawCandles({
      exchange: 'nse', token: '1', tradingSymbol: 'abc-eq', timeframe: '1m', dataSource: 'test',
      candles: [
        ['2026-01-01 09:15:00', 100, 110, 90, 105, 50, 20],
        { time: 'not-a-date', open: 100, high: 110, low: 90, close: 105 },
        { timestamp: '2026-01-01 09:16:00', open: 0, high: 110, low: 90, close: 105 }
      ]
    }), { candlesWritten: 2 });
    assert.deepEqual(await db.upsertRawOhlc({ exchange: 'nse', token: '1', tradingSymbol: 'abc-eq', dataSource: 'test', rows: [] }), { rowsWritten: 0 });
    assert.deepEqual(await db.upsertRawOhlc({
      exchange: 'nse', token: '1', tradingSymbol: 'abc-eq', dataSource: 'test',
      rows: [
        ['2026-01-01', 100, 110, 90, 105],
        { date: '2026-02-31', open: 100, high: 110, low: 90, close: 105 },
        { timestamp: '2026-01-02', open: -1, high: 110, low: 90, close: 105 }
      ]
    }), { rowsWritten: 1 });
    assert.deepEqual(await db.upsertRawScripMaster([], '2026-01-01'), { recordsUpserted: 0 });
    assert.deepEqual(await db.upsertRawScripMaster([
      null,
      { token: '1', symbol: 'ABC-EQ', exchange: 'NSE', lotSize: 1 },
      { token: '', symbol: 'IGNORED' }
    ], '2026-01-01'), { recordsUpserted: 1 });

    const quote = await db.insertRawQuote({
      exchange: 'nse', token: '1', tradingSymbol: 'abc', quoteMode: 'ohlc', rawPayload: { ok: true }, dataSource: 'test'
    });
    assert.ok(quote.quoteId);
    assert.ok(await db.recordRawIngestionRun({
      tradeDate: '2026-01-01', dataSource: 'test', runType: 'test', targetTable: 'RAW_MSTOCK_CANDLES',
      status: 'SUCCESS', instrumentsCount: 1, rowsWritten: 1, details: { ok: true }
    }));
    assert.equal((await db.queryRawCandles({ symbol: 'abc', timeframe: '1d', startDate: '2026-01-01', endDate: '2026-01-31', limit: 10 }))[0].close_price, 105);
    assert.equal((await db.queryRawCandles({}))[0].trading_symbol, 'ABC-EQ');
    await db.queryRawInstruments({ search: 'abc', exchange: 'nse', limit: 10 });
    await db.queryRawInstruments({});
    assert.equal((await db.queryRawFnoScripMasterSnapshot('2026-01-01'))[0].token, '1');
    const archivedOhlc = await db.queryRawOhlcForTokens({ exchange: 'NSE', tokens: ['1', '2'], startDate: '2026-01-01', endDate: '2026-01-31' });
    assert.equal(archivedOhlc[0].close_price, 105);
    const archivedCandles = await db.queryRawCandlesForTokens({
      exchange: 'NFO', tokens: ['2'], startDate: '2026-01-01', endDate: '2026-01-01', timeframe: '1M', timeOfDay: '09:15'
    });
    assert.equal(archivedCandles[0].candle_ts_ist, '2026-01-01 09:15:00');
    assert.ok(calls.some(call => call.sql.includes('REGEXP_SUBSTR(candle_ts_ist') && call.binds.timeOfDay === '09:15'));
    await assert.rejects(db.queryRawCandlesForTokens({
      exchange: 'NSE', tokens: ['1'], startDate: '2026-01-01', endDate: '2026-01-01', timeframe: '1M', timeOfDay: 'bad'
    }), /Invalid candle time filter/);
    assert.deepEqual(await db.queryRawOhlcForTokens({ exchange: 'NSE', tokens: [], startDate: '2026-01-01', endDate: '2026-01-31' }), []);
    assert.match((await db.exportRawTable('RAW_MSTOCK_CANDLES', 'csv')).content, /TRADING_SYMBOL/);
    assert.match((await db.exportRawTable('RAW_MSTOCK_CANDLES', 'sql')).content, /INSERT INTO RAW_MSTOCK_CANDLES/);
    await db.initializeMarketDataSchema();
    await db.close();
    db.pool = { close: async (timeout: number) => assert.equal(timeout, 5) };
    await db.close();
    assert.equal(db.pool, null);
    assert.ok(calls.length > 40);
  });

  it('covers pool initialization sharing, connection cleanup, and driver loading', async () => {
    const { db, connection, driver } = createOracleTestDb();
    db.withConnection = OracleLakehouseDb.prototype.withConnection.bind(db);
    let poolCreations = 0;
    let closeCount = 0;
    const pool = {
      getConnection: async () => ({
        execute: connection.execute,
        close: async () => { closeCount += 1; }
      }),
      close: async () => undefined
    };
    db.loadDriver = async () => ({
      ...driver,
      createPool: async () => {
        poolCreations += 1;
        return pool;
      }
    });

    const [firstPool, secondPool] = await Promise.all([db.initPool(), db.initPool()]);
    assert.equal(firstPool, pool);
    assert.equal(secondPool, pool);
    assert.equal(poolCreations, 1);
    assert.equal(await db.withConnection(async (_conn: unknown, loadedDriver: unknown) => loadedDriver === db.oracledbMod), true);
    await assert.rejects(db.withConnection(async () => { throw new Error('operation failed'); }), /operation failed/);
    assert.equal(closeCount, 2);
    assert.equal(await db.initPool(), pool);
    await db.close();

    const driverDb = new OracleLakehouseDb(baseConfig) as any;
    const loadedDriver = await driverDb.loadDriver();
    assert.equal(loadedDriver, driverDb.oracledbMod);
    assert.equal(loadedDriver.outFormat, loadedDriver.OUT_FORMAT_OBJECT);
  });

  it('reports raw DDL errors and status when raw tables are absent', async () => {
    const { db, connection } = createOracleTestDb();
    const execute = connection.execute;
    let ddlCount = 0;
    connection.execute = async (sql: string, binds: any, options: any) => {
      if (sql.startsWith('CREATE') && ddlCount < 3) {
        const index = ddlCount++;
        if (index === 0) throw Object.assign(new Error('already exists'), { errorNum: 955 });
        if (index === 1) throw new Error('ORA-01408: such column list already indexed');
        throw new Error('permission denied');
      }
      return execute(sql, binds, options);
    };
    const ddl = await db.ensureRawTables();
    assert.ok(ddl.alreadyExists.length >= 2);
    assert.ok(ddl.errors.some((entry: { error: string }) => entry.error === 'permission denied'));

    connection.execute = async (sql: string, binds: any, options: any) => {
      if (sql.includes('SELECT table_name FROM user_tables')) return { rows: [] };
      return execute(sql, binds, options);
    };
    const status = await db.getRawTableStatus();
    assert.equal(status.rawTablesReady, false);
    assert.equal(status.tables.RAW_MSTOCK_CANDLES.exists, false);
    assert.equal(status.tables.RAW_MSTOCK_CANDLES.availableDays, 0);
    assert.equal(status.tables.RAW_MSTOCK_CANDLES.minDate, null);
    assert.deepEqual(status.dateRange, { minDate: null, maxDate: null });
    assert.deepEqual(status.recentRuns, []);
  });

  it('reads Oracle configuration from the environment and exposes the configured state', () => {
    const keys = ['ORACLE_DB_USER', 'ORACLE_DB_PASSWORD', 'ORACLE_DB_DSN', 'ORACLE_CONNECT_STRING'];
    const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
      for (const key of keys) delete process.env[key];
      assert.equal(isOracleConfigured(), false);
      process.env.ORACLE_DB_USER = 'user';
      process.env.ORACLE_DB_PASSWORD = 'password';
      process.env.ORACLE_CONNECT_STRING = 'connect-string';
      assert.equal(isOracleConfigured(), true);
      const config = loadOracleConfigFromEnv();
      assert.equal(config.connectString, 'connect-string');
      assert.throws(() => loadOracleConfigFromEnv({ user: '', password: '', connectString: '' }), /Missing Oracle DB credentials/);
    } finally {
      for (const key of keys) {
        if (original[key] === undefined) delete process.env[key];
        else process.env[key] = original[key]!;
      }
    }
  });
});